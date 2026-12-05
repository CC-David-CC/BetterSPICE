// Keyboard shortcuts and About dialogs.
import { dialog, closeDialog } from '@/state/ui';
import { commandsVersion } from './commands';
import { Shortcuts } from './KeyBindings';
import { appInfo } from '@/agent/desktop-shell';
import { openWebsite, WEBSITE_NAME } from './website';
import { IS_WEB_APP } from '@/web/mode';

export function HelpDialogs() {
  commandsVersion.value;
  if (dialog.value === 'about') {
    return (
      <div class="backdrop" onMouseDown={e => { if (e.target === e.currentTarget) closeDialog(); }}>
        <div class="dlg about" role="dialog" aria-label="About BetterSPICE">
          <div class="dlg-h"><h2>{import.meta.env.MODE === 'webos' ? 'Analog Workbench' : 'BetterSPICE'}</h2><span class="x">Esc to close</span></div>
          <div class="about-b">
            {import.meta.env.MODE === 'webos' && <p>Modified for WebOS. Based on BetterSPICE, <a href="https://github.com/arwidcool/BetterSPICE">https://github.com/arwidcool/BetterSPICE</a>. <a href="./LICENSE">License</a> · <a href="./source.html">Corresponding source</a></p>}
            <p>A live circuit simulator with a real MNA engine, accurate SPICE runs through ngspice, a part standard you can fill from a datasheet, and an AI agent that works in the same view you do.</p>
            <p class="about-web">Website: <a href="https://bspicesim.com" onClick={e => { e.preventDefault(); void openWebsite(); }}>{WEBSITE_NAME}</a>, with the live demo, the online manual and the calculators.</p>
            {IS_WEB_APP && <p class="about-web">This is the web app: it holds only the open-licensed part of the model library and no encrypted models. <a href={import.meta.env.MODE === 'webos' ? './notices.html' : '/notices.html'} target="_blank" rel="noopener" data-about-notices>Licences and notices</a></p>}
            <AboutVersions />
          </div>
          <div class="dlg-f"><span class="grow" /><button class="btn2 pri" onClick={closeDialog}>Close</button></div>
        </div>
      </div>
    );
  }
  if (dialog.value !== 'shortcuts') return null;
  return <Shortcuts />;
}

/** Versions of the app, engines and runtime (desktop: from the Tauri `app_info` command, AG14). */
function AboutVersions() {
  const v = appInfo.value;
  const rows: [string, string | undefined][] = [
    ['Version', `${v.version}${v.mode === 'browser' ? ' (browser)' : ''}`],
    ['Engine', v.engine],
    ['ngspice', v.ngspice],
    ['WebView2', v.webview],
    ['Tauri', v.tauri],
    ['System', v.os],
    ['Settings and parts', v.configDir],
  ];
  return (
    <table class="about-v muted" style={{ fontSize: '12px', borderCollapse: 'collapse', marginTop: '8px' }}>
      <tbody>{rows.filter(r => r[1]).map(([k, val]) => <tr key={k}><td style={{ paddingRight: '14px', whiteSpace: 'nowrap' }}>{k}</td><td style={{ userSelect: 'text', wordBreak: 'break-all' }}>{val}</td></tr>)}</tbody>
    </table>
  );
}
