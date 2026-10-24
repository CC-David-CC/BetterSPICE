// The manual's structure: parts, chapters in order. Each chapter: { key (for cross-references), title, body() }.
import { PART1 } from './part1.mjs';
import { PART2 } from './part2.mjs';
import { PART3 } from './part3.mjs';
import { models, wizard, symbols, templates } from './parts-models.mjs';
import { importCh, exportCh, examples, shortcuts, accuracy, troubleshooting } from './part5.mjs';
import * as D from './devices.mjs';
import * as R from './reference.mjs';

export const VERSION = '1.1';
export const DATE = '25 October 2026';

export const PARTS = [
  PART1,
  PART2,
  PART3,
  { id: 'p4', roman: 'IV', title: 'Parts and models', blurb: 'Every device with every parameter, its unit, default, range and where its value comes from. Digital logic, programmable control blocks, transmission lines, the model catalogue, the model dialog, the Part Wizard and the symbol editor.', chapters: [
    { key: 'dev-passive', title: 'Devices: passives', body: D.passive },
    { key: 'dev-sources', title: 'Devices: sources', body: D.sources },
    { key: 'dev-semis', title: 'Devices: semiconductors', body: D.semis },
    { key: 'dev-ics', title: 'Devices: amplifiers, power blocks and ICs', body: D.ics },
    { key: 'dev-other', title: 'Devices: relays, switches, motors and audio', body: D.other },
    { key: 'dev-sensors', title: 'Devices: sensors, optoelectronics and displays', body: D.sensorsCh },
    { key: 'dev-power', title: 'Devices: power ICs, drivers and protection', body: D.power },
    { key: 'dev-board', title: 'Devices: batteries, board parts and analog blocks', body: D.boardCh },
    { key: 'dev-iface', title: 'Devices: interface chips, switches and microcontrollers', body: D.ifaceCh },
    { key: 'digital', title: 'Digital logic', body: D.digital },
    { key: 'ctrl', title: 'Programmable control blocks', body: D.ctrl },
    { key: 'tline', title: 'Transmission lines, PCB traces and cables', body: D.tline },
    { key: 'catalogue', title: 'The model catalogue', body: D.catalogue },
    { key: 'models', title: 'The model dialog', body: models },
    { key: 'wizard', title: 'Part Wizard', body: wizard },
    { key: 'symbols', title: 'Symbol editor and My parts', body: symbols },
  ] },
  { id: 'p5', roman: 'V', title: 'Files and integration', blurb: 'The circuit, part and symbol file formats, importing KiCad and EasyEDA Pro, exporting pictures, netlists and reports, working with an AI agent, and the bspice command line.', chapters: [
    { key: 'files', title: 'Files and formats', body: R.files },
    { key: 'import', title: 'Importing KiCad and EasyEDA Pro', body: importCh },
    { key: 'export', title: 'Export and reports', body: exportCh },
    { key: 'agents', title: 'Working with an AI agent', body: R.agents },
    { key: 'cli', title: 'The command line (bspice)', body: R.cli },
  ] },
  { id: 'p6', roman: 'VI', title: 'Reference', blurb: 'Every example circuit, every diagnostic, every shortcut, every environment variable, every Part Wizard template field, accuracy and troubleshooting.', chapters: [
    { key: 'examples', title: 'Example circuits', body: examples },
    { key: 'diag-ref', title: 'Diagnostics reference', body: R.diagRef },
    { key: 'shortcuts', title: 'Keyboard shortcuts', body: shortcuts },
    { key: 'env', title: 'Environment variables and files', body: R.env },
    { key: 'templates', title: 'Part templates reference', body: templates },
    { key: 'accuracy', title: 'Accuracy and verification', body: accuracy },
    { key: 'troubleshooting', title: 'Troubleshooting', body: troubleshooting },
  ] },
];
