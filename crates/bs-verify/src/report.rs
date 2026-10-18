//! Circuit report (`bspice report`).

#[derive(Clone, Debug, Default)]
pub struct ReportOptions {
    pub fft_probe: Option<String>,
    pub schematic_png: Option<Vec<u8>>,
}

pub fn build(_json: &str, _file: &str, _o: &ReportOptions) -> Result<String, String> {
    Err("report not implemented yet".into())
}
