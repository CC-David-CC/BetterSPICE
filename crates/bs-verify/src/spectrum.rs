//! Spectrum maths for the report: windows with their gains, a real FFT, tones, and the distortion figures THD, THD+N,
//! SNR, SINAD and SFDR.
//!
//! The code moved to the engine, where the WASM build and the `.four` analysis can reach it: `bs_engine::fourier` is the
//! one FFT and the one THD path, and this module re-exports it so the report's call sites (`report_run.rs`,
//! `report_sec.rs`) and their tests keep their names and numbers. The module doc there has the conventions and the
//! `.four` window; the numbers are still the app's (`ui/src/panels/scope/spectrum.ts`), pinned by the moved test.

pub use bs_engine::fourier::*;
