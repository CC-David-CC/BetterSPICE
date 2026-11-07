// The app's own updates (src-tauri/src/update.rs, crates/bs-update), the way the other apps have them: a quiet check after the
// start, an "Update x.y.z" pill in the menu bar when there is one, and one dialog through every step: what changed, the
// download, the check, the install, then Restart. Help > Install patch file takes a patch by hand, no server needed.
import { signal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { dialog, openDialog, closeDialog, showToast } from '@/state/ui';
import { isDesktop, tauriInvoke as invoke } from '@/agent/desktop';

export interface UpdateInfo { version: string; date: string; commit: string; notes: string; prerelease: boolean; package: { asset: string; kind: string; size: number } | null }
interface Status { version: string; platform: string; how: string; root: string; access: boolean; repo: string; recovered?: { rolled_back?: string | null; finished?: { version: string; from: string; changed: number } | null } | null }
interface CheckResult { ok: boolean; update: UpdateInfo | null; latest: string; error: string; warning: string }
interface PatchInfo { version: string; date: string; commit: string; notes: string; files: number; removed: number; size: number; refusal: string | null; same: boolean }
type Step =
  | { s: 'idle' } | { s: 'checking' } | { s: 'none'; latest: string } | { s: 'error'; error: string }
  | { s: 'found' } | { s: 'work'; stage: 'download' | 'install'; done: number; total: number }
  | { s: 'patch'; path: string; info: PatchInfo }
  | { s: 'restart'; message: string; canRestart: boolean };

const AUTO_KEY = 'bs.update.auto';
export const update = signal<UpdateInfo | null>(null);
const status = signal<Status | null>(null);
const step = signal<Step>({ s: 'idle' });
const warning = signal('');

const mb = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1)} MB` : `${Math.ceil(n / 1e3)} kB`);
const lines = (t: string) => t.split('\n').map(l => l.trim().replace(/^[-*]\s*/, '')).filter(Boolean);
const autoCheck = signal((() => { try { return localStorage.getItem(AUTO_KEY) !== '0'; } catch { return true; } })());
function setAuto(on: boolean) { autoCheck.value = on; try { localStorage.setItem(AUTO_KEY, on ? '1' : '0'); } catch { /* the choice lasts this run */ } }

async function check(quiet: boolean) {
  if (!quiet) step.value = { s: 'checking' };
  try {
    const r = await invoke<CheckResult>('update_check');
    warning.value = r.warning;
    update.value = r.update;
    if (quiet) return;
    if (!r.ok) step.value = { s: 'error', error: r.error };
    else step.value = r.update ? { s: 'found' } : { s: 'none', latest: r.latest };
  } catch (e) { if (!quiet) step.value = { s: 'error', error: String(e) }; else console.warn('update check', e); }
}

/** Menu: Help > Check for updates. */
export function checkForUpdates() { openDialog('update'); void check(false); }
function openFound() { if (step.peek().s !== 'work') step.value = { s: 'found' }; openDialog('update'); }

/** Menu: Help > Install patch file. */
export async function installPatchFile() {
  if (!isDesktop()) { showToast('Patches are for the desktop app'); return; }
  const path = await invoke<string | null>('patch_pick');
  if (!path) return;
  openDialog('update');
  try { step.value = { s: 'patch', path, info: await invoke<PatchInfo>('patch_info', { path }) }; }
  catch (e) { step.value = { s: 'error', error: String(e) }; }
}

async function run(cmd: string, args?: Record<string, unknown>) {
  step.value = { s: 'work', stage: cmd === 'patch_apply' ? 'install' : 'download', done: 0, total: 0 };
  try {
    const r = await invoke<{ restart: boolean; message: string }>(cmd, args);
    update.value = null;
    step.value = { s: 'restart', message: r.message, canRestart: r.restart };
    openDialog('update'); // (Esc may have hidden the dialog while it worked)
  } catch (e) {
    const msg = String(e);
    step.value = msg === 'cancelled' ? { s: 'found' } : { s: 'error', error: msg };
    openDialog('update');
  }
}

/** Once, after the window shows: what the last update left to say, then the quiet check. */
export async function startUpdates() {
  if (!isDesktop()) return;
  const { listen } = await import('@tauri-apps/api/event');
  await listen<{ stage: 'download' | 'install'; done: number; total: number }>('update://progress', ev => {
    if (step.peek().s === 'work') step.value = { s: 'work', ...ev.payload };
  });
  try {
    const st = await invoke<Status>('update_status');
    status.value = st;
    const r = st.recovered;
    if (r?.finished) showToast(`Updated to ${r.finished.version} (from ${r.finished.from})`);
    if (r?.rolled_back) showToast(`An update to ${r.rolled_back} was cut off: the earlier version was put back`);
    if (autoCheck.peek() && st.access) setTimeout(() => { void check(true); }, 2000);
  } catch (e) { console.warn('update status', e); }
}

/** The pill in the menu bar; nothing while there is no newer version. */
export function UpdatePill() {
  const u = update.value;
  if (!u) return null;
  return <button class="update-pill" data-testid="update-pill" title={`BetterSPICE ${u.version} is ready to install`} onClick={openFound}>Update {u.version}</button>;
}

function Notes({ text }: { text: string }) {
  const l = lines(text);
  if (!l.length) return null;
  return <ul class="update-notes">{l.map((x, i) => <li key={i}>{x}</li>)}</ul>;
}

export function UpdateDialog() {
  useEffect(() => { if (dialog.value === 'update' && status.peek() === null && isDesktop()) void invoke<Status>('update_status').then(s => { status.value = s; }).catch(() => {}); }, []);
  if (dialog.value !== 'update') return null;
  const st = step.value, cur = status.value, u = update.value;
  const busy = st.s === 'work' || st.s === 'checking';
  const close = () => { closeDialog(); if (st.s !== 'work') step.value = { s: 'idle' }; };
  let body: preact.ComponentChildren = null, foot: preact.ComponentChildren = null;
  const closeBtn = (pri = false) => <button class={'btn2' + (pri ? ' pri' : '')} onClick={close}>Close</button>;
  const patchBtn = <button class="btn2" onClick={() => { void installPatchFile(); }}>Install patch file…</button>;
  if (st.s === 'checking' || st.s === 'idle') {
    body = <p>Asking the releases server…</p>; foot = closeBtn();
  } else if (st.s === 'none') {
    body = <p>You have the newest version ({cur?.version ?? st.latest}).</p>; foot = <>{patchBtn}{closeBtn(true)}</>;
  } else if (st.s === 'error') {
    body = <p class="update-err" role="alert">{st.error}</p>; foot = <>{patchBtn}{closeBtn(true)}</>;
  } else if (st.s === 'found' && u) {
    const pkg = u.package;
    const nix = cur?.how === 'nix';
    body = <>
      <p>BetterSPICE <b>{u.version}</b> is ready{u.date ? ` (${u.date})` : ''}. You have {cur?.version}.{u.prerelease ? ' This is a test build.' : ''}</p>
      <Notes text={u.notes} />
      {pkg ? <p class="muted">{pkg.kind === 'patch' ? `A patch of ${mb(pkg.size)}: only what changed. Your circuits, settings and the model library stay.` : pkg.kind === 'setup' ? `This copy is too old for a patch: the full setup, ${mb(pkg.size)}, opens on screen.` : `${mb(pkg.size)} to download.`}</p>
        : nix ? <p class="muted">This copy is installed through Nix, whose files can't be changed from here. The release's flake or closure updates it: see the NixOS README in the release.</p>
          : <p class="muted">There is no package for this kind of install ({cur?.platform}).</p>}
    </>;
    foot = <>{closeBtn()}{pkg && <button class="btn2 pri" data-testid="update-go" onClick={() => { void run('update_install'); }}>{pkg.kind === 'setup' ? 'Download and open setup' : 'Update'}</button>}</>;
  } else if (st.s === 'work') {
    const pct = st.total > 0 ? Math.min(100, Math.round(100 * st.done / st.total)) : 0;
    body = <>
      <p>{st.stage === 'download' ? 'Downloading' : 'Checking and installing'}{st.total > 0 ? ` ${mb(st.done)} of ${mb(st.total)}` : '…'}</p>
      <div class="update-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${pct}%` }} /></div>
      <p class="muted">You can keep working: nothing changes in the open app until it starts again.</p>
    </>;
    foot = st.stage === 'download' ? <button class="btn2" onClick={() => { void invoke('update_cancel'); }}>Cancel</button> : null;
  } else if (st.s === 'patch') {
    const i = st.info;
    body = <>
      <p>Patch to <b>{i.version}</b>{i.date ? ` (${i.date})` : ''}: {i.files} files, {mb(i.size)} once unpacked. You have {cur?.version}.</p>
      <Notes text={i.notes} />
      {i.refusal ? <p class="update-err" role="alert">{i.refusal}. Nothing will be changed.</p>
        : <p class="muted">{i.same ? 'This copy already has this version: only files that differ are replaced.' : 'Your circuits, settings and the model library stay. If anything goes wrong, every file is put back.'}</p>}
    </>;
    foot = <>{closeBtn()}{!i.refusal && <button class="btn2 pri" data-testid="patch-go" onClick={() => { void run('patch_apply', { path: st.path }); }}>Install patch</button>}</>;
  } else if (st.s === 'restart') {
    body = <p role="status">{st.message}. {st.canRestart ? 'Start BetterSPICE again to use it. If you have unsaved work, it asks first.' : ''}</p>;
    foot = st.canRestart ? <>{closeBtn()}<button class="btn2 pri" data-testid="update-restart" onClick={() => { void invoke('update_restart'); }}>Restart now</button></> : closeBtn(true);
  } else { foot = closeBtn(true); }
  return (
    <div class="backdrop" onMouseDown={e => { if (e.target === e.currentTarget && !busy) close(); }}>
      <div class="dlg update" role="dialog" aria-label="BetterSPICE updates">
        <div class="dlg-h"><h2>Updates</h2>{!busy && <span class="x">Esc to close</span>}</div>
        <div class="about-b">
          {body}
          {warning.value && <p class="muted">{warning.value}</p>}
          {cur && !cur.access && st.s !== 'patch' && st.s !== 'restart' && st.s !== 'work' && <p class="muted">This copy has no access to the releases server, so it can't check by itself. A patch file installs without it.</p>}
        </div>
        <div class="dlg-f">
          <label class="update-auto"><input type="checkbox" checked={autoCheck.value} onChange={e => setAuto((e.currentTarget as HTMLInputElement).checked)} /> Check at every start</label>
          <span class="grow" />{foot}
        </div>
      </div>
    </div>
  );
}
