//! The pile sorter, and the three schematic-importer refusals that name the model import. These tests cover
//! what the sorter's own unit tests do not: a real deflate archive bomb, hostile names inside an archive, binary and
//! empty files, UTF-16BE and UTF-8 BOM, a folder depth 2, the catalogue fixtures, and the exact text of the `.asy`,
//! model-file and model-zip hints.
//!
//! Run: cargo test -p bs-import --test pile
use bs_import::pile::{sort, Class, Enc};
use bs_import::{MemFiles, Options};

const LIB: &[u8] = include_bytes!("fixtures/model-import/bc337_like.lib");
const ASY: &[u8] = include_bytes!("fixtures/model-import/bc337_like.asy");
const BOMB: &[u8] = include_bytes!("fixtures/model-import/bomb.zip");

fn opts() -> Options {
    Options { add_supplies: false, flat: true, schematic: None }
}

fn fixture(name: &str) -> Vec<u8> {
    let p = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures").join(name);
    std::fs::read(&p).unwrap_or_else(|e| panic!("{}: {e}", p.display()))
}

fn entry(name: &str, bytes: &[u8]) -> (String, Vec<u8>) {
    (name.to_string(), bytes.to_vec())
}

fn crc32(b: &[u8]) -> u32 {
    let mut c = 0xFFFF_FFFFu32;
    for &x in b {
        c ^= x as u32;
        for _ in 0..8 {
            c = if c & 1 != 0 { (c >> 1) ^ 0xEDB8_8320 } else { c >> 1 };
        }
    }
    !c
}

/// A stored (uncompressed) zip archive of `entries`.
fn make_zip(entries: &[(&str, &[u8])]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut cd = Vec::new();
    for (n, b) in entries {
        let off = out.len() as u32;
        let crc = crc32(b);
        let mut h = vec![0x50, 0x4b, 3, 4, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0];
        h.extend(crc.to_le_bytes());
        h.extend((b.len() as u32).to_le_bytes());
        h.extend((b.len() as u32).to_le_bytes());
        h.extend((n.len() as u16).to_le_bytes());
        h.extend([0, 0]);
        out.extend(h);
        out.extend(n.as_bytes());
        out.extend_from_slice(b);
        let mut c = vec![0x50, 0x4b, 1, 2, 20, 0, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0];
        c.extend(crc.to_le_bytes());
        c.extend((b.len() as u32).to_le_bytes());
        c.extend((b.len() as u32).to_le_bytes());
        c.extend((n.len() as u16).to_le_bytes());
        c.extend([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        c.extend(off.to_le_bytes());
        c.extend(n.as_bytes());
        cd.extend(c);
    }
    let cd_off = out.len() as u32;
    out.extend(&cd);
    out.extend([0x50, 0x4b, 5, 6, 0, 0, 0, 0]);
    out.extend((entries.len() as u16).to_le_bytes());
    out.extend((entries.len() as u16).to_le_bytes());
    out.extend((cd.len() as u32).to_le_bytes());
    out.extend(cd_off.to_le_bytes());
    out.extend([0, 0]);
    out
}

#[test]
fn a_lib_renamed_cir_is_a_model() {
    // content first: the .cir extension does not turn a model into a netlist
    let p = sort(vec![entry("renamed.cir", LIB)]);
    assert_eq!(p.models.len(), 1);
    assert_eq!(p.models[0].class, Class::Model);
    assert!(p.models[0].defs.iter().any(|(k, n)| k == "subckt" && n == "QDEMO"));
}

#[test]
fn a_model_card_with_elements_is_still_a_model_file() {
    let p = sort(vec![entry("amp.cir", b"V1 in 0 1\nR1 in out 1k\n.model QN NPN(Bf=100)\n")]);
    assert_eq!(p.models.len(), 1);
    assert_eq!(p.models[0].defs, vec![("model".to_string(), "QN".to_string())]);
}

#[test]
fn the_catalogue_fixtures_are_sorted() {
    let p = sort(vec![
        entry("mymodels.lib", &fixture("ltspice-proj/mymodels.lib")),
        entry("LT5400.asy", &fixture("ltspice-sym/LT5400.asy")),
        entry("top.asc", &fixture("ltspice-proj/top.asc")),
    ]);
    assert_eq!(p.models.len(), 1);
    assert_eq!(p.models[0].defs, vec![("model".to_string(), "MYD".to_string()), ("subckt".to_string(), "MYBUF".to_string())]);
    assert_eq!(p.symbols.len(), 1);
    assert_eq!(p.symbols[0].name, "LT5400.asy");
    assert_eq!(p.schematic.as_ref().map(|f| f.name.as_str()), Some("top.asc"));
}

#[test]
fn utf16be_and_utf8_bom_are_read() {
    let text = std::str::from_utf8(LIB).unwrap();
    let mut be = vec![0xFE, 0xFF];
    be.extend(text.encode_utf16().flat_map(|u| u.to_be_bytes()));
    let mut bom = vec![0xEF, 0xBB, 0xBF];
    bom.extend_from_slice(LIB);
    let p = sort(vec![entry("be.lib", &be), entry("bom.lib", &bom)]);
    assert_eq!(p.models.len(), 2, "{:?}", p.diags.iter().map(|d| d.message.clone()).collect::<Vec<_>>());
    assert_eq!(p.models.iter().find(|f| f.name == "be.lib").unwrap().encoding, Enc::Utf16Be);
    assert_eq!(p.models.iter().find(|f| f.name == "bom.lib").unwrap().encoding, Enc::Utf8Bom);
}

#[test]
fn a_protect_marker_encrypts_a_model_file() {
    let p = sort(vec![entry("protected.mod", b".PROTECT\n0123456789ABCDEF\n.UNPROTECT\n")]);
    assert_eq!(p.models.len(), 1);
    assert!(p.models[0].encrypted);
    assert_eq!(p.models[0].class, Class::Model);
}

#[test]
fn a_hostile_zip_is_skipped_entry_by_entry() {
    let z = make_zip(&[("../evil.lib", LIB), ("C:/evil.lib", LIB), ("sub/../../evil.lib", LIB), ("safe.lib", LIB)]);
    let p = sort(vec![("hostile.zip".into(), z)]);
    assert_eq!(p.models.len(), 1);
    assert_eq!(p.models[0].name, "safe.lib");
    let skipped: Vec<_> = p.diags.iter().filter(|d| d.message.contains("left out of the pile")).collect();
    assert_eq!(skipped.len(), 3, "{:?}", p.diags.iter().map(|d| d.message.clone()).collect::<Vec<_>>());
    assert!(skipped.iter().all(|d| d.code == "W_IMPORT_MODEL"), "{:?}", skipped.iter().map(|d| d.code.clone()).collect::<Vec<_>>());
}

#[test]
fn binary_and_empty_files_are_other() {
    let p = sort(vec![entry("firmware.bin", b"\x7fELF\x02\x01\x01\x00\x00\x00\x00\x00"), entry("empty.lib", b"")]);
    assert!(p.models.is_empty());
    assert_eq!(p.other.len(), 2);
    assert_eq!(p.other[0].class, Class::Other);
    assert_eq!(p.other[0].encoding, Enc::Binary);
    assert!(p.other[0].note.as_deref().unwrap_or("").contains("binary"));
    assert_eq!(p.other[1].class, Class::Other);
    assert_eq!(p.other[1].note.as_deref(), Some("empty"));
}

#[test]
fn a_zip_bomb_is_refused_by_the_pile_cap() {
    // 65 MiB of spaces in 66 kB, its directory saying 1 kB: the per-file cap refuses it after unpacking
    let p = sort(vec![("bomb.zip".into(), BOMB.to_vec())]);
    assert!(p.refused());
    assert!(p.models.is_empty());
    assert!(p.other.is_empty());
    let e = p.diags.iter().find(|d| d.is_error()).unwrap();
    assert_eq!(e.code, "E_IMPORT_FORMAT");
    assert!(e.message.contains("64 MB"), "{}", e.message);
}

#[test]
fn a_folder_depth_two_keeps_relative_names() {
    let p = sort(vec![entry("vendor/bc337_like.lib", LIB), entry("vendor/sym/bc337_like.asy", ASY)]);
    assert_eq!(p.models.len(), 1);
    assert_eq!(p.models[0].name, "vendor/bc337_like.lib");
    assert_eq!(p.symbols.len(), 1);
    assert_eq!(p.symbols[0].name, "vendor/sym/bc337_like.asy");
    assert!(p.models[0].class == Class::Model && p.symbols[0].class == Class::Symbol);
}

#[test]
fn an_asy_alone_is_a_symbol_not_a_schematic() {
    let err = bs_import::import("bc337_like.asy", ASY, &MemFiles::default(), &opts()).err().expect("an .asy is not a schematic");
    assert_eq!(err.len(), 1);
    assert_eq!(err[0].code, "E_IMPORT_FORMAT");
    assert_eq!(
        err[0].message,
        "bc337_like.asy is an LTspice symbol, not a schematic. It has no circuit to import. Import it with the model file: bspice models import <model.lib> <symbol.asy>, or import the maker's zip."
    );
    assert_eq!(err[0].fix, "Run `bspice models import <model.lib> <symbol.asy>` to build the part, or import the maker's zip.");
}

#[test]
fn a_model_file_is_refused_with_the_model_import_hint() {
    let err = bs_import::import("bc337_like.lib", LIB, &MemFiles::default(), &opts()).err().expect("a model file is not a schematic");
    assert_eq!(err[0].code, "E_IMPORT_FORMAT");
    assert_eq!(err[0].message, "bc337_like.lib is a SPICE model file, not a schematic. Import it with bspice models import <file>.");
    assert_eq!(err[0].fix, "Run `bspice models import bc337_like.lib` to build the part, or import a schematic with `bspice import`.");
}

#[test]
fn a_model_zip_is_hinted_by_the_schematic_importer() {
    let z = make_zip(&[("bc337-40_spice.lib", LIB), ("bc337-40.asy", ASY)]);
    let err = bs_import::import("bc337-40.zip", &z, &MemFiles::default(), &opts()).err().expect("a model zip is not a schematic");
    assert_eq!(err[0].code, "E_IMPORT_FORMAT");
    assert_eq!(err[0].message, "bc337-40.zip holds a SPICE model and its symbol, not a schematic. Import it with bspice models import bc337-40.zip.");
    assert_eq!(err[0].fix, "Run `bspice models import bc337-40.zip` to build the part, or import a schematic project with `bspice import`.");
}

#[test]
fn an_encrypted_model_file_is_hinted_by_the_schematic_importer() {
    // the encrypted text has no card to scan: the pile classes the file as a model from its extension, and the hint
    // must still name the model door (the key, not the readable definition, decides)
    let secret = b"* LTspice Encrypted File\n0A0B0C0D\n";
    let err = bs_import::import("secret.lib", secret, &MemFiles::default(), &opts()).err().expect("a model file is not a schematic");
    assert_eq!(err[0].code, "E_IMPORT_FORMAT");
    assert_eq!(err[0].message, "secret.lib is a SPICE model file, not a schematic. Import it with bspice models import <file>.");
    assert_eq!(err[0].fix, "Run `bspice models import secret.lib` to build the part, or import a schematic with `bspice import`.");
}
