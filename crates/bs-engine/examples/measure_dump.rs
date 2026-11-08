use bs_engine::measure::{eval_all, Data, MeasureDef};
use bs_engine::types::{Series, Waves};
use std::io::Read;
fn main() {
    let mut s = String::new();
    std::io::stdin().read_to_string(&mut s).unwrap();
    let v: serde_json::Value = serde_json::from_str(&s).unwrap();
    if v.get("ac").is_some() {
        use bs_engine::types::{AcResult, AcSeries};
        let f: Vec<f64> = serde_json::from_value(v["f"].clone()).unwrap();
        let mag: Vec<f64> = serde_json::from_value(v["mag"].clone()).unwrap();
        let ph: Vec<f64> = serde_json::from_value(v["ph"].clone()).unwrap();
        let defs: Vec<MeasureDef> = serde_json::from_value(v["defs"].clone()).unwrap();
        let a = AcResult { f, series: vec![AcSeries { name: "A".into(), mag_db: mag, phase_deg: ph }], diags: vec![] };
        println!("{}", serde_json::to_string(&eval_all(&defs, &Data::Ac(&a))).unwrap());
        return;
    }
    let t: Vec<f64> = serde_json::from_value(v["t"].clone()).unwrap();
    let sn: Vec<String> = serde_json::from_value(v["names"].clone()).unwrap();
    let vals: Vec<Vec<f64>> = serde_json::from_value(v["values"].clone()).unwrap();
    let defs: Vec<MeasureDef> = serde_json::from_value(v["defs"].clone()).unwrap();
    let w = Waves { t, series: sn.iter().zip(vals).map(|(n, y)| Series { name: n.clone(), unit: "V".into(), values: y }).collect(), x_name: "time".into(), diags: vec![] };
    let r = eval_all(&defs, &Data::Waves(&w));
    println!("{}", serde_json::to_string(&r).unwrap());
}
