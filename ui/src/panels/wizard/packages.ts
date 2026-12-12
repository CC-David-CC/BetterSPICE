// Common packages for the Part Wizard's pin step: picking one names the package, sets the mounting and gives the pin
// table that many rows (pins are added, never silently removed). "tab" pins are the exposed tab / pad numbered as
// datasheets do (SOT-223 pin 4, DPAK tab).
import type { Mounting } from './state';

export interface PkgPreset { name: string; pins: number; mounting: Mounting; group: string; note?: string }

const smd = (group: string, names: string, pins: number, note?: string): PkgPreset[] => names.split(' ').map(n => ({ name: n, pins, mounting: 'smd', group, note }));
const tht = (group: string, names: string, pins: number, note?: string): PkgPreset[] => names.split(' ').map(n => ({ name: n, pins, mounting: 'tht', group, note }));

export const PACKAGES: PkgPreset[] = [
  ...smd('Two-terminal SMD', '0201 0402 0603 0805 1206 1210 2010 2512', 2),
  ...smd('Two-terminal SMD', 'SOD-123 SOD-323 SOD-523 SOD-923 MiniMELF MELF SMA SMB SMC DO-214AA DO-214AB DO-214AC PowerDI-123', 2),
  ...tht('Two-terminal through hole', 'Axial DO-35 DO-41 DO-201 Radial-2 5mm-LED 3mm-LED', 2),
  ...tht('Transistor through hole', 'TO-92 TO-126 TO-220 TO-220F TO-247 TO-3P', 3),
  ...tht('Transistor through hole', 'TO-220-5', 5),
  ...smd('Transistor SMD', 'SOT-23 SOT-323 SOT-523 SC-70 SOT-89', 3),
  ...smd('Transistor SMD', 'SOT-223 DPAK D2PAK TO-252 TO-263', 4, 'pin 4 is the tab'),
  ...smd('Transistor SMD', 'SOT-23-5 SC-70-5 TO-263-5', 5),
  ...smd('Transistor SMD', 'SOT-23-6 SC-70-6 SOT-363 TSOT-23-6', 6),
  ...smd('Transistor SMD', 'SOT-23-8 PowerPAK-SO-8 DFN-8 WSON-8 SON-8', 8),
  ...smd('SOIC / SSOP / TSSOP', 'SOIC-8 MSOP-8 TSSOP-8 VSSOP-8', 8),
  ...smd('SOIC / SSOP / TSSOP', 'MSOP-10 VSSOP-10', 10),
  ...smd('SOIC / SSOP / TSSOP', 'SOIC-14 TSSOP-14', 14),
  ...smd('SOIC / SSOP / TSSOP', 'SOIC-16 TSSOP-16 SSOP-16 QSOP-16', 16),
  ...smd('SOIC / SSOP / TSSOP', 'SOIC-20 TSSOP-20 SSOP-20', 20),
  ...smd('SOIC / SSOP / TSSOP', 'SOIC-28 TSSOP-28 SSOP-28', 28),
  ...tht('DIP', 'DIP-4', 4), ...tht('DIP', 'DIP-6', 6), ...tht('DIP', 'DIP-8', 8), ...tht('DIP', 'DIP-14', 14), ...tht('DIP', 'DIP-16', 16),
  ...tht('DIP', 'DIP-18', 18), ...tht('DIP', 'DIP-20', 20), ...tht('DIP', 'DIP-24', 24), ...tht('DIP', 'DIP-28', 28), ...tht('DIP', 'DIP-40', 40),
  ...smd('QFN / DFN', 'DFN-6 QFN-6', 7, 'pin 7 is the exposed pad'),
  ...smd('QFN / DFN', 'QFN-16', 17, 'pin 17 is the exposed pad'), ...smd('QFN / DFN', 'QFN-20', 21, 'pin 21 is the exposed pad'),
  ...smd('QFN / DFN', 'QFN-24', 25, 'pin 25 is the exposed pad'), ...smd('QFN / DFN', 'QFN-32', 33, 'pin 33 is the exposed pad'),
  ...smd('QFN / DFN', 'QFN-48', 49, 'pin 49 is the exposed pad'),
  ...smd('QFP', 'LQFP-32 TQFP-32', 32), ...smd('QFP', 'LQFP-44 TQFP-44', 44), ...smd('QFP', 'LQFP-48 TQFP-48', 48), ...smd('QFP', 'LQFP-64 TQFP-64', 64), ...smd('QFP', 'LQFP-100', 100),
  ...tht('Connectors and modules', 'Header-1x2', 2), ...tht('Connectors and modules', 'Header-1x3', 3), ...tht('Connectors and modules', 'Header-1x4', 4),
  ...tht('Connectors and modules', 'Header-2x5', 10), ...tht('Connectors and modules', 'Terminal-2', 2), ...tht('Connectors and modules', 'Terminal-3', 3),
  ...smd('Transistor SMD', 'TSOT-23-5 SOT-89-5', 5),
  ...smd('Capacitor cases', 'Case-A-3216 Case-B-3528 Case-C-6032 Case-D-7343', 2),
  ...smd('Power inductors', 'Shielded-3x3 Shielded-4x4 Shielded-5x5 Shielded-6x6 Shielded-8x8 Shielded-10x10 Shielded-12x12', 2),
  ...tht('Power inductors', 'Toroid', 2),
  ...smd('LED packages', 'PLCC-2', 2), ...smd('LED packages', 'PLCC-4 5050-4', 4),
  ...tht('Bridge rectifiers', 'GBU KBP', 4), ...smd('Bridge rectifiers', 'MBS', 4),
  ...tht('Crystals and oscillators', 'HC-49 HC-49S', 2), ...smd('Crystals and oscillators', '3215-2', 2), ...smd('Crystals and oscillators', '3225-4 5032-4 7050-4', 4),
];

/** The preset whose name matches the package name typed ("SOT-23", "sot23"), if any. */
export function findPackage(name: string): PkgPreset | undefined {
  const k = name.trim().toLowerCase().replace(/[\s_-]+/g, '');
  return k ? PACKAGES.find(p => p.name.toLowerCase().replace(/[\s_-]+/g, '') === k) : undefined;
}

// ---------- which packages each kind of part really comes in ----------
// Chip sizes (0603 ...) belong to resistors, capacitors, inductors and the other chip parts; diode cases to diodes; an LDO gets
// TO-220, SOT-223, SOT-89, SOT-23-5, DFN and so on. The list only offers common choices: any other package name can still be typed.
const CHIP = '0201 0402 0603 0805 1206 1210 2010 2512';
const SOD = 'SOD-123 SOD-323 SOD-523 SOD-923';
const SMX = 'SMA SMB SMC DO-214AA DO-214AB DO-214AC PowerDI-123';
const DO = 'DO-35 DO-41 DO-201';
const TH3 = 'TO-92 TO-126 TO-220 TO-220F TO-247 TO-3P';
const SOT3 = 'SOT-23 SOT-323 SOT-523 SC-70 SOT-89';
const TAB = 'SOT-223 DPAK D2PAK TO-252 TO-263';
const SOT5 = 'SOT-23-5 TSOT-23-5 SC-70-5';
const SOT6 = 'SOT-23-6 SC-70-6 SOT-363 TSOT-23-6';
const NO8 = 'DFN-8 WSON-8 SON-8';
const SO8 = 'SOIC-8 MSOP-8 TSSOP-8 VSSOP-8';
const SO10 = 'MSOP-10 VSSOP-10';
const SO14 = 'SOIC-14 TSSOP-14';
const SO16 = 'SOIC-16 TSSOP-16 SSOP-16 QSOP-16';
const SO20 = 'SOIC-20 TSSOP-20 SSOP-20';
const SO28 = 'SOIC-28 TSSOP-28 SSOP-28';
const DIP = 'DIP-8 DIP-14 DIP-16 DIP-18 DIP-20 DIP-24 DIP-28 DIP-40';
const QFN = 'DFN-6 QFN-6 QFN-16 QFN-20 QFN-24 QFN-32 QFN-48';
const QFP = 'LQFP-32 TQFP-32 LQFP-44 TQFP-44 LQFP-48 TQFP-48 LQFP-64 TQFP-64 LQFP-100';
const HDR = 'Header-1x2 Header-1x3 Header-1x4 Header-2x5';
const TERM = 'Terminal-2 Terminal-3';
const MODULE = `${HDR} ${TERM}`;
/** an analog or small interface IC */
const ANALOG = `${SOT5} SOT-23-6 SC-70-6 TSOT-23-6 SOT-23-8 DFN-6 ${NO8} ${SO8} ${SO10} ${SO14} SOIC-16 TSSOP-16 DIP-8 DIP-14 DIP-16 QFN-16`;
/** any integrated circuit */
const IC = `${SOT5} ${SOT6} SOT-23-8 ${NO8} ${SO8} ${SO10} ${SO14} ${SO16} ${SO20} ${SO28} ${DIP} ${QFN} ${QFP}`;
const SWITCHER = `${SOT5} SOT-23-6 TSOT-23-6 DFN-6 ${NO8} ${SO8} ${SO10} QFN-16 QFN-20 QFN-24`;
const LDO = `TO-92 TO-126 TO-220 TO-220F TO-220-5 SOT-23 SC-70 SOT-89 SOT-89-5 ${TAB} TO-263-5 ${SOT5} SOT-23-6 TSOT-23-6 DFN-6 ${NO8} SOIC-8 MSOP-8 VSSOP-8 DIP-8 QFN-16`;
const BJT = `${TH3} ${SOT3} ${TAB} SOT-363 SOIC-8`;
const FET = `${TH3} ${SOT3} ${TAB} SOT-23-6 TSOT-23-6 SOT-363 SOT-23-8 PowerPAK-SO-8 ${NO8} SOIC-8`;
const THYRISTOR = `${TH3} SOT-89 ${TAB}`;
const RECT = `${SOD} MiniMELF MELF ${SMX} ${DO} Axial SOT-23 SOT-323 TO-220 TO-220F TO-247 DPAK D2PAK TO-252 TO-263`;

/** Every part template, by kind. A kind with an empty list has no standard package: its name is typed. */
export const PACKAGES_BY_KIND: Record<string, string> = {
  'analog.comparator': ANALOG, 'analog.csa': ANALOG, 'analog.inamp': `${SO8} ${SO10} SOT-23-8 DFN-8 DIP-8 SOIC-14 SOIC-16`, 'analog.mult': `${SO8} ${SO10} ${SO14} SOIC-16 DIP-8 DIP-14 DIP-16 QFN-16`,
  'analog.opamp': ANALOG, 'analog.ota': ANALOG, 'analog.reference': `TO-92 SOT-23 SOT-323 SC-70 SOT-89 ${SOT5} SOT-23-6 DFN-6 DFN-8 ${SO8} DIP-8`, 'analog.timer555': `DIP-8 ${SO8} DFN-8`,
  'audio.audioamp': `${SO8} ${SO10} ${SO14} ${SO16} ${SO20} DIP-8 DIP-14 DIP-16 ${NO8} QFN-16 QFN-20 TO-220-5`, 'audio.buzzer': 'Radial-2 Terminal-2 Header-1x2', 'audio.mic': 'Radial-2 Terminal-2 Header-1x2 Header-1x3 Header-1x4', 'audio.speaker': 'Terminal-2 Header-1x2',
  'connectors.conn': MODULE, 'connectors.fiducial': '', 'connectors.jumper': 'Header-1x2 Header-1x3', 'connectors.mhole': '', 'connectors.net_tie': '', 'connectors.tp': '',
  'controller.charger': IC, 'controller.led': IC, 'controller.pwm': IC, 'converter.adc': IC, 'converter.dac': IC, 'digital.mcu': IC, 'mcu.mcu': IC,
  'diode.led': `0201 0402 0603 0805 1206 PLCC-2 3mm-LED 5mm-LED`, 'diode.rectifier': RECT, 'diode.schottky': RECT, 'diode.tvs': `0201 0402 0603 ${SOD} ${SMX} ${DO} Axial SOT-23 SOT-323`, 'diode.zener': `${SOD} MiniMELF MELF ${SMX} ${DO} SOT-23 SOT-323 SOT-89`,
  'diodes.bridge': 'GBU KBP MBS DIP-4', 'diodes.crd': `${SOD} MiniMELF MELF SMA SMB DO-35 DO-41 SOT-23 SOT-89 TO-252`, 'diodes.diac': `${SOD} ${SMX} ${DO} TO-92 TO-220`, 'diodes.diode2': `SOT-23 SOT-323 SOT-523 SC-70 SOT-363 SOT-23-6 TO-220 TO-220F TO-247 TO-3P ${TAB}`, 'diodes.scr': THYRISTOR, 'diodes.triac': THYRISTOR,
  'displays.display': HDR, 'displays.ledmatrix': `${HDR} DIP-16`, 'displays.seg7': HDR, 'displays.seg7x4': HDR,
  'driver.gate': `${SOT5} SOT-23-6 TSOT-23-6 DFN-6 ${NO8} ${SO8} ${SO14} ${SO16} SOIC-20 DIP-8 DIP-14 DIP-16 QFN-16`,
  'generic.subckt': `${IC} TO-220-5 TO-263-5`,
  'electromech.encoder': 'Header-1x3 Header-1x4 Terminal-3', 'electromech.relay': `DIP-4 DIP-6 DIP-8 DIP-14 DIP-16 ${TERM}`, 'electromech.relay_latch': `DIP-8 DIP-14 DIP-16 ${TERM}`, 'electromech.ssr': `DIP-4 DIP-6 DIP-8 SOIC-8 ${TERM}`, 'electromech.sw': `DIP-4 DIP-6 DIP-8 DIP-14 DIP-16 DIP-20 ${MODULE}`,
  'interface.amux': `${SOT5} SOT-23-6 SC-70-6 ${SO8} ${SO10} ${SO14} ${SO16} SOIC-20 TSSOP-20 DIP-14 DIP-16 DIP-24 QFN-16 QFN-20 QFN-24`, 'interface.can': `SOIC-8 VSSOP-8 ${NO8} DIP-8`, 'interface.chip': IC, 'interface.isolator': `SOIC-8 VSSOP-8 DIP-8 SOIC-16 SSOP-16 QSOP-16`, 'interface.rs232': `${SO16} DIP-16 SOIC-20 SSOP-20 QFN-16`, 'interface.rs485': `SOIC-8 MSOP-8 VSSOP-8 ${NO8} DIP-8`,
  'logic.gate': `${SOT5} SOT-23-6 SC-70-6 SOT-363 TSOT-23-6 ${SO14} SOIC-16 TSSOP-16 DIP-14 DIP-16`, 'logic.logic': `${SOT5} SOT-23-6 SC-70-6 SOT-363 ${SO14} ${SO16} ${SO20} DIP-14 DIP-16 DIP-20`, 'logic.lvlshift': `SOT-23-6 SC-70-6 SOT-363 ${SO8} ${SO14} ${SO16} ${SO20} QFN-16 QFN-20`,
  'mixed.digipot': `SOT-23-6 ${SO8} ${SO10} TSSOP-14 SOIC-14 DIP-8 DFN-8`,
  'motors.bldc': MODULE, 'motors.dcmotor': 'Terminal-2 Header-1x2', 'motors.hbridge2': `${SO16} SOIC-20 TSSOP-20 ${SO28} DIP-16 QFN-16 QFN-24 QFN-32 ${HDR}`, 'motors.peltier': 'Terminal-2 Header-1x2', 'motors.servo': 'Header-1x3', 'motors.solenoid': 'Terminal-2 Header-1x2', 'motors.stepdrv': `${SO28} QFN-24 QFN-32 QFN-48 ${HDR}`, 'motors.stepper': 'Header-1x4 Terminal-2 Terminal-3',
  'opto.irrx': 'TO-92 Header-1x3', 'opto.lamp': 'Axial Radial-2 Terminal-2', 'opto.led_bar': 'DIP-16 DIP-20', 'opto.led_rgb': 'PLCC-4 5050-4', 'opto.opto': 'DIP-4 DIP-6 DIP-8 SOIC-8', 'opto.photodiode': '0603 0805 1206 3mm-LED 5mm-LED Radial-2 SOD-123', 'opto.phototr': '0603 0805 1206 3mm-LED 5mm-LED Radial-2 SOT-23 TO-92', 'opto.ws2812': '5050-4 PLCC-4',
  'passive.capacitor': `${CHIP} Case-A-3216 Case-B-3528 Case-C-6032 Case-D-7343 Axial Radial-2`, 'passive.inductor': `${CHIP} Shielded-3x3 Shielded-4x4 Shielded-5x5 Shielded-6x6 Shielded-8x8 Shielded-10x10 Shielded-12x12 Axial Radial-2 Toroid`, 'passive.resistor': `${CHIP} MiniMELF MELF Axial Radial-2 TO-220 TO-247`, 'passive.transformer': `DIP-6 DIP-8 ${TERM} Header-1x4`,
  'passives.cap3': '', 'passives.cmc': '', 'passives.ferrite': `${CHIP} Axial`, 'passives.pot_dual': 'Terminal-3 Header-1x3', 'passives.rnet': 'SOIC-8 SOIC-14 SOIC-16 DIP-8 DIP-14 DIP-16', 'passives.xfmr_multi': `DIP-6 DIP-8 DIP-16 ${TERM} Header-1x4`,
  'power.batprot': 'SOT-23-6 TSOT-23-6 DFN-6', 'power.boostic': SWITCHER, 'power.buckic': `${SWITCHER} TO-220-5 TO-263-5`, 'power.charger': SWITCHER, 'power.ldo': LDO, 'power.loadsw': `${SOT5} SOT-23-6 SC-70-6 TSOT-23-6 DFN-6 ${NO8} SOIC-8 MSOP-8 VSSOP-8`, 'power.offline': 'DIP-8 SOIC-8 TO-220 TO-220F TO-220-5 TO-263-5', 'power.psu_module': `${MODULE} DIP-24`,
  'protection.esd': `0201 0402 0603 ${SOD} SOT-23 SOT-323 SOT-523 SC-70 ${SOT5} ${SOT6} DFN-6 QFN-6 ${NO8}`, 'protection.fuse': `${CHIP} Axial Radial-2`, 'protection.gdt': 'Axial Radial-2', 'protection.mov': `${CHIP} Radial-2`, 'protection.pptc': `${CHIP} Radial-2`,
  'regulator.boost': `${SWITCHER} ${MODULE}`, 'regulator.buck': `${SWITCHER} TO-220-5 TO-263-5 ${MODULE}`, 'regulator.chargepump': `${SOT5} SOT-23-6 TSOT-23-6 DFN-6 ${NO8} ${SO8} DIP-8`, 'regulator.ldo': LDO,
  'rf.antenna': '0402 0603 0805 1206 Header-1x2', 'rf.attenuator': 'SOT-23-5 SOT-23-6 DFN-6 DFN-8 QFN-16', 'rf.balun': '', 'rf.rfamp': 'SOT-89 SOT-23-5 SOT-23-6 SOT-363 DFN-6 QFN-16', 'rf.saw': 'DFN-6 QFN-6',
  'sensors.asensor': `TO-92 SOT-23 ${SOT5} SOIC-8 DFN-6 DFN-8 Header-1x3`, 'sensors.bridge_sensor': 'SOIC-8 DIP-8 Header-1x4 Terminal-2', 'sensors.gas': 'Header-1x4', 'sensors.hall': 'TO-92 SOT-23 SOT-89 SOT-23-5 SOT-23-6', 'sensors.isense_hall': 'SOIC-8 SOIC-16', 'sensors.ldr': 'Radial-2', 'sensors.ntc': `${CHIP} Axial Radial-2 DO-35`, 'sensors.pir': 'Header-1x3', 'sensors.ptc': `${CHIP} Axial Radial-2 DO-35`, 'sensors.rtd': `0603 0805 1206 Radial-2 ${TERM} Header-1x2`, 'sensors.strain': 'Terminal-2 Header-1x2', 'sensors.tcouple': 'Terminal-2 Header-1x2', 'sensors.touch': 'SOT-23-6 TSOT-23-6 DFN-6', 'sensors.ultrasonic': 'Header-1x4',
  'sources.solar': 'Terminal-2 Header-1x2',
  'timing.pll': `SOIC-8 DIP-8 ${SO14} ${SO16} DIP-14 DIP-16 QFN-16 QFN-24 QFN-32`, 'timing.resonator': 'Radial-2 Header-1x3', 'timing.timer556': `DIP-14 ${SO14}`, 'timing.xo': '3225-4 5032-4 7050-4 DIP-4 DIP-8', 'timing.xtal': 'HC-49 HC-49S 3215-2 3225-4 5032-4',
  'transistor.igbt': 'TO-220 TO-220F TO-247 TO-3P DPAK D2PAK TO-252 TO-263', 'transistor.jfet': 'TO-92 SOT-23 SOT-323 SOT-523 SC-70 SOIC-8', 'transistor.nmos': FET, 'transistor.npn': BJT, 'transistor.pmos': FET, 'transistor.pnp': BJT, 'transistors.darr': `DIP-16 DIP-18 ${SO16} SOIC-20`,
};

const byName = new Map(PACKAGES.map(p => [p.name, p]));
const listOf = (names: string): PkgPreset[] => [...new Set(names.split(/\s+/).filter(Boolean))].map(n => byName.get(n)).filter((p): p is PkgPreset => !!p);

/** What a part template can be, for "generic.device" (the part names its device type): every template of that device. */
export function packagesFor(kind: string, device: string | undefined, all: Array<{ kind: string; device: string }>): PkgPreset[] {
  const names = PACKAGES_BY_KIND[kind];
  if (names !== undefined) return listOf(names);
  // the generic part: the lists of the templates of its device type; nothing is known about it until one is chosen
  const same = all.filter(t => t.device === device && PACKAGES_BY_KIND[t.kind] !== undefined);
  if (same.length) return listOf(same.map(t => PACKAGES_BY_KIND[t.kind]).join(' '));
  return device ? PACKAGES : [];
}
