//! Randomised symbols (library ids, values, pin names, fields) through netlist -> matcher -> emission ->
//! import check, and the emitted document through the engine loader: nothing may panic, hang or emit a
//! non-finite number, whatever the symbol looks like.

use std::collections::BTreeMap;

use bs_import::ir::*;

struct Lcg(u64);
impl Lcg {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        self.0 >> 33
    }
    fn below(&mut self, n: usize) -> usize {
        (self.next() as usize) % n.max(1)
    }
    fn pick<'a>(&mut self, v: &'a [&'a str]) -> &'a str {
        v[self.below(v.len())]
    }
}

const LIBS: &[&str] = &[
    "Device:R", "Device:C", "Device:C_Polarized", "Device:L", "Device:D", "Device:LED", "Device:D_Zener", "Device:D_Schottky", "Device:Crystal", "Device:Crystal_GND24", "Device:Fuse",
    "Device:R_Pack04", "Device:R_Potentiometer", "Device:Q_NPN_BCE", "Device:Q_PNP_EBC", "Device:Q_NMOS_GDS", "Device:Q_PMOS_GSD", "Device:Battery_Cell", "Device:FerriteBead", "Device:Buzzer",
    "Transistor_BJT:BC847", "Transistor_FET:AO3401A", "Transistor_FET:IRF540N", "Amplifier_Operational:LM358", "Amplifier_Operational:TL072", "Comparator:LM393", "Timer:NE555P",
    "Regulator_Linear:AMS1117-3.3", "Regulator_Linear:LM317_TO-220", "Regulator_Switching:LM2596S-5", "Reference_Voltage:TL431", "74xx:74HC00", "74xx:74HC595", "4xxx:4051",
    "Interface_CAN_LIN:TJA1050", "Interface_UART:MAX485E", "Relay:G5LE-1", "Relay:DIPxx-1Axx-xxx", "Switch:SW_Push", "Switch:SW_DIP_x04", "Switch:SW_SPDT", "Connector:USB_C_Receptacle",
    "Connector_Generic:Conn_01x04", "Connector_Generic:Conn_02x05_Odd_Even", "Connector:TestPoint", "Mechanical:MountingHole", "Isolator:PC817", "Power_Protection:USBLC6-2SC6",
    "Sensor_Current:INA180A1", "Driver_FET:IR2104", "Driver_Motor:DRV8833PWP", "Logic_LevelTranslator:SN74LVC1T45DBV", "MCU_ST_STM32F1:STM32F103C8Tx", "Memory_Flash:W25Q128JVS",
    "Device:Transformer_1P_1S", "Diode_Bridge:DB107", "Diode:BAV99", "Diode:BAT54S", "Relay_SolidState:AQY212", "power:GND", "power:+5V", "power:PWR_FLAG", "Lib:XYZ123", "Lib:CL05A105KA5NQNC",
    "Simulation_SPICE:VSIN", "Simulation_SPICE:VDC", "pspice:VSOURCE", "", "Lib:", ":", "A:B:C", "Device:R_Small_US",
];

const VALUES: &[&str] = &[
    "", "0", "-5", "1e999", "4k7", "4K7", "0R", "10u", "100n", "1N4148", "BC547", "LM358", "3V3", "+5V", "Ω", "NaN", "inf", "100%", "1/4W", "47uF/16V", "0.1uF,16V_0402", "104", "R", "9999999999999999999999",
    "5.1k 1%", "dc 12", "pulse(0 5 0 1n 1n 5u 10u)", "sin(0 1 1k)", "AMS1117-3.3", "TLV9062IDGKR", "CL05A105KA5NQNC", "74HC00", "-", "~", "µ", "1e-400", "0.0", "1.5.3", "--1",
];

const PIN_NAMES: &[&str] = &[
    "", "~", "A", "K", "1", "2", "3", "B", "C", "E", "G", "D", "S", "IN+", "IN-", "OUT", "V+", "V-", "VCC", "VDD", "GND", "VSS", "EN", "FB", "SW", "NC", "1IN+", "1IN-", "1OUT", "OUTA", "IN2-", "A1", "K1", "COM",
    "NO", "NC1", "CTRL", "THR", "TRIG", "DIS", "RST", "Q", "ANODE", "CATHODE", "~{CS}", "SDA", "SCL", "+", "-", "VBUS", "D+", "D-", "CC1", "SHIELD", "VIN", "VOUT", "ADJ", "BOOT", "PGND", "AGND", "Pin_1", "X1", "X2",
];

const ETYPES: &[&str] = &["passive", "input", "output", "bidirectional", "power_in", "power_out", "no_connect", "unspecified", "tri_state", "open_collector", "free", ""];

const FIELD_KEYS: &[&str] = &[
    "Sim.Device", "Sim.Type", "Sim.Pins", "Sim.Params", "Sim.Library", "Sim.Name", "Spice_Primitive", "Spice_Model", "Spice_Node_Sequence", "Spice_Lib_File", "Footprint", "Description", "MPN", "LCSC",
    "Manufacturer", "Datasheet", "ki_keywords",
];

const FIELD_VALUES: &[&str] = &[
    "", "R", "C", "L", "D", "NPN", "PNP", "NMOS", "PMOS", "V", "I", "SUBCKT", "SPICE", "SIN", "PULSE", "DC", "1=A 2=K", "1=C 2=B 3=E", "1,2,3", "dc=5", "ampl=1 f=1k", "pulse(0 5 0 1n 1n 5u 10u)", "r=1k",
    "lib/x.lib", "${KIPRJMOD}/m.lib", "Resistor_SMD:R_0603_1608Metric", "SOIC-8", "C25804", "x", "-1", "1e999", "pwl(0 0 1 5)", "model=foo",
];

fn random_ir(r: &mut Lcg) -> Ir {
    let mut ir = Ir { format: "kicad".into(), file: "fuzz.kicad_sch".into(), iu_per_mm: 10000.0, iu_per_grid: 12700, ..Default::default() };
    ir.sheets.push(SheetInst { path: "/".into(), file: "fuzz.kicad_sch".into(), name: "fuzz".into(), parent: None, bbox: None });
    let nsyms = 1 + r.below(4);
    let mut points: Vec<(i64, i64)> = Vec::new();
    for k in 0..nsyms {
        let lib = r.pick(LIBS).to_string();
        let value = r.pick(VALUES).to_string();
        let reference = format!("{}{}", ["R", "C", "L", "D", "Q", "U", "J", "K", "SW", "TP", "FB", "F", "Y", "BT", "#PWR", "?"][r.below(16)], k + 1);
        let npins = r.below(18);
        let mut f: BTreeMap<String, String> = BTreeMap::new();
        for _ in 0..r.below(4) {
            f.insert(r.pick(FIELD_KEYS).to_string(), r.pick(FIELD_VALUES).to_string());
        }
        f.insert("Reference".into(), reference.clone());
        f.insert("Value".into(), value.clone());
        let unit_count = 1 + r.below(3) as i32;
        let unit = 1 + r.below(unit_count as usize) as i32;
        let mut pins = Vec::new();
        for i in 0..npins {
            let at = (k as i64 * 1_000_000 + (i as i64 / 2) * 25400, (i as i64 % 2) * 127000);
            points.push(at);
            pins.push(SymPin { number: format!("{}", i + 1), name: r.pick(PIN_NAMES).to_string(), etype: r.pick(ETYPES).to_string(), at, hidden: r.below(8) == 0, side: ['l', 'r', 't', 'b'][r.below(4)] });
        }
        let lib_pins = pins.iter().map(|p| LibPin { number: p.number.clone(), name: p.name.clone(), unit, etype: p.etype.clone() }).collect();
        let power = match r.below(10) {
            0 => Some(PowerKind::Global),
            1 => Some(PowerKind::Local),
            _ => None,
        };
        ir.syms.push(Sym {
            sheet: 0,
            reference,
            unit,
            unit_count,
            lib_id: lib,
            value,
            footprint: f.get("Footprint").cloned().unwrap_or_default(),
            description: f.get("Description").cloned().unwrap_or_default(),
            keywords: f.get("ki_keywords").cloned().unwrap_or_default(),
            fields: f,
            at: (k as i64 * 1_000_000, 0),
            rot: [0, 90, 180, 270][r.below(4)],
            mirror_x: r.below(4) == 0,
            mirror_y: r.below(4) == 0,
            pins,
            lib_pins,
            power,
            in_sim: r.below(10) != 0,
            dnp: r.below(10) == 0,
            src_id: format!("u{k}"),
        });
    }
    // wires between random pin points, labels on random points
    if points.len() > 1 {
        for _ in 0..r.below(6) {
            let (a, b) = (points[r.below(points.len())], points[r.below(points.len())]);
            if a != b {
                ir.wires.push(Wire { sheet: 0, a, b, net: None });
            }
        }
        for _ in 0..r.below(4) {
            let at = points[r.below(points.len())];
            let kind = [LabelKind::Local, LabelKind::Global, LabelKind::Hier][r.below(3)].clone();
            ir.labels.push(Label { sheet: 0, name: r.pick(&["VCC", "GND", "+5V", "3V3", "NET1", "D[0..3]", "SDA", "", "A{B}"]).to_string(), kind, at });
        }
    }
    ir
}

fn finite(v: &serde_json::Value) -> bool {
    match v {
        serde_json::Value::Number(n) => n.as_f64().is_none_or(|x| x.is_finite()),
        serde_json::Value::Array(a) => a.iter().all(finite),
        serde_json::Value::Object(o) => o.values().all(finite),
        _ => true,
    }
}

#[test]
fn random_symbols_import_without_panics() {
    let n: usize = std::env::var("BS_FUZZ_N").ok().and_then(|s| s.parse().ok()).unwrap_or(1500);
    let hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(|_| {}));
    let mut r = Lcg(99);
    let mut bad: Vec<String> = Vec::new();
    for case in 0..n {
        let seed = r.0;
        let ir = random_ir(&mut r);
        let res = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let out = bs_import::import_ir(&ir, &bs_import::Options::default());
            if !finite(&out.doc) {
                return Err("non-finite number in the emitted document".to_string());
            }
            let _ = bs_engine::load(&out.doc.to_string());
            Ok(())
        }));
        match res {
            Err(e) => bad.push(format!("case {case} (seed {seed}): panic {}", e.downcast_ref::<String>().cloned().or_else(|| e.downcast_ref::<&str>().map(|s| s.to_string())).unwrap_or_default())),
            Ok(Err(m)) => bad.push(format!("case {case} (seed {seed}): {m}")),
            Ok(Ok(())) => {}
        }
    }
    std::panic::set_hook(hook);
    assert!(bad.is_empty(), "{} failures, first {:?}", bad.len(), &bad[..bad.len().min(5)]);
}
