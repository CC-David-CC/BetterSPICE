import { hand } from './_ex1.mjs';

// 0.9.0 examples run, agent EX1 round 2, batch B: battery protection (batprot) and linear charge controllers (chgctl), hand-placed.
// batprot dw01a pins od cs oc td vcc gnd; chgctl pins vin bat gnd cs gate (the pass element is an external P-channel switch).
const sim = (stop, speed, dt = 1e-5, vRange = 5, extra = {}) => ({ dt, speed, vRange, simulate: { stop, maxStep: dt * 2.5 }, ...extra });
const FET = { vto: 1, kp: 20 };

// cell, DW01A with its filter, the two series N-channel switches in the negative lead; the right side is added by `right`
function pack(c, o) {
  const H = hand(c);
  c.two('B1', 'battery', [6, 10], 'd', 4, o.cell, 'liion'); H.gnd('B1.1');
  H.w('B1.0', [o.xr, 10]);
  c.two('R1', 'res', [14, 10], 'd', 4, { r: 100 });
  c.two('C1', 'cap', [18, 19], 'd', 4, { c: 100e-9 }); H.gnd('C1.1');
  c.sym('U1', 'batprot', [28, 19], 'md', o.prot, 'dw01a');
  H.w('R1.1', [14, 19], 'U1.vcc'); H.gnd('U1.gnd');
  c.two('R2', 'res', [27, 16], 'u', 4, { r: 2000 }); H.lab('PM', 'R2.1');
  H.lab('CSN', 'U1.cs'); H.w('U1.td', [29, 14]); H.gnd([29, 14]);
  c.sym('Q1', 'nmos', [27, 30], 'd', FET, 'power');
  c.sym('Q2', 'nmos', [33, 30], 'md', FET, 'power');
  H.gnd('Q1.s'); H.w('Q1.d', 'Q2.d');
  H.w('U1.od', 'Q1.g'); H.w('U1.oc', [29, 25], [33, 25], 'Q2.g');
  H.w('Q2.s', [o.xr, 31]);
  H.lab('PM', [40, 31]); H.pr('PM', [40, 31]); H.pr('CSN', 'U1.cs'); H.pr('OD', [27, 25]); H.pr('OC', [31, 25]); H.pr('BP', [10, 10]);
  return H;
}

// linear charger: source, external P-channel pass switch, 0.1 ohm sense resistor and the cell; the controller U1 below left
function lin(c, o) {
  const H = hand(c);
  if (o.panel) {
    c.two('PV', 'solar', [4, 6], 'd', 4, o.panel); H.gnd('PV.1');
    c.two('D1', 'diode', [6, 6], 'r', 4, {}, 'schottky'); H.w('PV.0', 'D1.0');
    H.w('D1.1', [21, 6]); H.lab('VIN', [11, 6]); H.lab('PVP', 'PV.0'); H.pr('PVP', 'PV.0'); H.pr('VIN', [11, 6]);
  } else H.vsrc('V1', 'vdc', 4, 6, { v: o.vin }, 'VIN');
  c.sym('Q1', 'pmos', [20, 10], 'mx', { vto: -1.5, kp: 20, cgs: 1e-9, cgd: 2e-10 }, 'power');
  H.w('Q1.s', [21, 6]); if (!o.panel) H.lab('VIN', [21, 6]);
  c.sym('U1', 'chgctl', [10, 16], 'mx', o.ctl, o.kind);
  H.lab('VIN', 'U1.vin');
  H.w('U1.gnd', [8, 10]); H.gnd([8, 10]);
  H.w('U1.gate', [16, 14], [16, 10], 'Q1.g');
  H.w('Q1.d', [21, 14]);
  c.two('RS', 'res', [21, 14], 'r', 5, { r: 0.1 });
  H.w('U1.cs', [19, 16], [19, 14], [21, 14]);
  H.w('U1.bat', [26, 18], [26, 14]);
  c.two('B1', 'battery', [32, 14], 'd', 4, o.cell, o.chem); H.gnd('B1.1');
  H.w('RS.1', 'B1.0');
  H.pr('BAT', [27.5 | 0, 14]); H.lab('BAT', [27, 14]); H.pr('CS', [21, 12]); H.lab('CS', [21, 12]); H.pr('GATE', [16, 12]); H.lab('GATE', [16, 12]);
  H.i('I charge', 'RS');
  return H;
}

export default function (def) {
  def({ slug: 'dw01a-liion-protection-short-circuit', category: 'Batteries and charging', name: 'Li-ion cell protection with a DW01A and two MOSFETs, load short-circuit',
    description: 'A DW01A protection IC watches a single Li-ion cell. Two series N-channel MOSFETs in the negative lead are its switches: Q1 (gate OD) cuts the discharge, Q2 (gate OC) cuts the charge. The IC senses the voltage across the MOSFETs on CS. A 10 Ω load gives only a few tens of millivolts, but a short circuit at 30 ms drives CS above 0.15 V and the IC turns Q1 off 10 ms later, so the cell is isolated from the short.',
    tags: ['batprot', 'dw01a', 'li-ion', 'short circuit'],
    sim: sim(80e-3, 8e-3, 5e-6, 4.5) }, c => {
    const H = pack(c, { cell: { v: 3.7, r: 0.05 }, prot: {}, xr: 50 });
    c.two('RL', 'res', [44, 10], 'd', 6, { r: 10 }); H.w('RL.1', [44, 31]);
    c.sym('S1', 'vswitch', [50, 21], 'md', { von: 2.5, voff: 2.5, ron: 0.1, roff: 1e9 });
    H.w('S1.a', [50, 10]); H.w('S1.b', [50, 31]);
    c.two('VF', 'vpwl', [56, 20], 'd', 4, { points: [[0, 0], [30e-3, 0], [30.001e-3, 5], [80e-3, 5]] });
    H.w('S1.c+', 'VF.0'); H.w('S1.c-', [54, 22]); H.gnd([54, 22]); H.gnd('VF.1');
    H.i('I load', 'RL');
  });

  def({ slug: 'dw01a-overcharge-cutoff-wrong-charger', category: 'Batteries and charging', name: 'Li-ion overcharge cut-off by a DW01A when a charger puts out too much',
    description: 'A nearly full Li-ion cell is connected to a wrong charger: a 5.6 V source with 1 Ω of series resistance and no current limit. The charge current climbs above 1 A and the cell terminal passes 4.25 V. The DW01A waits its 80 ms overcharge delay and then turns the charge MOSFET Q2 off through OC, so the cell stops receiving current and sits at its own open-circuit voltage.',
    tags: ['batprot', 'dw01a', 'overcharge', 'li-ion'],
    sim: sim(1.5, 0.15, 1e-3, 6) }, c => {
    const H = pack(c, { cell: { capacity_ah: 3e-4, soc: 0.9, r: 0.2 }, prot: {}, xr: 44 });
    c.two('RS', 'res', [44, 10], 'd', 4, { r: 0.5 });
    c.two('VC', 'vpwl', [44, 14], 'd', 4, { points: [[0, 4], [0.4, 4.7], [1.5, 4.7]] }); H.w('VC.1', [44, 31]);
    H.i('I charge', 'RS');
  });

  def({ slug: 'li-ion-cc-cv-linear-charger-chgctl-pass-fet', category: 'Batteries and charging', name: 'Li-ion linear charger with a charge controller, a P-channel pass switch and a sense resistor',
    description: 'A charge controller (chgctl, constant current then constant voltage) drives the gate of an external P-channel switch from a 5 V input and watches the 0.1 Ω sense resistor in series with the cell. A deeply discharged cell first gets only 50 mA below 3.3 V (pre-charge), then 0.5 A until it reaches 4.2 V, then 4.2 V while the current falls, and the charge stops below 50 mA. A small cell model (0.3 mAh) makes the whole cycle fit in 3.5 s.',
    tags: ['chgctl', 'li-ion', 'cc-cv', 'charger'],
    sim: sim(4, 0.4, 1e-3, 5) }, c => lin(c, { vin: 5, kind: 'cccv', ctl: { ichg: 0.5, vfloat: 4.2, iterm: 0.05, rsense: 0.1, vpre: 3.3, precharge: 0.05 }, cell: { capacity_ah: 3e-4, soc: 0, r: 0.1 }, chem: 'liion' }));

  def({ slug: 'lead-acid-float-charger-chgctl-12v', category: 'Batteries and charging', name: 'Lead-acid float charger for a 12 V battery with a charge controller',
    description: 'The float variant of the charge controller charges a 12 V lead-acid battery (six cells) from a 15 V supply through an external P-channel switch. It limits the current to 1 A, then holds the battery at 13.0 V. It never terminates: once the battery is full a trickle current of about 0.16 A keeps flowing, set by the float voltage and the internal resistance of the battery.',
    tags: ['chgctl', 'lead-acid', 'float', 'charger'],
    sim: sim(8, 0.8, 2e-3, 15) }, c => lin(c, { vin: 15, kind: 'float', ctl: { ichg: 1, vfloat: 13.0, rsense: 0.1 }, cell: { capacity_ah: 5e-4, soc: 0.3, r: 0.5, cells: 6 }, chem: 'leadacid' }));

  def({ slug: 'solar-lead-acid-float-charger-chgctl', category: 'Batteries and charging', name: 'Solar panel float charger for a 12 V lead-acid battery with a charge controller',
    description: 'A 36-cell solar panel (21.6 V open circuit, 0.6 A short circuit in full sun) charges a 12 V lead-acid battery through a blocking diode, a charge controller in float mode and a P-channel switch. In weak light (600 W/m²) the panel gives only 0.35 A and the switch is wide open. In full sun the controller limits the current to 0.4 A. Once the battery reaches 13.0 V it is held there and the current falls to about 0.18 A.',
    tags: ['chgctl', 'solar', 'lead-acid', 'float'],
    sim: sim(6, 0.6, 2e-3, 22) }, c => lin(c, { panel: { isc: 0.6, voc: 0.6, cells: 36, g: 600 }, kind: 'float', ctl: { ichg: 0.4, vfloat: 13.0, rsense: 0.1 }, cell: { capacity_ah: 5e-4, soc: 0.3, r: 0.5, cells: 6 }, chem: 'leadacid' }));

  def({ slug: 'dw01a-overdischarge-cutoff-and-charger-release', category: 'Batteries and charging', name: 'Li-ion over-discharge cut-off by a DW01A and release when a charger is connected',
    description: 'A Li-ion cell runs a 10 Ω load through the DW01A protection switches. When the cell voltage falls below the over-discharge threshold (set to 3.0 V here) the IC turns the discharge switch Q1 off after 40 ms and the load is disconnected. The cell then rests at its own voltage until a charger is connected at 1 s. Its current flows through the body diode of Q1, the cell voltage passes 3.1 V and the IC turns Q1 on again.',
    tags: ['batprot', 'dw01a', 'over-discharge', 'li-ion'],
    sim: sim(2.5, 0.25, 1e-3, 5) }, c => {
    const H = pack(c, { cell: { capacity_ah: 3e-4, soc: 0.15, r: 0.15 }, prot: { v_od: 3.0 }, xr: 52 });
    c.two('RL', 'res', [44, 10], 'd', 6, { r: 10 }); H.w('RL.1', [44, 31]);
    c.sym('S1', 'vswitch', [52, 16], 'md', { von: 2.5, voff: 2.5, ron: 0.05, roff: 1e9 });
    H.w('S1.a', [52, 10]);
    c.two('RC', 'res', [52, 20], 'd', 4, { r: 1 }); H.w('S1.b', 'RC.0');
    c.two('VC', 'vdc', [52, 24], 'd', 4, { v: 5 }); H.w('VC.1', [52, 31]);
    c.two('VS', 'vpwl', [58, 15], 'd', 4, { points: [[0, 0], [1.0, 0], [1.001, 5], [2.5, 5]] });
    H.w('S1.c+', 'VS.0'); H.w('S1.c-', [56, 17]); H.gnd([56, 17]); H.gnd('VS.1');
    H.i('I load', 'RL'); H.i('I cell', 'B1');
  });

  def({ slug: 'mcp73831-liion-charger-usb-status-led', category: 'Batteries and charging', name: 'MCP73831 Li-ion charger from USB with a status LED',
    description: 'An MCP73831 linear charger takes 5 V from a USB port and charges a single Li-ion cell. The programming resistor sets the fast-charge current: 1000 / 2 kΩ = 500 mA. The cell is charged at constant current until it reaches 4.2 V, then at constant voltage while the current tapers. The STAT pin pulls its LED low while the charge is running. A small cell model charges in a couple of seconds.',
    tags: ['charger', 'mcp73831', 'li-ion', 'usb'],
    sim: sim(3, 0.3, 1e-3, 5) }, c => {
    const H = hand(c);
    H.vsrc('V5', 'vdc', 4, 8, { v: 5 }, 'VCC');
    c.two('CIN', 'cap', [14, 9], 'd', 4, { c: 4.7e-6, esr: 0.01 }); H.lab('VCC', 'CIN.0'); H.gnd('CIN.1');
    c.sym('U1', 'charger', [24, 14], 'r', { vfloat: 4.2 }, 'mcp73831');
    H.lab('VCC', 'U1.vdd'); H.gnd('U1.vss');
    c.two('RP', 'res', [19, 16], 'd', 4, { r: 2000 }); H.w('U1.prog', [19, 14], 'RP.0'); H.gnd('RP.1');
    c.two('RD1', 'res', [35, 9], 'd', 4, { r: 1000 }); H.lab('VCC', 'RD1.0');
    c.two('D1', 'led', [35, 13], 'l', 4, { color: 'red' }); H.w('RD1.1', 'D1.0'); H.w('U1.stat', 'D1.1');
    c.two('B1', 'battery', [38, 15], 'd', 4, { capacity_ah: 3e-4, soc: 0.2, r: 0.15 }, 'liion'); H.gnd('B1.1');
    c.two('CB', 'cap', [32, 15], 'd', 4, { c: 4.7e-6, esr: 0.01 }); H.gnd('CB.1');
    H.w('U1.vbat', [38, 15]);
    H.tp('BAT', [34, 15]); H.tp('STAT', [30, 13]);
    H.i('I battery', 'B1');
  });
}
