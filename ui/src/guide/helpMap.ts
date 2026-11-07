// F1 help map: what the pointer is over -> the guide section that explains it. Plain data (no DOM, no state), so a test
// can check every target against the generated guide (ui/tests/help-map.test.mjs) and the real-app run can hover each
// region (tools/qa/gb-help.mjs). Section ids are the manual's: sNN-K = chapter NN, section K (see tools/manual).
//
// How a rule is chosen (guide/context.ts): from the element under the pointer, walk up; at each ancestor take the first
// rule whose selector it matches. The closest match wins, so specific rules go anywhere in the list and a region's
// own rule is the fallback for everything inside it. A target that starts with "@" is worked out from the state
// (the part selected, the dialog's open tab, a command): see `dynamic` in context.ts.

export interface Rule { sel: string; to: string; what: string }

export const RULES: Rule[] = [
  // ---------------------------------------------------------------- menu bar
  { sel: '.menu .mbtn[data-menu="File"]', to: 's19-2', what: 'File menu' },
  { sel: '.menu .mbtn[data-menu="Edit"]', to: 's19-3', what: 'Edit menu' },
  { sel: '.menu .mbtn[data-menu="View"]', to: 's19-4', what: 'View menu' },
  { sel: '.menu .mbtn[data-menu="Place"]', to: 's19-5', what: 'Place menu' },
  { sel: '.menu .mbtn[data-menu="Simulate"]', to: 's19-6', what: 'Simulate menu' },
  { sel: '.menu .mbtn[data-menu="Analysis"]', to: 's19-7', what: 'Analysis menu' },
  { sel: '.menu .mbtn[data-menu="Tools"]', to: 's19-8', what: 'Tools menu' },
  { sel: '.menu .mbtn[data-menu="Examples"]', to: 's19-9', what: 'Examples menu' },
  { sel: '.menu .mbtn[data-menu="Help"]', to: 's19-10', what: 'Help menu' },
  { sel: '.menu [data-cmd]', to: '@command', what: 'a menu entry: its command' },
  { sel: '.menu .drop[aria-label="File"]', to: 's19-2', what: 'File menu' },
  { sel: '.menu .drop[aria-label="Edit"]', to: 's19-3', what: 'Edit menu' },
  { sel: '.menu .drop[aria-label="View"]', to: 's19-4', what: 'View menu' },
  { sel: '.menu .drop[aria-label="Place"], .menu .msub-drop', to: 's19-5', what: 'Place menu' },
  { sel: '.menu .drop[aria-label="Simulate"]', to: 's19-6', what: 'Simulate menu' },
  { sel: '.menu .drop[aria-label="Analysis"]', to: 's19-7', what: 'Analysis menu' },
  { sel: '.menu .drop[aria-label="Tools"]', to: 's19-8', what: 'Tools menu' },
  { sel: '.menu .drop[aria-label="Examples"]', to: 's19-9', what: 'Examples menu' },
  { sel: '.menu .drop[aria-label="Help"]', to: 's19-10', what: 'Help menu' },
  { sel: '.menu .viewsw', to: 's18-5', what: 'Schematic / Analysis / Split view switch' },
  { sel: '.menu .follow-ai', to: 's49-2', what: 'Follow AI' },
  { sel: '.menu .docname', to: 's46-1', what: 'file name and saved state' },
  { sel: '.menu .mark', to: 'tour', what: 'the logo' },
  { sel: '.menu', to: 's19-1', what: 'the menu bar' },

  // ---------------------------------------------------------------- toolbar
  { sel: '.tool .run', to: 's24-1', what: 'Run / Pause / Halted' },
  { sel: '.tool .speedgrp[aria-label="Simulation speed"], .tool .tbc, .tool .speed-unit, .tool .speed-range:not(.short), .tool .speed-in, .tool .speed-unitsel', to: 's24-3', what: 'timebase' },
  { sel: '.tool .speedgrp[aria-label="Current dot speed"]', to: 's24-6', what: 'current dot speed' },
  { sel: '.tool .read', to: 's24-1', what: 'simulated time' },
  { sel: '.tool .simgrp .simbtn', to: 's26-1', what: 'Simulate button' },
  { sel: '.tool .simgrp', to: 's27-2', what: 'Simulate for / Maximum step' },
  { sel: '.tool .anbtn', to: 's27-1', what: '.ac / .step setup buttons' },
  { sel: '.tool button[aria-label="More tools"]', to: 's18-1', what: 'More tools' },
  { sel: '.tool .tb', to: '@toolbutton', what: 'a toolbar button: its command' },
  { sel: '.tool', to: 's18-1', what: 'the toolbar' },
  { sel: '.tool-more', to: 's18-1', what: 'the folded toolbar menu' },

  // ---------------------------------------------------------------- library (left)
  { sel: '.lib .rsz', to: 's18-6', what: 'resize handle' },
  { sel: '.lib .srch, .lib #lib-search', to: 's22-1', what: 'library search' },
  { sel: '.lib .chips, .lib .chip', to: 's22-2', what: 'source filters' },
  { sel: '.lib .mrow, .lib .mrow-more, .lib .results', to: 's22-4', what: 'model rows' },
  { sel: '.lib .myparts, .lib .urow, .lib .uhead, .lib .uact', to: 's22-6', what: 'My parts' },
  { sel: '.lib .var, .lib .variants', to: '@libpart', what: 'a part in the library: its device entry' },
  { sel: '.lib .subc', to: 's22-3', what: 'subcategory / family group' },
  { sel: '.lib .cat', to: 's22-3', what: 'library category' },
  { sel: '.lib .tree', to: 's22-3', what: 'library tree' },
  { sel: '.lib .lib-empty, .lib .lib-h', to: 's22-1', what: 'library header' },
  { sel: '.lib', to: 'library', what: 'the library' },

  // ---------------------------------------------------------------- document tabs and canvas furniture
  { sel: '.doctabs', to: 's18-4', what: 'circuit tabs' },
  { sel: '.bs-editor .bs-minimap, .bs-editor .bs-maptoggle', to: 's18-3', what: 'sheet overview' },
  { sel: '.bs-editor .bs-crumbs', to: 's21-8', what: 'sheet breadcrumb' },
  { sel: '.canvas .empty-hint, .canvas .ctag', to: 's18-3', what: 'canvas overlays' },
  { sel: '.canvas .badges, .canvas .halt, .canvas .banner', to: 's18-3', what: 'canvas banner' },

  // ---------------------------------------------------------------- inspector and measurements (right)
  { sel: '.side .rsz', to: 's18-6', what: 'resize handle' },
  { sel: '.side', to: 'inspector', what: 'the side column' },
  { sel: '.insp-panel .insp-sec-h.insp-live-h, .insp-panel .insp-read, .insp-panel .stat', to: 's23-5', what: 'live values' },
  { sel: '.insp-panel [data-sec="model"], .insp-panel .insp-model, .insp-panel .insp-mtag', to: 's23-4', what: 'model section' },
  { sel: '.insp-panel .ps, .insp-panel .ps-range, .insp-panel .ps-lim, .insp-panel .ps-lims, .insp-panel .insp-sl, .insp-panel .ps-log', to: 's23-3', what: 'sliders' },
  { sel: '.insp-panel .pi, .insp-panel .pi-pre, .insp-panel .insp-lab.scrub', to: 's23-2', what: 'typing numbers' },
  { sel: '.insp-panel .insp-field', to: '@param', what: 'a parameter: the device entry' },
  { sel: '.insp-panel .linkbtn', to: 's23-6', what: 'All parameters' },
  { sel: '.insp-panel .insp-tabs', to: 's39-2', what: 'Parameters / Code tabs' },
  { sel: '.insp-panel .insp-actions, .insp-panel .insp-btn', to: 's23-1', what: 'inspector buttons' },
  { sel: '.insp-panel .insp-head, .insp-panel .insp-title, .insp-panel .insp-type, .insp-panel .insp-id', to: '@selected', what: 'the selected part: its device entry' },
  { sel: '.insp-panel .insp-sec', to: 's23-1', what: 'inspector section' },
  { sel: '.insp-panel .empty', to: 's23-1', what: 'empty inspector' },
  { sel: '.insp-panel > h2', to: 'inspector', what: 'inspector title' },
  { sel: '.insp-panel', to: 'inspector', what: 'the inspector' },
  { sel: '.meas-panel', to: 's23-7', what: 'Measurements' },

  // ---------------------------------------------------------------- dock: scope, Bode, FFT, logic, console, diagnostics, activity, modules
  { sel: '.scope .rsz', to: 's18-6', what: 'resize handle' },
  { sel: '.scope .stabs button', to: '@docktab', what: 'a dock tab' },
  { sel: '.scope .scope-h .pop-r', to: 's18-9', what: 'Pop out the dock' },
  { sel: '.scope .scope-h .r button[aria-label="Cursors"]', to: 's25-7', what: 'cursors' },
  { sel: '.scope .scope-h .r button[aria-label="Link scope time axes"]', to: 's25-4', what: 'link time axes' },
  { sel: '.scope .scope-h .r button[aria-label="Add scope"]', to: 's25-4', what: 'add scope' },
  { sel: '.scope .scope-h .r', to: 's25-3', what: 'scope zoom / fit / clear' },
  { sel: '.scope .scope-h .dock-meta', to: 's25-12', what: 'activity count' },
  { sel: '.scope .sp-btn[aria-label^="Pop out"]', to: 's18-9', what: 'pop out a scope' },
  { sel: '.scope .sp-btn, .scope .sp-head', to: 's25-4', what: 'scope pane header' },
  { sel: '.scope .lg, .scope .lg-x, .scope .sp-legend, .scope .trace-chip, .scope .tchip', to: 's25-1', what: 'trace legend' },
  { sel: '.scope .wave-read, .scope .wave-tip', to: 's25-7', what: 'scope readout' },
  { sel: '.scope .wave-scrub, .scope .scrub-track', to: 's25-5', what: 'scrub a paused run' },
  { sel: '.scope .bs-logic', to: 's25-10', what: 'logic analyzer' },
  { sel: '.scope .logic-host', to: 's25-10', what: 'logic analyzer' },
  { sel: '.scope .console, .scope .con-wrap', to: 's25-11', what: 'console' },
  { sel: '.scope .diag-list, .scope .diag-row', to: '@diagrow', what: 'a diagnostic: its row in the code list' },
  { sel: '.scope .act-list, .scope .act-row', to: 's25-12', what: 'activity' },
  { sel: '.scope .modpins .mp-tabs button:not(.on), .scope .modpins .mp-tabs .on', to: '@modtab', what: 'module pins / monitor tab' },
  { sel: '.scope .modpins', to: 's21-5', what: 'module pin window' },
  { sel: '.scope .bode-body, .scope .bode', to: 's25-8', what: 'Bode' },
  { sel: '.scope .fft-body, .scope .fft', to: 's25-9', what: 'FFT' },
  { sel: '.scope .wave-plot, .scope .wave-main, .scope .wave-legend, .scope .wave-empty, .scope .wave-hint', to: '@docktabplot', what: 'plot in the dock' },
  { sel: '.scope .scope-stack, .scope .sp', to: 's25-3', what: 'scope' },
  { sel: '.scope .dock-body', to: '@docktabplot', what: 'dock body' },
  { sel: '.scope', to: 's25-3', what: 'the dock' },

  // ---------------------------------------------------------------- status bar
  { sel: '.status .f1-hint', to: 's19-14', what: 'F1 help hint' },
  { sel: '.status .diag', to: 's14-1', what: 'Diagnostics count' },
  { sel: '.status .hint-keys', to: 's18-2', what: 'key hints' },
  { sel: '.status', to: 's18-2', what: 'status bar' },

  // ---------------------------------------------------------------- Analysis view (centre, Ctrl+2) and its pop-out
  { sel: '.an-tools, .an-stats, .an-margins, .an-readout', to: 's28-2', what: 'Analysis tools' },
  { sel: '.an-run, .an-run-txt', to: 's26-4', what: 'run status' },
  { sel: '.an-error, .an-missing, .an-noprobe, .an-empty', to: 's26-4', what: 'Analysis error / empty' },
  { sel: '.an-pg-x, .an-pg-n, .an-meta, .an-log, .an-livenote, .an-hint', to: 's28-1', what: 'Analysis bars' },
  { sel: '.op-wrap, .op-tools, .op-note, .op-filter, .op-more', to: 's27-5', what: 'operating point table' },
  { sel: '.center-an .wave-plot, .center-an .wave-main, .center-an .wave', to: 's28-3', what: 'Analysis plot' },
  { sel: '.center-an .tabs button, .split-an .tabs button, .analysis .tabs button', to: '@setuptab', what: 'analysis tab' },
  { sel: '.center-an .btn2, .split-an .btn2, .analysis .btn2', to: '@anbtn', what: 'Analysis view button' },
  { sel: '.center-an, .split-an, .analysis', to: 's28-1', what: 'the Analysis view' },
  { sel: '.ctx-menu', to: 's28-3', what: 'plot context menu' },

  // ---------------------------------------------------------------- dialogs
  { sel: '.dlg.setup .tabs button', to: '@setuptab', what: 'analysis tab of the setup' },
  { sel: '.dlg.setup', to: 's27-1', what: 'Simulation setup' },
  { sel: '.dlg.wiz .steps .step', to: '@wizstep', what: 'Part Wizard step' },
  { sel: '.dlg.wiz', to: '@wizcurrent', what: 'Part Wizard' },
  { sel: '.dlg.mdl .tabs button', to: '@modeltab', what: 'model dialog tab' },
  { sel: '.dlg.mdl', to: '@modelcurrent', what: 'Model dialog' },
  { sel: '.dlg.moddlg', to: 's21-2', what: 'Create module' },
  { sel: '.dlg.imp', to: 's47-2', what: 'Import report' },
  { sel: '.dlg.expimg', to: 's48-1', what: 'Export image' },
  { sel: '.dlg.keys', to: 'shortcuts', what: 'Keyboard shortcuts' },
  { sel: '.dlg.about', to: 's19-13', what: 'About' },
  { sel: '.ex .ex-cats, .ex .ex-cats button', to: 's51-8', what: 'example categories' },
  { sel: '.ex[role="dialog"]', to: 's51-1', what: 'Examples browser' },
  { sel: '.dlg.pal, .pal', to: 's19-11', what: 'Command palette' },
  { sel: '.dlg.rep, .dlg.report', to: 's48-3', what: 'Report' },
  { sel: '.dlg.sym, .symed', to: 'symbols', what: 'Symbol editor' },
  { sel: '.dlg.upd', to: 's01-1', what: 'Update' },
  { sel: '.dlg', to: 'tour', what: 'a dialog' },

  // ---------------------------------------------------------------- symbol editor (full-screen editor opened from Tools)
  { sel: '.symed .sym-pins, .symed .pin-list', to: 's45-6', what: 'symbol pin list' },
  { sel: '.symed .sym-props, .symed .props', to: 's45-5', what: 'symbol properties' },
  { sel: '.symed .sym-tools, .symed .tools', to: 's45-4', what: 'symbol tools' },
  { sel: '.symed .sym-audit, .symed .audit', to: 's45-7', what: 'symbol audit' },

  // ---------------------------------------------------------------- toasts
  { sel: '.toasts .toast', to: 's18-8', what: 'a message' },
];

// ---------------------------------------------------------------- commands (menu entries, toolbar buttons, palette rows)
// Exact command ids first, then prefixes (longest first).
export const CMD_EXACT: Record<string, string> = {
  'file.new': 's46-1', 'file.open': 's46-1', 'file.save': 's46-1', 'file.saveAs': 's46-1', 'file.close': 's18-4', 'tab.next': 's18-4', 'tab.prev': 's18-4',
  'file.importReport': 's47-2', 'file.import': 's47-1', 'file.report': 's48-3', 'file.exportNetlist': 's48-2', 'file.exportPng': 's48-1',
  'edit.undo': 's20-6', 'edit.redo': 's20-6', 'edit.cut': 's20-6', 'edit.copy': 's20-6', 'edit.paste': 's20-6', 'edit.delete': 's20-6', 'edit.duplicate': 's20-6',
  'edit.selectAll': 's20-5', 'edit.rotate': 's20-6', 'edit.mirror': 's20-6', 'edit.subcircuit': 's21-1', 'view.modules': 's21-5',
  'part.assignModel': 's43-1', 'part.quickModel': 's43-4', escape: 's19-12',
  'view.schematic': 's18-5', 'view.analysis': 's18-5', 'view.split': 's18-5',
  'view.zoomIn': 's20-9', 'view.zoomOut': 's20-9', 'view.fit': 's20-9',
  'view.currentFaster': 's24-6', 'view.currentSlower': 's24-6', 'view.currentFit': 's24-6', 'view.currentReset': 's24-6',
  'view.hideLibrary': 's18-6', 'view.hideInspector': 's18-6', 'view.hideDock': 's18-6', 'view.nextPane': 's19-12', 'view.prevPane': 's19-12', 'view.resetLayout': 's18-6',
  'view.scope': 's25-3', 'view.bode': 's25-8', 'view.fft': 's25-9', 'view.logic': 's25-10', 'view.console': 's25-11', 'view.diagnostics': 's14-1', 'view.activity': 's25-12',
  'view.followAI': 's49-2', 'view.theme': 's18-7', 'view.vcolor': 's18-7', palette: 's19-11', 'view.menuBar': 's19-1',
  'tool.select': 's20-5', 'tool.wire': 's20-2', 'tool.bus': 's21-11', 'tool.busEntry': 's21-11', 'tool.label': 's20-3', 'tool.global': 's21-9', 'tool.port': 's21-9',
  'tool.power': 's20-3', 'tool.gnd': 's20-3', 'tool.probe': 's25-2', 'tool.meter': 's25-1', 'tool.text': 's20-4', 'tool.line': 's20-4', 'tool.rect': 's20-4', 'tool.circle': 's20-4',
  'sim.toggle': 's24-1', 'sim.step': 's24-1', 'sim.reset': 's24-1', 'sim.startRest': 's24-2', 'sim.simulate': 's26-1', 'sim.setup': 's27-1',
  'analysis.tran': 's27-2', 'analysis.ac': 's27-3', 'analysis.dc': 's27-4', 'analysis.op': 's27-5', 'analysis.step': 's27-6', 'analysis.fft': 's27-7',
  'analysis.view': 's28-1', 'analysis.rerun': 's26-1',
  'tools.wizard': 'wizard', 'tools.symbolEditor': 'symbols', 'tools.myParts': 's45-8', 'tools.search': 's22-1', 'tools.aiDemo': 's49-2', 'tools.clearActivity': 's25-12', 'tools.clearConsole': 's25-11',
  'scope.addSelection': 's25-2', 'scope.new': 's25-4', 'scope.cursors': 's25-7', 'scope.link': 's25-4', 'scope.fit': 's25-3',
  'examples.open': 's51-1', 'help.shortcuts': 'shortcuts', 'help.about': 's19-13', 'help.manual': 's19-14', 'help.guide': 's19-14',
  'help.tutorial': 's19-10',
};
export const CMD_PREFIX: [string, string][] = [
  ['sim.speed', 's24-3'], ['sim.threads', 's26-5'], ['analysis.show', 's28-1'], ['place.tline_diff', 'tline'], ['place.tline', 'tline'], ['place.tax', 's22-3'],
  ['file.', 's46-1'], ['edit.', 's20-6'], ['view.', 's19-4'], ['tool.', 's20-1'], ['sim.', 's24-1'], ['analysis.', 's27-1'], ['tools.', 's19-8'], ['scope.', 's25-3'],
  ['help.', 's19-10'], ['examples.', 's51-1'], ['place.', 's20-1'], ['tab.', 's18-4'],
];

// ---------------------------------------------------------------- part types (the canvas, the library, the inspector)
const P = {
  res: 's29-2', cap: 's29-3', ind: 's29-4', pot: 's29-5', xfmr: 's29-6', wireseg: 's29-7',
};
export const TYPE_HELP: Record<string, string> = {
  // passives
  ...P, xfmr_wdg: 's29-6', xfmr_multi: 's29-6', pot_dual: 's29-5', ferrite: 's36-2', rnet: 's36-2', cmc: 's36-2', cap3: 's36-2',
  switch: 's33-4', vswitch: 's33-4', sw: 's33-4', fuse: 's34-2', pptc: 's34-3',
  // sources
  vdc: 's30-3', vsin: 's30-4', vpulse: 's30-5', vsquare: 's30-6', vfunc: 's30-7', ifunc: 's30-7', vpwl: 's30-8', idc: 's30-9', isin: 's30-10',
  vcvs: 's30-11', vccs: 's30-12', ccvs: 's30-13', cccs: 's30-14', gnd: 's30-16', battery: 's36-1', solar: 's34-8',
  // semiconductors
  diode: 's31-2', led: 's31-3', npn: 's31-4', pnp: 's31-4', nmos: 's31-5', pmos: 's31-5', njf: 's31-6', pjf: 's31-6', igbt: 's31-7', darr: 's36-3',
  // analog and power blocks
  opamp: 's32-1', comparator: 's32-2', vref: 's32-3', timer555: 's32-4', timer556: 's32-4', reg: 's32-5', subckt: 's32-8', chip: 's32-8',
  pwmgen: 's32-6', adc: 's32-6', dac: 's32-6', sh: 's32-6', vco: 's32-6', pfd: 's32-6', divider: 's32-6', pid: 's32-6', deadtime: 's32-6', softstart: 's32-6', uvlo: 's32-6', ocp: 's32-6',
  filter: 's32-7', fsm: 's32-7', lut: 's32-7', ctrl: 'ctrl',
  inamp: 's36-3', csa: 's36-3', mult: 's36-3', ota: 's36-3', audioamp: 's33-9', digipot: 's36-3', asensor: 's36-3', bridge_sensor: 's36-3', isense_hall: 's36-3',
  // power ICs
  pwmctl: 's35-2', gatedrv: 's35-2', ledctl: 's35-2', chgctl: 's35-2', hbridge: 's35-2', supervisor: 's35-2',
  loadsw: 's35-1', ldo: 's35-1', buckic: 's35-1', boostic: 's35-1', charger: 's35-1', batprot: 's35-1', psu_module: 's35-1', offline: 's35-1', hbridge2: 's35-1', stepdrv: 's35-1',
  // digital
  not: 's38-1', and: 's38-1', or: 's38-1', nand: 's38-1', nor: 's38-1', xor: 's38-1', dff: 's38-1', counter4: 's38-1', gate: 's38-3', logic: 's38-4', lvlshift: 's37-1',
  // electromechanical and motors
  relay: 's33-1', relay_latch: 's33-2', ssr: 's33-3', encoder: 's33-8', dcmotor: 's33-5', stepper: 's33-6', bldc: 's33-7', solenoid: 's33-8', servo: 's33-8', peltier: 's36-4',
  buzzer: 's33-9', speaker: 's33-9', mic: 's36-4',
  // interface
  amux: 's37-4', rs485: 's37-2', can: 's37-2', rs232: 's37-2', isolator: 's37-3', mcu: 'mcu',
  // opto, sensors, protection, timing
  opto: 's34-1', photodiode: 's34-8', phototr: 's34-8', lamp: 's34-10', led_rgb: 's34-9', led_bar: 's34-9', ws2812: 's34-11', irrx: 's36-4',
  ntc: 's34-4', ptc: 's34-4', rtd: 's34-4', ldr: 's34-8', strain: 's36-3', tcouple: 's34-5', hall: 's34-8', gas: 's36-4', touch: 's36-4', pir: 's36-4', ultrasonic: 's36-4',
  mov: 's35-3', esd: 's35-3', gdt: 's35-3', diac: 's35-3', crd: 's35-3', bridge: 's35-3', diode2: 's35-3', scr: 's35-3', triac: 's35-3',
  xtal: 's34-6', resonator: 's34-6', xo: 's34-7',
  // board parts, displays, RF
  jumper: 's36-2', net_tie: 's36-2', conn: 's36-2', tp: 's36-2', mhole: 's36-2', fiducial: 's36-2',
  seg7: 's34-9', seg7x4: 's34-9', ledmatrix: 's34-9', display: 's37-6',
  antenna: 's36-4', saw: 's36-4', balun: 's36-4', rfamp: 's36-4', attenuator: 's36-4', tline: 'tline', tline_diff: 'tline',
};
/** a family of the part catalogue, for a type that has no entry above (a part type added after this table) */
export const FAMILY_HELP: Record<string, string> = {
  passive: 'dev-passive', passives: 'dev-passive', source: 'dev-sources', sources: 'dev-sources', semi: 'dev-semis', analog: 'dev-ics', power: 'dev-power', digital: 'digital',
  electromech: 'dev-other', interface: 'dev-iface', opto: 'dev-sensors', protection: 'dev-power', sensors: 'dev-sensors', diodes: 'dev-power', motors: 'dev-other', audio: 'dev-other',
  timing: 'dev-sensors', connectors: 'dev-board', transistors: 'dev-semis', displays: 'dev-sensors', logic: 'digital', mcu: 'mcu', mixed: 'dev-board', rf: 'dev-board',
};

// ---------------------------------------------------------------- the schematic canvas
export const CANVAS_HELP = {
  wire: 's20-2', label: 's20-3', power: 's20-3', global: 's21-9', port: 's21-9', probe: 's25-1', sheet: 's21-1', bus: 's21-11', busEntry: 's21-11', graphic: 's20-4',
  /** nothing under the pointer, or the view itself */
  empty: 's18-3',
  /** a diagnostic marker without a code row in the guide */
  diag: 's14-1',
};
/** the row for a diagnostic code is id "code-<CODE>" in the Diagnostics chapter */
export const codeId = (code: string) => `code-${code}`;

// ---------------------------------------------------------------- dock tabs, setup tabs, wizard steps, model tabs
export const DOCKTAB: Record<string, string> = { Scope: 's25-3', Scopes: 's25-4', Bode: 's25-8', FFT: 's25-9', Logic: 's25-10', Console: 's25-11', Diagnostics: 's14-1', Activity: 's25-12', Modules: 's21-5', Guide: 's19-14' };
export const SETUPTAB: Record<string, string> = { Transient: 's27-2', 'AC sweep': 's27-3', 'DC sweep': 's27-4', 'Operating point': 's27-5', 'Parameter step': 's27-6', FFT: 's27-7' };
export const WIZSTEP: string[] = ['s44-1', 's44-2', 's44-3', 's44-4', 's44-5', 's44-6', 's44-7'];
export const MODELTAB: Record<string, string> = { Library: 's43-1', 'Model text': 's43-3', Quick: 's43-4', 'Quick model': 's43-4', 'All parameters': 's43-5', Advanced: 's43-5' };

/** Major regions of the window. Each must have a rule (the test hovers each one and reports any without). */
export const REGIONS: { name: string; sel: string }[] = [
  { name: 'menu bar', sel: '.menu' }, { name: 'menu button File', sel: '.menu .mbtn[data-menu="File"]' }, { name: 'view switch', sel: '.menu .viewsw' },
  { name: 'toolbar', sel: '.tool' }, { name: 'run button', sel: '.tool .run' }, { name: 'timebase', sel: '.tool .speed-range:not(.short)' },
  { name: 'library', sel: '.lib' }, { name: 'library search', sel: '.lib #lib-search' }, { name: 'library chips', sel: '.lib .chips' }, { name: 'library category', sel: '.lib .cat' },
  { name: 'circuit tabs', sel: '.doctabs' }, { name: 'canvas', sel: '.bs-editor canvas:not(.bs-gl)' },
  { name: 'inspector', sel: '.insp-panel' }, { name: 'measurements', sel: '.meas-panel' },
  { name: 'dock', sel: '.scope' }, { name: 'dock tabs', sel: '.scope .stabs' }, { name: 'dock header buttons', sel: '.scope .scope-h .r' },
  { name: 'scope plot', sel: '.scope .wave-plot' }, { name: 'status bar', sel: '.status' },
];
