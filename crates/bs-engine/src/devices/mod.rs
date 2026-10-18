//! Device factory.

use crate::circuit::Part;
use crate::device::Device;
use crate::diag::{codes, Diag};

pub mod blocks;
pub mod ext;
pub mod fsm;
pub mod msig;
pub mod ics;
pub mod logic;
pub mod mixed;
pub mod passive;
pub mod semi;
pub mod sources;
pub mod subckt;

/// True for parts whose stamps never depend on the solution.
pub fn is_linear(kind: &str) -> bool {
    matches!(
        kind,
        "res" | "cap" | "ind" | "pot" | "xfmr" | "switch" | "vdc" | "vsin" | "vpulse" | "vpwl" | "idc" | "isin" | "vcvs" | "vccs" | "gnd" | "battery"
    )
}

/// Parts that never cause Newton trouble: connectors, switches, ties, open
/// placeholders (only follow their nets in diagnostics).
pub fn is_passthrough(kind: &str) -> bool {
    matches!(kind, "conn" | "sw" | "switch" | "net_tie" | "jumper" | "testpoint" | "tp" | "mount" | "subckt" | "fuse" | "relay" | "relay_latch")
}

/// Build the model for a part.
pub fn build(p: &Part) -> Result<Box<dyn Device>, Diag> {
    if let Some(d) = ext::build(p) {
        return d;
    }
    Ok(match p.kind.as_str() {
        "gnd" => Box::new(passive::Gnd),
        "res" => Box::new(passive::Res::new(p)),
        "pot" => Box::new(passive::Pot::new(p)),
        "cap" => Box::new(passive::Cap::new(p)),
        "ind" => Box::new(passive::Ind::new(p)),
        "xfmr" => Box::new(passive::Xfmr::new(p)),
        "switch" => Box::new(passive::Switch::new(p)),
        "vswitch" => Box::new(passive::VSwitch::new(p)),
        "fuse" => Box::new(passive::Fuse::new(p)),
        "vdc" | "vsin" | "vpulse" | "vpwl" | "battery" => Box::new(sources::VSource::new(p)),
        "idc" | "isin" => Box::new(sources::ISource::new(p)),
        "vcvs" => Box::new(sources::Vcvs::new(p)),
        "vccs" => Box::new(sources::VccsDev::new(p)),
        "diode" => Box::new(semi::Diode::new(p, false)),
        "led" => Box::new(semi::Diode::new(p, true)),
        "npn" | "pnp" => Box::new(semi::Bjt::new(p)),
        "nmos" | "pmos" => Box::new(semi::Mos::new(p)),
        "njf" | "pjf" => Box::new(semi::Jfet::new(p)),
        "igbt" => Box::new(semi::Igbt::new(p)),
        "opamp" => Box::new(ics::Opamp::new(p)),
        "comparator" => Box::new(ics::Comparator::new(p)),
        "vref" => Box::new(ics::Vref::new(p)),
        "reg" => Box::new(ics::Reg::new(p)),
        "timer555" => Box::new(ics::Timer555::new(p)),
        "not" | "and" | "or" | "nand" | "nor" | "xor" | "dff" | "counter4" => Box::new(logic::Logic::new(p)),
        "pwmgen" => Box::new(mixed::PwmGen::new(p)),
        "adc" => Box::new(blocks::Adc::new(p)?),
        "dac" => Box::new(blocks::Dac::new(p)?),
        "sh" => Box::new(blocks::Sh::new(p)),
        "vco" => Box::new(blocks::Vco::new(p)),
        "pfd" => Box::new(blocks::Pfd::new(p)),
        "divider" => Box::new(blocks::Divider::new(p)),
        "pid" => Box::new(blocks::Pid::new(p)),
        "filter" => Box::new(blocks::Filter::new(p)?),
        "lut" => Box::new(blocks::Lut::new(p)?),
        "deadtime" => Box::new(blocks::Deadtime::new(p)),
        "softstart" => Box::new(blocks::SoftStart::new(p)),
        "uvlo" => Box::new(blocks::Uvlo::new(p)),
        "ocp" => Box::new(blocks::Ocp::new(p)),
        "fsm" => Box::new(fsm::Fsm::new(p)?),
        "subckt" => match subckt::equiv_part(p) {
            Some(Ok((inner, map))) => Box::new(subckt::Equiv::new(build(&inner)?, map)),
            Some(Err(d)) => return Err(d),
            None => Box::new(subckt::OpenPins::new(p)),
        },
        #[cfg(feature = "script")]
        "ctrl" => Box::new(mixed::Ctrl::new(p)?),
        #[cfg(not(feature = "script"))]
        "ctrl" => {
            return Err(Diag::error(
                codes::E_MODEL,
                format!("{} (ctrl) needs script support, which this engine build does not include.", p.id),
                "Use a build of the engine with the `script` feature.",
            )
            .with_parts([p.id.clone()]))
        }
        _ => {
            return Err(Diag::error(
                codes::E_MODEL,
                format!("{} has type {}, which the engine does not simulate yet.", p.id, p.kind),
                format!("Replace {} with a supported part type.", p.id),
            )
            .with_parts([p.id.clone()])
            .with_at(p.pins.first().copied()))
        }
    })
}
