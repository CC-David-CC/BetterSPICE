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
];

/** The preset whose name matches the package name typed ("SOT-23", "sot23"), if any. */
export function findPackage(name: string): PkgPreset | undefined {
  const k = name.trim().toLowerCase().replace(/[\s_-]+/g, '');
  return k ? PACKAGES.find(p => p.name.toLowerCase().replace(/[\s_-]+/g, '') === k) : undefined;
}
