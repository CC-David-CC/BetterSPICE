//! Neutral intermediate schematic shared by the KiCad and EasyEDA readers.
//!
//! Coordinates are integers in source units (`Ir::iu_per_mm` per millimetre), screen orientation
//! (y down), per sheet instance. Nothing here knows about BetterSPICE device types.

use std::collections::BTreeMap;

pub type Pt = (i64, i64);

#[derive(Clone, Debug, Default)]
pub struct Ir {
    /// "kicad", "easyeda-v2", "easyeda-v3"
    pub format: String,
    /// Root file name (for messages).
    pub file: String,
    pub title: String,
    /// Source integer units per millimetre (KiCad: 10000, i.e. 0.1 um).
    pub iu_per_mm: f64,
    /// Source units per BetterSPICE grid unit (KiCad: 1.27 mm = 12700).
    pub iu_per_grid: i64,
    pub sheets: Vec<SheetInst>,
    pub syms: Vec<Sym>,
    pub wires: Vec<Wire>,
    pub junctions: Vec<(usize, Pt)>,
    pub labels: Vec<Label>,
    pub no_connects: Vec<(usize, Pt)>,
    /// Bus segments (sheet, a, b): connect bus labels, bus sheet pins and bus hierarchical labels.
    pub buses: Vec<(usize, Pt, Pt)>,
    /// KiCad bus aliases: name -> members.
    pub bus_aliases: BTreeMap<String, Vec<String>>,
    /// Hierarchical sheet symbols drawn on a parent sheet (for geometry and connectivity of sheet pins).
    pub sheet_boxes: Vec<SheetBox>,
    /// Non-fatal problems found while reading.
    pub notes: Vec<crate::diag::Diag>,
    /// Non-electrical drawing per sheet: text, lines, rectangles, circles, arcs, page frames.
    pub graphics: Vec<(usize, Graphic)>,
    /// Project-level text variables / misc (e.g. EasyEDA project name).
    pub meta: BTreeMap<String, String>,
}

#[derive(Clone, Debug, Default)]
pub struct SheetInst {
    /// Human path: "/", "/Power/", "/Power/Filter/".
    pub path: String,
    /// Source file of the sheet.
    pub file: String,
    pub name: String,
    pub parent: Option<usize>,
    /// Bounding box in source units (filled by the reader or computed later).
    pub bbox: Option<(Pt, Pt)>,
}

#[derive(Clone, Debug, Default)]
pub struct SheetBox {
    /// Sheet where the box is drawn.
    pub sheet: usize,
    /// Sheet instance it opens.
    pub child: usize,
    pub at: Pt,
    pub size: Pt,
    pub name: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PowerKind {
    /// Global power net (KiCad power symbol, EasyEDA net flag).
    Global,
    /// KiCad 9 local power symbol: joins only within the sheet.
    Local,
}

/// One placed symbol unit.
#[derive(Clone, Debug, Default)]
pub struct Sym {
    pub sheet: usize,
    /// Reference designator for this sheet instance ("R5"); may end with '?' when unannotated.
    pub reference: String,
    /// Unit number (1-based; 1 for single-unit parts).
    pub unit: i32,
    /// Number of units the library symbol has.
    pub unit_count: i32,
    /// Library id ("Device:R", EasyEDA device title).
    pub lib_id: String,
    pub value: String,
    pub footprint: String,
    pub description: String,
    pub keywords: String,
    /// All fields/attributes (name -> value), including Sim.*, Spice_*, LCSC, MPN.
    pub fields: BTreeMap<String, String>,
    pub at: Pt,
    /// Rotation in degrees counter-clockwise on screen (0, 90, 180, 270).
    pub rot: i32,
    pub mirror_x: bool,
    pub mirror_y: bool,
    pub pins: Vec<SymPin>,
    /// Pins of every unit of the library symbol (number, name, unit, type), to group multi-unit parts.
    pub lib_pins: Vec<LibPin>,
    pub power: Option<PowerKind>,
    pub in_sim: bool,
    pub dnp: bool,
    /// Source object id (uuid / EasyEDA id) for messages.
    pub src_id: String,
}

#[derive(Clone, Debug, Default)]
pub struct SymPin {
    pub number: String,
    pub name: String,
    /// KiCad electrical type: passive, input, output, bidirectional, power_in, power_out, no_connect, ...
    pub etype: String,
    pub at: Pt,
    pub hidden: bool,
    /// Side of the body the pin sits on after the symbol transform: 'l', 'r', 't', 'b'.
    pub side: char,
}

#[derive(Clone, Debug, Default)]
pub struct LibPin {
    pub number: String,
    pub name: String,
    pub unit: i32,
    pub etype: String,
}

#[derive(Clone, Debug)]
pub struct Wire {
    pub sheet: usize,
    pub a: Pt,
    pub b: Pt,
    /// Explicit net name carried by the wire (EasyEDA V3 NET attribute).
    pub net: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum LabelKind {
    /// Joins nets with the same name on the same sheet instance.
    Local,
    /// Joins nets with the same name everywhere.
    Global,
    /// Hierarchical label inside a sub-sheet: joins the matching sheet pin on the parent.
    Hier,
    /// Pin of a sheet box on the parent sheet; `child` is the sheet instance it connects into.
    SheetPin { child: usize },
}

#[derive(Clone, Debug)]
pub struct Label {
    pub sheet: usize,
    pub name: String,
    pub kind: LabelKind,
    pub at: Pt,
}

/// A drawing item in IR units (y down).
#[derive(Clone, Debug, Default)]
pub struct Graphic {
    /// "text" | "line" | "polyline" | "rect" | "circle" | "arc"
    pub kind: String,
    /// text / circle centre / rect corner / polyline points / arc start, mid, end
    pub pts: Vec<(f64, f64)>,
    pub text: String,
    /// text height or circle radius (IR units)
    pub size: f64,
}

/// Normalise a net/label name: KiCad overbar markup `~{X}` -> `X`, trim.
pub fn clean_name(s: &str) -> String {
    let mut out = String::new();
    let mut it = s.chars().peekable();
    while let Some(c) = it.next() {
        if (c == '~' || c == '^' || c == '_') && it.peek() == Some(&'{') {
            it.next();
            let mut depth = 1;
            for d in it.by_ref() {
                if d == '{' {
                    depth += 1;
                } else if d == '}' {
                    depth -= 1;
                    if depth == 0 {
                        break;
                    }
                }
                out.push(d);
            }
            continue;
        }
        out.push(c);
    }
    out.trim().to_string()
}
