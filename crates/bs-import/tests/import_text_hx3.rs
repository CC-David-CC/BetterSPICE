//! Bug hunt HX3-2: what the importer says it reads matches what it reads.
//! - Multisim 10 and older (`.ms10`) are not read (docs/IMPORT.md, multisim.rs): no message may list `.ms10` as read.
//! - The file dialog's list (IMPORT_EXTS) offers no type the importer refuses on its own: a bare EasyEDA Pro V3 page
//!   stream (`.epru`, a member of an `.epro2` archive) was offered and then refused as "not a schematic this importer reads".
//! Run: cargo test -p bs-import --test import_text_hx3
use bs_import::{import, MemFiles, Options, IMPORT_EXTS};

fn err_of(name: &str, bytes: &[u8]) -> String {
    match import(name, bytes, &MemFiles::default(), &Options::default()) {
        Ok(_) => panic!("{name} imported"),
        Err(d) => d.iter().map(|x| format!("{} {}", x.message, x.fix)).collect::<Vec<_>>().join(" | "),
    }
}

#[test]
fn no_message_lists_multisim_10_as_read() {
    let unknown = err_of("x.foo", b"hello, not a schematic");
    assert!(unknown.contains("not a schematic this importer reads") && !unknown.contains(".ms10"), "{unknown}");
    let live = err_of("x.msjs", b"{}");
    assert!(live.contains(".ms11 to .ms14") && !live.contains(".ms10"), "{live}");
}

#[test]
fn the_file_dialog_offers_no_bare_epru_page() {
    assert!(!IMPORT_EXTS.contains(&"epru"), "{IMPORT_EXTS:?}");
    // a page stream on its own has no device library (that is in the .epro2's project2.json): refused
    let page = b"{\"type\":\"DOCHEAD\"}||{\"docType\":\"SCH_PAGE\",\"uuid\":\"p1\"}\n{\"type\":\"COMPONENT\",\"id\":\"c1\",\"ticket\":1}||{\"partId\":\"R.1\",\"x\":10,\"y\":20}\n";
    assert!(err_of("page.epru", page).contains("not a schematic this importer reads"));
}
