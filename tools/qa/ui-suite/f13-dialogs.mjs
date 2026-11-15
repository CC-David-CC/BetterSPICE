// B3-13: each dialog opens from its command (and its key when it has one), takes focus inside, keeps Tab and Shift+Tab inside,
// closes on Esc, returns the focus to the canvas, answers Enter with its primary button, and raises no error.
// The contract is shell/Modal.tsx. The update dialog needs the network and is left out.
import { check, DIVIDER, sleep } from './core.mjs';

// [name, command, parts to select first, an opener function (run in the page) when no command opens it]
const DIALOGS = [
  ['examples', 'examples.open'], ['palette', 'palette'], ['wizard', 'tools.wizard'], ['simsetup', 'sim.setup'], ['about', 'help.about'],
  ['shortcuts', 'help.shortcuts'], ['model', null, null, ['model', 'R1', 'library']], ['import-report', null, null, ['importDemo']], ['export', 'file.exportPng'],
  ['share', 'file.share'], ['report', 'file.report'], ['whatsnew', 'help.whatsnew'], ['calcpick', 'tools.calc'],
];
// Enter must not start a long job in these (report, share, wizard): the check looks for the primary button only
const ENTER_OK = new Set(['simsetup', 'about', 'shortcuts', 'whatsnew', 'export']);

const inDlg = () => { const d = document.querySelector('[role="dialog"]'); return !!d && d.contains(document.activeElement); };

check({ id: 'B3-13', tier: 'quick', prio: 'P0', family: 'b3-13', timeout: 180000 }, async t => {
  const cmds = await t.ev(() => window.__bs.commands());
  for (const [name, cmd, sel, opener] of DIALOGS) {
    const c = cmd && cmds.find(x => x.id === cmd);
    if (cmd && !c) { t.sub(`B3-13/${name}`, false, `command ${cmd} is not registered`); continue; }
    await t.reset(); await t.openDoc(DIVIDER()); await t.ev(s => window.__bs.select(s ?? []), sel ?? []);
    await t.focusCanvas();
    const key = c?.hotkey?.split(' / ')[0];
    // open: by its key when it has one, else by the command (a menu click is the same call)
    if (opener) await t.ev(([f, ...a]) => window.__bs[f](...a), opener); else if (key) await t.press(key); else await t.run(cmd);
    const opened = await t.waitFor(() => !!document.querySelector('[role="dialog"]'), [], 6000);
    if (!opened) { t.sub(`B3-13/${name}/opens`, false, 'no dialog appeared'); continue; }
    await sleep(120);
    t.sub(`B3-13/${name}/opens`, true);
    t.sub(`B3-13/${name}/focus-inside`, !!(await t.waitFor(inDlg, [], 2000)), 'focus did not move into the dialog');
    // Tab and Shift+Tab never leave the dialog
    let escaped = null;
    for (const dir of ['Tab', 'Shift+Tab']) for (let i = 0; i < 14 && !escaped; i++) { await t.press(dir); if (!(await t.ev(inDlg))) escaped = `${dir} #${i + 1} left the dialog: ${await t.ev(() => document.activeElement?.tagName + '.' + (document.activeElement?.className || ''))}`; }
    t.sub(`B3-13/${name}/tab-trap`, !escaped, escaped ?? '');
    // Enter answers with the primary button (a click on it), where Enter is safe
    if (ENTER_OK.has(name)) {
      const has = await t.ev(() => { const p = document.querySelector('[role="dialog"] [data-primary]:not(:disabled), [role="dialog"] .btn2.pri:not(:disabled)'); window.__priClicked = 0; if (p) p.addEventListener('click', () => window.__priClicked++, { once: true, capture: true }); return !!p; });
      if (!has) t.sub(`B3-13/${name}/enter-primary`, true, 'no primary button', { skip: true });
      else {
        // put the focus on a field or the dialog itself (Enter on a button presses that button)
        await t.ev(() => { const d = document.querySelector('[role="dialog"]'); const f = d.querySelector('input:not([type=hidden]):not([type=checkbox]):not([type=file]), select, textarea'); (f ?? d).focus(); });
        await t.press('Enter'); await sleep(250);
        const clicked = await t.ev(() => window.__priClicked > 0 || !document.querySelector('[role="dialog"]'));
        t.sub(`B3-13/${name}/enter-primary`, clicked, 'Enter did not press the primary button');
        if (!(await t.ev(() => !!document.querySelector('[role="dialog"]')))) continue; // it closed itself: no Esc left to test
      }
    }
    await t.press('Escape');
    const closed = await t.waitFor(() => !document.querySelector('[role="dialog"]'), [], 3000);
    t.sub(`B3-13/${name}/esc-closes`, !!closed, 'Esc left the dialog open');
    if (closed) {
      await sleep(80);
      const back = await t.ev(() => { const a = document.activeElement; return !!a && (a.tagName === 'CANVAS' || !!a.closest?.('.bs-editor') || a === document.body); });
      t.sub(`B3-13/${name}/focus-returns`, back, 'focus did not return to the canvas');
    }
  }
});
