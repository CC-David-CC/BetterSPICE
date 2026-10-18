//! bs-import: open KiCad and EasyEDA Pro schematics as BetterSPICE `.bsc` circuits.
//!
//! Pipeline: reader (KiCad S-expressions / EasyEDA JSON lines / EasyEDA V3 log) -> neutral [`ir::Ir`]
//! -> geometric netlist ([`netlist`]) -> device matching ([`matcher`]) -> `.bsc` with the source geometry
//! and an import report ([`emit`]). See docs/IMPORT.md.

pub mod diag;
pub mod ir;
pub mod kicad;
pub mod matcher;
pub mod netlist;
pub mod pinouts;
pub mod oracle;
pub mod sexpr;
pub mod symbols;
pub mod values;

use std::collections::HashMap;
use std::path::{Path, PathBuf};

pub use diag::Diag;

/// Source of sibling files (sub-sheets) for multi-file projects.
pub trait Files {
    /// Read a file by the name the root schematic uses for it (relative path, forward or back slashes).
    fn read(&self, name: &str) -> Option<Vec<u8>>;
}

/// Files from a directory on disk.
pub struct DirFiles {
    pub root: PathBuf,
}
impl Files for DirFiles {
    fn read(&self, name: &str) -> Option<Vec<u8>> {
        let rel = name.replace('\\', "/");
        let p = self.root.join(&rel);
        std::fs::read(p).ok().or_else(|| {
            let base = Path::new(&rel).file_name()?;
            std::fs::read(self.root.join(base)).ok()
        })
    }
}

/// Files held in memory (WASM, zip archives, tests). Lookup by full relative path, then by base name.
#[derive(Default)]
pub struct MemFiles {
    pub files: HashMap<String, Vec<u8>>,
}
impl MemFiles {
    pub fn insert(&mut self, name: &str, bytes: Vec<u8>) {
        self.files.insert(name.replace('\\', "/"), bytes);
    }
}
impl Files for MemFiles {
    fn read(&self, name: &str) -> Option<Vec<u8>> {
        let n = name.replace('\\', "/");
        if let Some(b) = self.files.get(&n) {
            return Some(b.clone());
        }
        let base = n.rsplit('/').next().unwrap_or(&n).to_ascii_lowercase();
        self.files.iter().find(|(k, _)| k.rsplit('/').next().unwrap_or(k).to_ascii_lowercase() == base).map(|(_, v)| v.clone())
    }
}
