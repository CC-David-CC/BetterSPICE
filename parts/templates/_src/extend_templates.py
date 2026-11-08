"""Extra datasheet fields and curves for the part templates (the Part Wizard's "more parameters" pass, 2026-11-08).

build_templates.py (top-level templates) and ext/_src/build_ext_templates.py (extended templates) call apply(T, which)
on their template tables before writing the JSON, so one run of each keeps these additions. Existing keys are never
replaced: a field or curve that is already there stays as it was written.

Fields the live model reads (editor/bspart.ts liveMapping) keep working as before; the added ones are datasheet data
stored in the .bspart (the Part Wizard marks them "stored only"). Curves can feed the model through the wizard's
"Fit to the model" (ui/src/panels/wizard/curves.ts FITTERS).
"""

COLS = {"mtx": ["min", "typ", "max"], "t": ["typ"], "x": ["max"], "m": ["min"],
        "tx": ["typ", "max"], "mt": ["min", "typ"], "mx": ["min", "max"]}
GROUPS = {"E": "Electrical", "N": "Noise and ripple", "S": "Stability", "T": "Thermal", "P": "Package"}


def f(key, label, symbol, unit, cols, rng, hint, conds=None, group="E", req=False):
    d = {"key": key, "label": label, "symbol": symbol, "unit": unit, "columns": COLS[cols],
         "required": req, "group": GROUPS[group], "range": rng}
    if conds:
        d["conditions"] = conds
    d["datasheet_hint"] = hint
    return d


def c(key, label, x, xu, yu, hint, group="E"):
    return {"key": key, "label": label, "x": x, "x_unit": xu, "y_unit": yu, "group": GROUPS[group], "datasheet_hint": hint}


ELEC = "Electrical Characteristics table"
TYP = "Typical Characteristics graph"

# ------------------------------------------------------------------ MOSFET (n and p)
def mosfet():
    fields = [
        f("id_100c", "Continuous drain current at 100 °C", "I_D(100)", "A", "x", [0.001, 5000], "Absolute Maximum Ratings, row \"Continuous Drain Current\" at T_C = 100 °C (the first row is usually 25 °C)."),
        f("id_pulse", "Pulsed drain current", "I_DM", "A", "x", [0.001, 20000], "Absolute Maximum Ratings, row \"Pulsed Drain Current\" (I_DM); the pulse width is in the footnote.", ["t"]),
        f("rds_on_low", "On-resistance at low gate drive", "R_DS(on)", "Ohm", "tx", [1e-5, 100], "Electrical Characteristics, the second R_DS(on) row (for example at V_GS = 4.5 V when the first is at 10 V). Put V_GS and I_D in the conditions.", ["vgs", "id", "tj"]),
        f("rds_on_hot", "On-resistance at high temperature", "R_DS(on)", "Ohm", "tx", [1e-5, 100], "Electrical Characteristics at T_J = 125 or 150 °C, or the normalised R_DS(on) vs temperature graph times the 25 °C value.", ["vgs", "id", "tj"]),
        f("idss", "Zero-gate-voltage drain current", "I_DSS", "A", "x", [0, 0.1], "Electrical Characteristics, row \"Zero Gate Voltage Drain Current\" (I_DSS), at V_DS = the rated voltage.", ["vds", "tj"]),
        f("igss", "Gate-body leakage current", "I_GSS", "A", "x", [0, 0.001], "Electrical Characteristics, row \"Gate-Body Leakage Current\" (I_GSS) at V_GS = ±the rated gate voltage.", ["vgs"]),
        f("rg", "Gate resistance", "R_G", "Ohm", "t", [0.001, 1000], "Electrical Characteristics, row \"Gate Resistance\" (R_G) at f = 1 MHz.", ["f"]),
        f("qgs", "Gate-source charge", "Q_gs", "C", "t", [0, 1e-5], "Electrical Characteristics, row \"Gate-Source Charge\" (Q_gs).", ["vds", "id", "vgs"]),
        f("qgd", "Gate-drain (Miller) charge", "Q_gd", "C", "t", [0, 1e-5], "Electrical Characteristics, row \"Gate-Drain Charge\" (Q_gd).", ["vds", "id", "vgs"]),
        f("td_on", "Turn-on delay time", "t_d(on)", "s", "t", [1e-10, 1e-3], "Switching Characteristics, row \"Turn-On Delay Time\"; the test circuit and R_G are in the conditions.", ["vds", "id", "vgs"]),
        f("tr", "Rise time", "t_r", "s", "t", [1e-10, 1e-3], "Switching Characteristics, row \"Rise Time\".", ["vds", "id", "vgs"]),
        f("td_off", "Turn-off delay time", "t_d(off)", "s", "t", [1e-10, 1e-3], "Switching Characteristics, row \"Turn-Off Delay Time\".", ["vds", "id", "vgs"]),
        f("tf", "Fall time", "t_f", "s", "t", [1e-10, 1e-3], "Switching Characteristics, row \"Fall Time\".", ["vds", "id", "vgs"]),
        f("is_body", "Body diode continuous current", "I_S", "A", "x", [0.001, 5000], "Absolute Maximum Ratings or Source-Drain Diode Characteristics, row \"Continuous Source Current (Body Diode)\"."),
        f("qrr", "Body diode reverse recovery charge", "Q_rr", "C", "t", [0, 1e-3], "Source-Drain Diode table, row \"Reverse Recovery Charge\" (Q_rr), with I_F and di/dt in the footnote.", ["if"]),
        f("eas", "Single-pulse avalanche energy", "E_AS", "J", "x", [1e-6, 100000], "Absolute Maximum Ratings, row \"Single Pulse Avalanche Energy\" (E_AS); the starting T_J, L and I_AS are in the footnote."),
    ]
    curves = [
        c("id_vs_vds", "Output characteristic", "v", "V", "A", "Typical Characteristics, \"Output Characteristics\" (I_D vs V_DS). One line of the family (one V_GS) per curve: put V_GS in the conditions."),
        c("ciss_vs_vds", "Input capacitance vs drain voltage", "v", "V", "F", "Typical Characteristics, \"Capacitance vs Drain-Source Voltage\", the C_iss line (V_GS = 0, f = 1 MHz)."),
        c("coss_vs_vds", "Output capacitance vs drain voltage", "v", "V", "F", "Same graph, the C_oss line. It follows the body diode junction and feeds the model's body diode."),
        c("crss_vs_vds", "Reverse transfer capacitance vs drain voltage", "v", "V", "F", "Same graph, the C_rss line (the Miller capacitance)."),
        c("rds_vs_tj", "On-resistance vs junction temperature", "tj", "C", "Ohm", "Typical Characteristics, \"On-Resistance vs Junction Temperature\". Graphs are often normalised to 1 at 25 °C: multiply by the 25 °C value from the table."),
        c("vth_vs_tj", "Gate threshold vs junction temperature", "tj", "C", "V", "Typical Characteristics, \"Gate Threshold Voltage vs Temperature\"."),
        c("vgs_vs_qg", "Gate voltage vs gate charge", "q", "C", "V", "Typical Characteristics, \"Gate Charge Characteristics\" (V_GS vs Q_g)."),
        c("isd_vs_vsd", "Body diode forward characteristic", "v", "V", "A", "Typical Characteristics, \"Source-Drain Diode Forward Voltage\" (I_S vs V_SD)."),
    ]
    return fields, curves


# ------------------------------------------------------------------ BJT
def bjt():
    fields = [
        f("vcbo", "Collector-base voltage", "V_CBO", "V", "x", [1, 2000], "Absolute Maximum Ratings, row \"Collector-Base Voltage\" (V_CBO)."),
        f("vebo", "Emitter-base voltage", "V_EBO", "V", "x", [0.5, 100], "Absolute Maximum Ratings, row \"Emitter-Base Voltage\" (V_EBO)."),
        f("ic_peak", "Peak collector current", "I_CM", "A", "x", [0.001, 1000], "Absolute Maximum Ratings, row \"Peak Collector Current\" (I_CM), with the pulse width in the footnote.", ["t"]),
        f("icbo", "Collector cut-off current", "I_CBO", "A", "x", [0, 0.01], "Electrical Characteristics, row \"Collector Cut-Off Current\" (I_CBO).", ["vcb", "tj"]),
        f("iebo", "Emitter cut-off current", "I_EBO", "A", "x", [0, 0.01], "Electrical Characteristics, row \"Emitter Cut-Off Current\" (I_EBO).", ["veb"]),
        f("vbe_sat", "Base-emitter saturation voltage", "V_BE(sat)", "V", "tx", [0.1, 5], "Electrical Characteristics, row \"Base-Emitter Saturation Voltage\"; I_C and I_B (usually a ratio of 10) in the conditions.", ["ic", "ib"]),
        f("nf", "Noise figure", "NF", "dB", "t", [0, 40], "Electrical Characteristics, row \"Noise Figure\" with source resistance and f.", ["f", "ic"], "N"),
        f("t_on_ts", "Storage time", "t_s", "s", "x", [0, 1e-3], "Switching Characteristics, row \"Storage Time\"."),
    ]
    curves = [
        c("vbe_vs_ic", "Base-emitter voltage vs collector current", "i", "A", "V", "Typical Characteristics, \"V_BE(on) vs Collector Current\". It sets the saturation current and the emission coefficient of the model."),
        c("vce_sat_vs_ic", "Collector-emitter saturation vs current", "i", "A", "V", "Typical Characteristics, \"V_CE(sat) vs Collector Current\" at the stated I_C / I_B ratio."),
        c("ft_vs_ic", "Transition frequency vs collector current", "i", "A", "Hz", "Typical Characteristics, \"Current-Gain Bandwidth Product vs Collector Current\" (f_T)."),
        c("cob_vs_vcb", "Output capacitance vs collector-base voltage", "v", "V", "F", "Typical Characteristics, \"Capacitance vs Reverse Voltage\" (C_ob, C_ib)."),
    ]
    return fields, curves


# ------------------------------------------------------------------ the rest of the top-level templates
EXTRA = {
    "nmos": mosfet, "pmos": mosfet, "npn": bjt, "pnp": bjt,

    "opamp": lambda: ([
        f("vos_drift", "Offset voltage drift", "ΔV_OS/ΔT", "V/C", "tx", [0, 0.001], "Electrical Characteristics, row \"Input Offset Voltage Drift\" (µV/°C); type 2u for 2 µV/°C."),
        f("rin_diff", "Differential input resistance", "R_IN(dm)", "Ohm", "t", [1, 1e16], "Electrical Characteristics, row \"Input Resistance, Differential\"."),
        f("rin_cm", "Common-mode input resistance", "R_IN(cm)", "Ohm", "t", [1, 1e16], "Electrical Characteristics, row \"Input Resistance, Common-Mode\"."),
        f("cin", "Input capacitance", "C_IN", "F", "t", [1e-14, 1e-9], "Electrical Characteristics, row \"Input Capacitance\" (differential or common-mode, say which in the note)."),
        f("rr_in", "Rail-to-rail input (1 = yes)", "RRI", "", "t", [0, 1], "Front page feature list: \"Rail-to-rail input\" gives 1, otherwise 0. Check the common-mode range row for the real limits."),
        f("rr_out", "Rail-to-rail output (1 = yes)", "RRO", "", "t", [0, 1], "Front page feature list: \"Rail-to-rail output\" gives 1, otherwise 0. The swing row has the real headroom."),
        f("en_pp", "Noise 0.1 to 10 Hz, peak to peak", "e_n(pp)", "V", "t", [1e-9, 1e-3], "Electrical Characteristics, row \"Input Voltage Noise, 0.1 Hz to 10 Hz\" (µV p-p).", ["bw"], "N"),
        f("fc_en", "1/f noise corner frequency", "f_c", "Hz", "t", [0.001, 1e6], "Typical Characteristics, \"Input Voltage Noise Density vs Frequency\": the frequency where the density has fallen to 1.41 times its flat value.", None, "N"),
        f("thd_n", "Total harmonic distortion plus noise", "THD+N", "%", "t", [1e-6, 100], "Electrical Characteristics, row \"THD+N\" with f, gain and output level in the conditions.", ["f", "rl"], "N"),
        f("ts", "Settling time", "t_s", "s", "t", [1e-9, 1], "Electrical Characteristics, row \"Settling Time\" to 0.1 % or 0.01 % (say which in the note)."),
        f("t_startup", "Turn-on time", "t_on", "s", "t", [1e-9, 1], "Electrical Characteristics, row \"Turn-On Time\" or \"Start-Up Time\"."),
        f("cl_max", "Capacitive load for stability", "C_L(max)", "F", "t", [1e-12, 1e-3], "Typical Characteristics, \"Small-Signal Overshoot vs Capacitive Load\", or the applications note: the largest load with no oscillation.", None, "S"),
    ], [
        c("phase_vs_f", "Open-loop phase vs frequency", "f", "Hz", "deg", "Typical Characteristics, \"Open-Loop Gain and Phase vs Frequency\", the phase line."),
        c("zout_vs_f", "Output impedance vs frequency", "f", "Hz", "Ohm", "Typical Characteristics, \"Closed-Loop Output Impedance vs Frequency\" at the stated gain."),
        c("swing_vs_iload", "Output swing from the rail vs load current", "i", "A", "V", "Typical Characteristics, \"Output Voltage Swing vs Output Current\" (headroom from the rail)."),
        c("ib_vs_t", "Input bias current vs temperature", "tj", "C", "A", "Typical Characteristics, \"Input Bias Current vs Temperature\"."),
        c("vos_vs_t", "Offset voltage vs temperature", "tj", "C", "V", "Typical Characteristics, \"Input Offset Voltage vs Temperature\"."),
        c("iq_vs_vs", "Supply current vs supply voltage", "v", "V", "A", "Typical Characteristics, \"Quiescent Current vs Supply Voltage\"."),
    ]),

    "comparator": lambda: ([
        f("ios", "Input offset current", "I_OS", "A", "tx", [0, 0.001], "Electrical Characteristics, row \"Input Offset Current\"."),
        f("vicm_headroom", "Common-mode range beyond the rail", "V_ICM", "V", "t", [-5, 5], "Electrical Characteristics, row \"Input Common-Mode Voltage Range\": how far past each supply the inputs may go (negative = inside the rail)."),
        f("ileak_oc", "Output leakage (open-drain high)", "I_OH", "A", "x", [0, 0.001], "Electrical Characteristics, row \"Output Leakage Current\" (open-drain or open-collector outputs).", ["vs"]),
        f("cmrr", "Common-mode rejection ratio", "CMRR", "dB", "mt", [0, 200], "Electrical Characteristics, row \"Common-Mode Rejection Ratio\"."),
        f("psrr", "Power-supply rejection ratio", "PSRR", "dB", "mt", [0, 200], "Electrical Characteristics, row \"Power-Supply Rejection Ratio\"."),
        f("t_start", "Power-on delay", "t_on", "s", "t", [1e-9, 1], "Electrical Characteristics, row \"Power-On Time\" or \"Turn-On Delay\"."),
    ], [
        c("tpd_vs_overdrive", "Propagation delay vs input overdrive", "v", "V", "s", "Typical Characteristics, \"Propagation Delay vs Input Overdrive\" (one edge, say which in the note)."),
        c("vol_vs_isink", "Output low voltage vs sink current", "i", "A", "V", "Typical Characteristics, \"Output Low Voltage vs Sink Current\"."),
        c("iq_vs_vs", "Supply current vs supply voltage", "v", "V", "A", "Typical Characteristics, \"Supply Current vs Supply Voltage\"."),
    ]),

    "diode": lambda: ([
        f("vf_low", "Forward voltage at low current", "V_F", "V", "t", [0.05, 5], "Forward-voltage graph or table at a second, lower current (for example 1 mA). With V_F above it, it sets the emission coefficient.", ["if", "ta"]),
        f("ir_hot", "Reverse leakage at high temperature", "I_R", "A", "x", [0, 1], "Electrical Characteristics, row \"Reverse Current\" at T_A or T_J = 100 to 150 °C.", ["vr", "tj"]),
        f("qrr", "Reverse recovery charge", "Q_rr", "C", "t", [0, 1e-3], "Electrical Characteristics, row \"Reverse Recovery Charge\".", ["if"]),
        f("ifrm", "Repetitive peak forward current", "I_FRM", "A", "x", [0.001, 10000], "Absolute Maximum Ratings, row \"Repetitive Peak Forward Current\"."),
        f("vf_tc", "Forward voltage temperature coefficient", "ΔV_F/ΔT", "V/C", "t", [-0.02, 0.02], "Typical Characteristics, \"Forward Voltage vs Temperature\": about -2 mV/°C for silicon junctions (type -2m)."),
    ], [
        c("ir_vs_vr", "Reverse current vs reverse voltage", "v", "V", "A", "Typical Characteristics, \"Reverse Current vs Reverse Voltage\" at the stated temperature."),
        c("cj_vs_vr", "Junction capacitance vs reverse voltage", "v", "V", "F", "Typical Characteristics, \"Junction Capacitance vs Reverse Voltage\". It sets the model's zero-bias capacitance, potential and grading."),
        c("vf_vs_tj", "Forward voltage vs junction temperature", "tj", "C", "V", "Typical Characteristics, \"Forward Voltage vs Temperature\" at the stated current."),
        c("if_vs_ta", "Current derating vs temperature", "tj", "C", "A", "Typical Characteristics, \"Forward Current Derating Curve\"."),
    ]),

    "schottky": lambda: ([
        f("vf_low", "Forward voltage at low current", "V_F", "V", "t", [0.05, 5], "Forward-voltage graph or table at a second, lower current (for example 1 mA).", ["if", "ta"]),
        f("ir_hot", "Reverse leakage at high temperature", "I_R", "A", "x", [0, 1], "Electrical Characteristics, row \"Reverse Current\" at T_J = 100 to 125 °C; Schottky leakage grows by orders of magnitude with temperature.", ["vr", "tj"]),
        f("qc", "Total capacitive charge", "Q_c", "C", "t", [0, 1e-3], "Electrical Characteristics, row \"Total Capacitive Charge\" (Q_c), the Schottky counterpart of reverse recovery charge."),
        f("ifrm", "Repetitive peak forward current", "I_FRM", "A", "x", [0.001, 10000], "Absolute Maximum Ratings, row \"Repetitive Peak Forward Current\"."),
        f("vf_tc", "Forward voltage temperature coefficient", "ΔV_F/ΔT", "V/C", "t", [-0.02, 0.02], "Typical Characteristics, \"Forward Voltage vs Temperature\" (about -1 to -2 mV/°C)."),
    ], [
        c("cj_vs_vr", "Junction capacitance vs reverse voltage", "v", "V", "F", "Typical Characteristics, \"Junction Capacitance vs Reverse Voltage\"."),
        c("vf_vs_tj", "Forward voltage vs junction temperature", "tj", "C", "V", "Typical Characteristics, \"Forward Voltage vs Temperature\" at the stated current."),
        c("ir_vs_tj", "Reverse current vs junction temperature", "tj", "C", "A", "Typical Characteristics, \"Reverse Current vs Junction Temperature\" at the stated voltage."),
        c("if_vs_ta", "Current derating vs temperature", "tj", "C", "A", "Typical Characteristics, \"Forward Current Derating Curve\"."),
    ]),

    "zener": lambda: ([
        f("izt", "Test current", "I_ZT", "A", "t", [1e-6, 10], "Electrical Characteristics: the test current V_Z is quoted at (I_ZT). Put the same value in the V_Z condition."),
        f("izk", "Knee current", "I_ZK", "A", "t", [1e-6, 1], "Electrical Characteristics, row \"Knee Impedance\" (Z_ZK) names the knee current I_ZK."),
        f("izsm", "Non-repetitive surge current", "I_ZSM", "A", "x", [0.001, 1000], "Absolute Maximum Ratings or the surge table, row \"Non-Repetitive Peak Reverse Current\".", ["t"]),
        f("cj", "Junction capacitance", "C_J", "F", "t", [0, 1e-6], "Electrical Characteristics, row \"Total Capacitance\" (C_T) at the stated V_R and 1 MHz.", ["vr", "f"]),
    ], [
        c("iz_vs_vz", "Zener current vs voltage", "v", "V", "A", "Typical Characteristics, \"Zener Current vs Zener Voltage\" (the breakdown knee, current on the y axis). It sets the model's breakdown voltage and series resistance."),
        c("zz_vs_iz", "Dynamic impedance vs zener current", "i", "A", "Ohm", "Typical Characteristics, \"Dynamic Impedance vs Zener Current\"."),
        c("vz_vs_tj", "Zener voltage vs junction temperature", "tj", "C", "V", "Typical Characteristics, \"Zener Voltage vs Temperature\" at the test current."),
        c("cj_vs_vr", "Capacitance vs reverse voltage", "v", "V", "F", "Typical Characteristics, \"Total Capacitance vs Reverse Voltage\"."),
    ]),

    "tvs": lambda: ([
        f("it_test", "Breakdown test current", "I_T", "A", "t", [1e-6, 1], "Electrical Characteristics: the current V_BR is measured at (I_T), typically 1 or 10 mA."),
        f("tc_vbr", "Breakdown voltage temperature coefficient", "α_VBR", "%/C", "t", [0, 1], "Electrical Characteristics, row \"Temperature Coefficient of V_BR\" (about 0.1 %/°C)."),
        f("t_clamp", "Response time", "t_resp", "s", "t", [1e-12, 1e-3], "Features or Electrical Characteristics, row \"Response Time\" (a few ps to ns for the junction itself)."),
    ], [
        c("vc_vs_ipp", "Clamping voltage vs peak pulse current", "i", "A", "V", "Typical Characteristics, \"Clamping Voltage vs Peak Pulse Current\" (8/20 µs or 10/1000 µs, say which in the note)."),
        c("ppp_vs_tp", "Peak pulse power vs pulse width", "t", "s", "W", "Typical Characteristics, \"Peak Pulse Power vs Pulse Width\"."),
        c("cj_vs_vr", "Capacitance vs reverse voltage", "v", "V", "F", "Typical Characteristics, \"Capacitance vs Reverse Voltage\"."),
    ]),

    "led": lambda: ([
        f("lam_peak", "Peak wavelength", "λ_P", "m", "t", [1e-7, 2e-6], "Electrical / Optical Characteristics, row \"Peak Wavelength\" (λ_P). The row above it is usually the dominant wavelength."),
        f("half_width", "Spectral half-width", "Δλ", "m", "t", [1e-9, 5e-7], "Optical Characteristics, row \"Spectral Line Half-Width\" (Δλ)."),
        f("ir_leak", "Reverse current", "I_R", "A", "x", [0, 0.01], "Electrical Characteristics, row \"Reverse Current\" at the stated V_R.", ["vr"]),
        f("cj", "Junction capacitance", "C_J", "F", "t", [0, 1e-6], "Electrical Characteristics, row \"Capacitance\" at V_R = 0 and 1 MHz.", ["vr", "f"]),
        f("vf_tc", "Forward voltage temperature coefficient", "ΔV_F/ΔT", "V/C", "t", [-0.02, 0.02], "Typical Characteristics, \"Forward Voltage vs Temperature\" (about -2 to -4 mV/°C)."),
    ], [
        c("iv_vs_if", "Luminous intensity vs forward current", "i", "A", "cd", "Typical Characteristics, \"Luminous Intensity vs Forward Current\" (if relative, multiply by the typical value in the table)."),
        c("iv_vs_tj", "Relative intensity vs junction temperature", "tj", "C", "", "Typical Characteristics, \"Relative Luminous Intensity vs Temperature\" (1 at 25 °C)."),
        c("vf_vs_tj", "Forward voltage vs junction temperature", "tj", "C", "V", "Typical Characteristics, \"Forward Voltage vs Temperature\" at the stated current."),
        c("if_vs_ta", "Current derating vs ambient temperature", "tj", "C", "A", "Typical Characteristics, \"Forward Current Derating Curve\"."),
    ]),

    "igbt": lambda: ([
        f("vge_max", "Maximum gate-emitter voltage", "V_GES", "V", "x", [1, 100], "Absolute Maximum Ratings, row \"Gate-Emitter Voltage\" (V_GES)."),
        f("ic_100c", "Continuous collector current at 100 °C", "I_C(100)", "A", "x", [0.1, 5000], "Absolute Maximum Ratings, row \"Collector Current\" at T_C = 100 °C."),
        f("ic_pulse", "Pulsed collector current", "I_CM", "A", "x", [0.1, 10000], "Absolute Maximum Ratings, row \"Pulsed Collector Current\" (I_CM)."),
        f("ices", "Collector cut-off current", "I_CES", "A", "x", [0, 0.1], "Electrical Characteristics, row \"Zero Gate Voltage Collector Current\" (I_CES).", ["vce", "tj"]),
        f("td_on", "Turn-on delay time", "t_d(on)", "s", "t", [1e-9, 1e-3], "Switching Characteristics, row \"Turn-On Delay Time\"; test conditions in the footnote.", ["vce", "ic"]),
        f("tr", "Rise time", "t_r", "s", "t", [1e-9, 1e-3], "Switching Characteristics, row \"Rise Time\".", ["vce", "ic"]),
        f("td_off", "Turn-off delay time", "t_d(off)", "s", "t", [1e-9, 1e-3], "Switching Characteristics, row \"Turn-Off Delay Time\".", ["vce", "ic"]),
        f("tf", "Fall time", "t_f", "s", "t", [1e-9, 1e-3], "Switching Characteristics, row \"Fall Time\" (the current tail may follow, see the note).", ["vce", "ic"]),
        f("etot", "Total switching energy", "E_ts", "J", "t", [0, 10], "Switching Characteristics, row \"Total Switching Loss\" (E_ts = E_on + E_off).", ["vce", "ic", "tj"]),
        f("qge", "Gate-emitter charge", "Q_ge", "C", "t", [0, 1e-5], "Electrical Characteristics, row \"Gate-Emitter Charge\"."),
        f("qgc", "Gate-collector charge", "Q_gc", "C", "t", [0, 1e-5], "Electrical Characteristics, row \"Gate-Collector Charge\"."),
        f("coes", "Output capacitance", "C_oes", "F", "t", [0, 1e-6], "Electrical Characteristics, row \"Output Capacitance\" (C_oes) at V_CE = 25 V.", ["vce", "f"]),
        f("cres", "Reverse transfer capacitance", "C_res", "F", "t", [0, 1e-6], "Electrical Characteristics, row \"Reverse Transfer Capacitance\" (C_res).", ["vce", "f"]),
        f("vf_diode", "Anti-parallel diode forward voltage", "V_F", "V", "tx", [0.3, 10], "Diode Characteristics, row \"Diode Forward Voltage\"; I_F in the conditions.", ["if", "tj"]),
        f("trr_diode", "Anti-parallel diode reverse recovery time", "t_rr", "s", "t", [1e-9, 1e-3], "Diode Characteristics, row \"Diode Reverse Recovery Time\".", ["if"]),
        f("t_sc", "Short-circuit withstand time", "t_SC", "s", "m", [1e-7, 1e-3], "Absolute Maximum Ratings or Electrical Characteristics, row \"Short-Circuit Withstand Time\" at the stated V_GE and V_CC.", ["vge", "vce"]),
    ], [
        c("ic_vs_vce", "Output characteristic", "v", "V", "A", "Typical Characteristics, \"Output Characteristics\" (I_C vs V_CE); one V_GE per curve, put it in the conditions."),
        c("ic_vs_vge", "Transfer characteristic", "v", "V", "A", "Typical Characteristics, \"Transfer Characteristic\" (I_C vs V_GE). It sets the model's threshold and transconductance."),
        c("vce_sat_vs_ic", "Saturation voltage vs collector current", "i", "A", "V", "Typical Characteristics, \"V_CE(sat) vs Collector Current\" at the stated V_GE and T_J."),
        c("vce_sat_vs_tj", "Saturation voltage vs junction temperature", "tj", "C", "V", "Typical Characteristics, \"V_CE(sat) vs Junction Temperature\"."),
        c("cies_vs_vce", "Input capacitance vs collector-emitter voltage", "v", "V", "F", "Typical Characteristics, \"Capacitance vs Collector-Emitter Voltage\", the C_ies line."),
        c("etot_vs_ic", "Switching energy vs collector current", "i", "A", "J", "Typical Characteristics, \"Switching Energy vs Collector Current\"."),
    ]),

    "jfet": lambda: ([
        f("rds_on", "Drain-source on-resistance", "r_ds(on)", "Ohm", "t", [0.1, 1e6], "Electrical Characteristics, row \"Static Drain-Source On-Resistance\" at V_GS = 0 (small-signal parts).", ["vgs"]),
        f("nf", "Noise figure", "NF", "dB", "t", [0, 40], "Electrical Characteristics, row \"Noise Figure\" with R_G and f.", ["f"], "N"),
        f("cgs", "Gate-source capacitance", "C_gs", "F", "t", [0, 1e-9], "Electrical Characteristics, row \"Gate-Source Capacitance\"."),
        f("cgd", "Gate-drain capacitance", "C_gd", "F", "t", [0, 1e-9], "Electrical Characteristics, row \"Gate-Drain Capacitance\" (C_rss)."),
    ], [
        c("id_vs_vgs", "Transfer characteristic", "v", "V", "A", "Typical Characteristics, \"Transfer Characteristics\" (I_D vs V_GS). It sets the model's pinch-off and beta."),
        c("id_vs_vds", "Output characteristic", "v", "V", "A", "Typical Characteristics, \"Output Characteristics\"; one V_GS per curve, put it in the conditions."),
    ]),

    "ldo": lambda: ([
        f("iq_off", "Shutdown current", "I_SD", "A", "tx", [0, 0.01], "Electrical Characteristics, row \"Shutdown Current\" or \"Standby Current\" with EN low.", ["vin", "ta"]),
        f("ign", "Ground current at full load", "I_GND", "A", "tx", [0, 1], "Electrical Characteristics, row \"Ground Pin Current\" at the stated load.", ["iout"]),
        f("vout_acc", "Output voltage accuracy", "ΔV_OUT", "%", "tx", [0.01, 20], "Electrical Characteristics, row \"Output Voltage Accuracy\" or \"Tolerance\" over line, load and temperature.", ["ta"]),
        f("vout_tc", "Output voltage temperature coefficient", "TC", "ppm/C", "t", [0, 5000], "Electrical Characteristics, row \"Output Voltage Temperature Coefficient\"."),
        f("isc", "Short-circuit current", "I_SC", "A", "t", [0, 100], "Electrical Characteristics, row \"Short-Circuit Current\" (foldback parts list a lower value than the limit)."),
        f("ven_h", "Enable threshold, high", "V_EN(H)", "V", "m", [0, 20], "Electrical Characteristics, row \"EN Input High Voltage\"."),
        f("ven_l", "Enable threshold, low", "V_EN(L)", "V", "x", [0, 20], "Electrical Characteristics, row \"EN Input Low Voltage\"."),
        f("t_start", "Start-up time", "t_on", "s", "tx", [1e-7, 10], "Electrical Characteristics, row \"Turn-On Time\" or \"Start-Up Time\" at the stated C_OUT.", ["cl"]),
        f("uvlo", "Input undervoltage lockout", "V_UVLO", "V", "t", [0.3, 30], "Electrical Characteristics, row \"UVLO Threshold\" (rising)."),
        f("tsd", "Thermal shutdown temperature", "T_SD", "C", "t", [100, 200], "Electrical Characteristics, row \"Thermal Shutdown Temperature\".", None, "T"),
        f("tsd_hys", "Thermal shutdown hysteresis", "ΔT_SD", "C", "t", [1, 100], "Electrical Characteristics, row \"Thermal Shutdown Hysteresis\".", None, "T"),
    ], [
        c("iq_vs_iout", "Ground current vs load current", "i", "A", "A", "Typical Characteristics, \"Ground Current vs Output Current\"."),
        c("vout_vs_iout", "Output voltage vs load current (load regulation)", "i", "A", "V", "Typical Characteristics, \"Output Voltage vs Output Current\"."),
        c("vout_vs_tj", "Output voltage vs temperature", "tj", "C", "V", "Typical Characteristics, \"Output Voltage vs Temperature\"."),
        c("vdo_vs_tj", "Dropout voltage vs temperature", "tj", "C", "V", "Typical Characteristics, \"Dropout Voltage vs Temperature\" at the stated load."),
        c("noise_vs_f", "Output noise density vs frequency", "f", "Hz", "V/rtHz", "Typical Characteristics, \"Output Spectral Noise Density vs Frequency\"."),
        c("zout_vs_f", "Output impedance vs frequency", "f", "Hz", "Ohm", "Typical Characteristics, \"Output Impedance vs Frequency\"."),
    ]),

    "vref": lambda: ([
        f("vref_acc", "Initial accuracy", "ΔV_REF", "%", "tx", [0.0005, 20], "Electrical Characteristics, row \"Initial Accuracy\" or \"Output Voltage Tolerance\" at 25 °C."),
        f("line_reg", "Line regulation", "ΔV/ΔV_IN", "%/V", "tx", [0, 10], "Electrical Characteristics, row \"Line Regulation\"."),
        f("load_reg", "Load regulation", "ΔV/ΔI", "V/A", "tx", [0, 1000], "Electrical Characteristics, row \"Load Regulation\" (mV/mA is the same as V/A: type 0.2 for 0.2 mV/mA)."),
        f("iq", "Supply current", "I_Q", "A", "tx", [0, 0.1], "Electrical Characteristics, row \"Supply Current\" or \"Quiescent Current\" (series references)."),
        f("iload_max", "Maximum load current", "I_L", "A", "x", [0, 1], "Electrical Characteristics, row \"Output Current\" (sourcing, and sinking if listed)."),
        f("drift_lt", "Long-term drift", "ΔV/Δt", "ppm", "t", [0, 10000], "Electrical Characteristics, row \"Long-Term Stability\" (ppm per 1000 h)."),
        f("hyst_th", "Thermal hysteresis", "ΔV_hys", "ppm", "t", [0, 10000], "Electrical Characteristics, row \"Thermal Hysteresis\"."),
    ], [
        c("vref_vs_tj", "Reference voltage vs temperature", "tj", "C", "V", "Typical Characteristics, \"Output Voltage vs Temperature\"."),
        c("zout_vs_f", "Output impedance vs frequency", "f", "Hz", "Ohm", "Typical Characteristics, \"Output Impedance vs Frequency\" (or \"Reference Impedance\")."),
        c("noise_vs_f", "Noise density vs frequency", "f", "Hz", "V/rtHz", "Typical Characteristics, \"Noise Voltage Density vs Frequency\"."),
        c("ik_vs_vka", "Cathode current vs cathode voltage (shunt)", "v", "V", "A", "Typical Characteristics, \"Cathode Current vs Cathode Voltage\" (shunt references, TL431 style)."),
    ]),

    "timer555": lambda: ([
        f("i_thr", "Threshold current", "I_THR", "A", "tx", [0, 0.001], "Electrical Characteristics, row \"Threshold Current\"."),
        f("i_trig", "Trigger current", "I_TRIG", "A", "tx", [0, 0.001], "Electrical Characteristics, row \"Trigger Current\"."),
        f("i_reset", "Reset current", "I_RST", "A", "tx", [0, 0.01], "Electrical Characteristics, row \"Reset Current\"."),
        f("r_dis", "Discharge on-resistance", "R_DIS", "Ohm", "t", [1, 10000], "Electrical Characteristics, row \"Discharge Switch On-State Voltage\" divided by the stated current, or \"Discharge Saturation Voltage\"."),
        f("drift_t", "Timing drift with temperature", "Δt/ΔT", "ppm/C", "t", [0, 5000], "Electrical Characteristics, row \"Temperature Drift of Timing\"."),
        f("drift_v", "Timing drift with supply", "Δt/ΔV", "%/V", "t", [0, 10], "Electrical Characteristics, row \"Drift With Supply Voltage\"."),
    ], []),

    "buck": lambda: ([
        f("vfb", "Feedback reference voltage", "V_FB", "V", "tx", [0.1, 5], "Electrical Characteristics, row \"Feedback Voltage\" or \"Reference Voltage\" (V_FB)."),
        f("dmax", "Maximum duty cycle", "D_max", "", "t", [0.1, 1], "Electrical Characteristics, row \"Maximum Duty Cycle\"."),
        f("ton_min", "Minimum on-time", "t_on(min)", "s", "t", [1e-9, 1e-5], "Electrical Characteristics, row \"Minimum On-Time\"."),
        f("iq_shdn", "Shutdown current", "I_SD", "A", "tx", [0, 0.01], "Electrical Characteristics, row \"Shutdown Current\" with EN low."),
        f("uvlo_on", "Input undervoltage lockout, rising", "V_UVLO", "V", "t", [0.5, 60], "Electrical Characteristics, row \"UVLO Threshold, Rising\"."),
        f("uvlo_off", "Input undervoltage lockout, falling", "V_UVLO", "V", "t", [0.5, 60], "Electrical Characteristics, row \"UVLO Threshold, Falling\"."),
        f("rdson_low", "Low-side switch on-resistance", "R_DS(on)", "Ohm", "tx", [1e-4, 10], "Electrical Characteristics, row \"Low-Side MOSFET On-Resistance\" (synchronous parts).", ["tj"]),
        f("line_reg", "Line regulation", "ΔV/ΔV_IN", "%/V", "t", [0, 10], "Electrical Characteristics, row \"Line Regulation\"."),
        f("load_reg", "Load regulation", "ΔV/ΔI", "%", "t", [0, 10], "Electrical Characteristics, row \"Load Regulation\"."),
        f("tsd", "Thermal shutdown temperature", "T_SD", "C", "t", [100, 200], "Electrical Characteristics, row \"Thermal Shutdown\".", None, "T"),
    ], [
        c("eff_vs_vin", "Efficiency vs input voltage", "v", "V", "", "Typical Characteristics, \"Efficiency vs Input Voltage\" at the stated load (1 = 100 %)."),
        c("vout_vs_iout", "Output voltage vs load current", "i", "A", "V", "Typical Characteristics, \"Load Regulation\" graph."),
        c("iq_vs_vin", "Quiescent current vs input voltage", "v", "V", "A", "Typical Characteristics, \"Quiescent Current vs Input Voltage\"."),
        c("fsw_vs_iout", "Switching frequency vs load current", "i", "A", "Hz", "Typical Characteristics, \"Switching Frequency vs Load Current\" (pulse-skipping and PFM parts)."),
    ]),

    "boost": lambda: ([x for x in EXTRA["buck"]()[0] if x["key"] not in ("rdson_low", "dmax")], [x for x in EXTRA["buck"]()[1] if x["key"] != "fsw_vs_iout"]),

    "resistor": lambda: ([
        f("voltage_coeff", "Voltage coefficient", "VCR", "ppm/V", "x", [0, 1000], "Electrical Specifications, row \"Voltage Coefficient of Resistance\" (precision and thick-film parts)."),
        f("v_overload", "Short-time overload voltage", "V_ov", "V", "x", [0.1, 100000], "Electrical Specifications, row \"Overload Voltage\" (usually 2.5 times the rated voltage for 5 s)."),
        f("t_rated", "Rated ambient temperature", "T_R", "C", "t", [0, 200], "Electrical Specifications, the temperature the power rating holds up to (usually 70 °C)."),
        f("noise_index", "Current noise index", "NI", "dB", "t", [-60, 40], "Electrical Specifications, row \"Current Noise\" (dB, µV/V per decade)."),
    ], [
        c("derating", "Power derating", "tj", "C", "W", "Derating curve (rated power vs ambient temperature). Read the point where it starts to fall and where it reaches zero."),
        c("z_vs_f", "Impedance vs frequency", "f", "Hz", "Ohm", "Impedance graph vs frequency, when the datasheet shows one (RF and wire-wound parts)."),
    ]),

    "capacitor": lambda: ([
        f("tc_pct", "Capacitance change over temperature", "ΔC/C", "%", "tx", [0.001, 90], "Dielectric code: X7R is ±15 %, X5R ±15 %, C0G ±0.3 % (30 ppm/°C), Y5V +22/−82 %. Or the \"Capacitance vs Temperature\" graph."),
        f("srf", "Self-resonant frequency", "f_SRF", "Hz", "t", [1e3, 1e11], "Impedance vs frequency graph: the frequency of the lowest impedance, or the SRF row."),
        f("insulation_r", "Insulation resistance", "IR", "Ohm", "m", [1e3, 1e16], "Electrical Specifications, row \"Insulation Resistance\" (or a time constant R·C in Ω·F)."),
        f("t_op", "Operating temperature range", "T_op", "C", "mx", [-273, 400], "Features, row \"Operating Temperature Range\" (minimum and maximum)."),
        f("aging", "Aging rate", "aging", "%", "t", [0, 20], "Electrical Specifications, row \"Aging Rate\" (percent per decade-hour, class II ceramics).", None),
    ], [
        c("esr_vs_f", "ESR vs frequency", "f", "Hz", "Ohm", "ESR graph vs frequency (the dip is the resonance)."),
        c("z_vs_f", "Impedance vs frequency", "f", "Hz", "Ohm", "Impedance graph vs frequency. It shows ESR, ESL and the self-resonance together."),
        c("c_vs_vdc", "Capacitance change vs DC bias", "v", "V", "%", "DC-bias graph: percent change of capacitance (negative numbers) at the DC voltage. Class II ceramics lose much of their value near the rated voltage."),
        c("c_vs_t", "Capacitance change vs temperature", "tj", "C", "%", "Capacitance-vs-temperature graph, percent change from 25 °C."),
    ]),

    "inductor": lambda: ([
        f("isat_30", "Saturation current at 30 % drop", "I_sat(30)", "A", "tx", [0.001, 1000], "Electrical Specifications: the current where L has fallen by 30 % (I_sat). The 10 % and 20 % rows are the next fields."),
        f("isat_10", "Current at 10 % inductance drop", "I_sat(10)", "A", "tx", [0.001, 1000], "Electrical Specifications, row \"I_sat\" for a 10 % drop (some vendors call it I_DC1)."),
        f("delta_t", "Temperature rise at rated current", "ΔT", "C", "t", [1, 100], "Electrical Specifications, the rise the rated I_rms causes (usually 40 °C)."),
        f("q", "Quality factor", "Q", "", "t", [0.1, 1000], "Electrical Specifications, row \"Q\" at the stated frequency (RF parts).", ["f"]),
        f("cp", "Parasitic winding capacitance", "C_p", "F", "t", [1e-14, 1e-8], "Often implied by the self-resonant frequency (C_p = 1 / ((2π·SRF)² · L)); a few pF to nF."),
        f("tcl", "Inductance temperature coefficient", "TCL", "%/C", "t", [-1, 1], "Electrical Specifications or the L vs temperature graph (%/°C)."),
        f("t_op", "Operating temperature range", "T_op", "C", "mx", [-273, 400], "Features, row \"Operating Temperature Range\"."),
    ], [
        c("l_vs_f", "Inductance vs frequency", "f", "Hz", "H", "Inductance-vs-frequency graph; it falls toward the self-resonance."),
        c("q_vs_f", "Quality factor vs frequency", "f", "Hz", "", "Q-vs-frequency graph (RF inductors)."),
        c("z_vs_f", "Impedance vs frequency", "f", "Hz", "Ohm", "Impedance-vs-frequency graph."),
        c("dcr_vs_t", "DC resistance vs temperature", "tj", "C", "Ohm", "DCR-vs-temperature graph, or copper's +0.39 %/°C from the 20 °C value."),
        c("l_vs_t", "Inductance change vs temperature", "tj", "C", "%", "Inductance-vs-temperature graph, percent change from 25 °C."),
    ]),

    "adc": lambda: EXT_EXTRA["adc"],
    "dac": lambda: EXT_EXTRA["dac"],

    "logic": lambda: ([
        f("voh", "High-level output voltage", "V_OH", "V", "m", [0, 20], "Electrical Characteristics, row \"High-Level Output Voltage\" at the stated I_OH.", ["vcc", "ioh"]),
        f("vol", "Low-level output voltage", "V_OL", "V", "x", [0, 20], "Electrical Characteristics, row \"Low-Level Output Voltage\" at the stated I_OL.", ["vcc", "iol"]),
        f("tt", "Output transition time", "t_t", "s", "tx", [1e-12, 1e-3], "Switching Characteristics, row \"Transition Time\" (t_t, t_r or t_f).", ["vcc", "cl"]),
        f("ii", "Input leakage current", "I_I", "A", "x", [0, 0.001], "Electrical Characteristics, row \"Input Current\" (I_I)."),
        f("ioz", "Off-state output current", "I_OZ", "A", "x", [0, 0.001], "Electrical Characteristics, row \"Off-State Output Current\" (three-state outputs)."),
    ], []),
}

# top-level template names that are "passive / mechanical / no electrical operating range": no t_op is added
NO_TOP = {"generic", "fiducial", "mhole", "net_tie", "tp"}


def _insert(fields, new):
    """Adds the new fields after the last field of the same group; Thermal and Package stay at the end."""
    have = {x["key"] for x in fields}
    for nf in new:
        if nf["key"] in have:
            continue
        idx = None
        for i, x in enumerate(fields):
            if x["group"] == nf["group"]:
                idx = i + 1
        if idx is None:
            idx = next((i for i, x in enumerate(fields) if x["group"] in ("Thermal", "Package")), len(fields))
        fields.insert(idx, nf)
        have.add(nf["key"])


def _fix_groups(t):
    if isinstance(t.get("groups"), list):
        for x in t["fields"] + t.get("curves", []):
            if x["group"] not in t["groups"]:
                t["groups"].append(x["group"])


def _add_cond(fields, key, cond):
    for x in fields:
        if x["key"] == key:
            cl = x.setdefault("conditions", [])
            if cond not in cl:
                cl.append(cond)


def apply(T, which="top"):
    """Adds the fields and curves above to the template table T (name -> dict with fields, curves, ...)."""
    if which == "top":
        for name, fn in EXTRA.items():
            if name not in T:
                continue
            fields, curves = fn()
            _insert(T[name]["fields"], fields)
            have = {x["key"] for x in T[name].setdefault("curves", [])}
            T[name]["curves"].extend(x for x in curves if x["key"] not in have)
        # test conditions that matter (R_DS(on) at V_GS and T_J, V_CE(sat) at T_J, dropout at T_J)
        for n in ("nmos", "pmos"):
            if n in T:
                _add_cond(T[n]["fields"], "rds_on", "tj"); _add_cond(T[n]["fields"], "vgs_th", "tj")
        if "igbt" in T:
            _add_cond(T["igbt"]["fields"], "vce_sat", "tj")
        if "ldo" in T:
            _add_cond(T["ldo"]["fields"], "vdo", "tj")
        if "diode" in T:
            _add_cond(T["diode"]["fields"], "vf", "tj")
        # a transfer curve for the p-channel MOSFET too (the fit reads magnitudes)
        if "pmos" in T and not any(x["key"] == "id_vs_vgs" for x in T["pmos"]["curves"]):
            T["pmos"]["curves"].append(c("id_vs_vgs", "Transfer characteristic", "v", "V", "A", "Typical Characteristics, \"Transfer Characteristics\" (I_D vs V_GS; read magnitudes for a P-channel part)."))
        # an operating temperature range wherever the template has no junction limit
        for name, t in T.items():
            if name in NO_TOP:
                continue
            keys = {x["key"] for x in t["fields"]}
            if "t_op" in keys or "tj_max" in keys:
                continue
            _insert(t["fields"], [f("t_op", "Operating temperature range", "T_op", "C", "mx", [-273, 400],
                                    "Features or Recommended Operating Conditions, row \"Operating Temperature Range\" (minimum and maximum).")])
    else:
        # extended templates: a few more rows for the types with the biggest gaps
        for name, (fields, curves) in EXT_EXTRA.items():
            if name not in T:
                continue
            _insert(T[name]["fields"], fields)
            have = {x["key"] for x in T[name].setdefault("curves", [])}
            T[name]["curves"].extend(x for x in curves if x["key"] not in have)
            _fix_groups(T[name])
        for name, t in T.items():
            if name in EXT_NO_TOP:
                continue
            keys = {x["key"] for x in t["fields"]}
            if "t_op" in keys or "tj_max" in keys:
                continue
            _insert(t["fields"], [f("t_op", "Operating temperature range", "T_op", "C", "mx", [-273, 400],
                                    "Features or Recommended Operating Conditions, row \"Operating Temperature Range\" (minimum and maximum).")])
    return T


EXT_NO_TOP = {"fiducial", "mhole", "net_tie", "tp", "jumper"}
EXT_EXTRA = {
    "ldo": ([
        f("iq_off", "Shutdown current", "I_SD", "A", "tx", [0, 0.01], "Electrical Characteristics, row \"Shutdown Current\" with EN low."),
        f("line_reg", "Line regulation", "ΔV/ΔV_IN", "%/V", "tx", [0, 10], "Electrical Characteristics, row \"Line Regulation\"."),
        f("load_reg", "Load regulation", "ΔV/ΔI", "%", "tx", [0, 10], "Electrical Characteristics, row \"Load Regulation\"."),
        f("noise", "Output noise", "e_n", "V", "t", [0, 0.01], "Electrical Characteristics, row \"Output Noise Voltage\" (10 Hz to 100 kHz).", ["bw"], "N"),
        f("isc", "Short-circuit current", "I_SC", "A", "t", [0, 100], "Electrical Characteristics, row \"Short-Circuit Current\"."),
        f("t_start", "Start-up time", "t_on", "s", "tx", [1e-7, 10], "Electrical Characteristics, row \"Turn-On Time\"."),
    ], [
        c("vdo_vs_iout", "Dropout vs load current", "i", "A", "V", "Typical Characteristics, \"Dropout Voltage vs Output Current\"."),
        c("psrr_vs_f", "PSRR vs frequency", "f", "Hz", "dB", "Typical Characteristics, \"PSRR vs Frequency\"."),
    ]),
    "ntc": ([
        f("tol_r25", "Resistance tolerance at 25 °C", "±tol", "%", "t", [0.01, 50], "Electrical Specifications, row \"R25 Tolerance\" (F = 1 %, J = 5 %)."),
        f("tol_beta", "B-value tolerance", "±tol_B", "%", "t", [0.01, 20], "Electrical Specifications, row \"B Constant Tolerance\"."),
        f("dissip", "Dissipation constant", "δ", "W/C", "t", [1e-5, 1], "Electrical Specifications, row \"Dissipation Constant\" (mW/°C in still air)."),
        f("tau_th", "Thermal time constant", "τ", "s", "t", [0.01, 1000], "Electrical Specifications, row \"Thermal Time Constant\"."),
        f("t_max_ntc", "Maximum operating temperature", "T_max", "C", "x", [50, 400], "Electrical Specifications, row \"Operating Temperature Range\" (upper limit)."),
    ], []),
    "inamp": ([
        f("vos_drift", "Offset voltage drift", "ΔV_OS/ΔT", "V/C", "tx", [0, 0.001], "Electrical Characteristics, row \"Offset Voltage Drift\" (µV/°C)."),
        f("ib", "Input bias current", "I_B", "A", "tx", [0, 0.001], "Electrical Characteristics, row \"Input Bias Current\"."),
        f("gain_err", "Gain error", "ε_G", "%", "tx", [0, 20], "Electrical Characteristics, row \"Gain Error\" at the stated gain.", ["ta"]),
        f("nonlin", "Gain nonlinearity", "NL", "ppm", "tx", [0, 10000], "Electrical Characteristics, row \"Nonlinearity\"."),
        f("en", "Input voltage noise density", "e_n", "V/rtHz", "t", [1e-10, 1e-5], "Electrical Characteristics, row \"Voltage Noise Density\" at 1 kHz.", ["f"], "N"),
        f("psrr", "Power-supply rejection ratio", "PSRR", "dB", "mt", [0, 200], "Electrical Characteristics, row \"PSRR\"."),
    ], [
        c("cmrr_vs_f", "CMRR vs frequency", "f", "Hz", "dB", "Typical Characteristics, \"CMRR vs Frequency\" at the stated gain."),
        c("gain_vs_f", "Gain vs frequency", "f", "Hz", "dB", "Typical Characteristics, \"Gain vs Frequency\"."),
    ]),
    "csa": ([
        f("gain_err", "Gain error", "ε_G", "%", "tx", [0, 20], "Electrical Characteristics, row \"Gain Error\".", ["ta"]),
        f("vos_drift", "Offset voltage drift", "ΔV_OS/ΔT", "V/C", "tx", [0, 0.001], "Electrical Characteristics, row \"Offset Voltage Drift\"."),
        f("cmrr", "Common-mode rejection ratio", "CMRR", "dB", "mt", [0, 200], "Electrical Characteristics, row \"CMRR\"."),
        f("psrr", "Power-supply rejection ratio", "PSRR", "dB", "mt", [0, 200], "Electrical Characteristics, row \"PSRR\"."),
        f("iq", "Quiescent current", "I_Q", "A", "tx", [0, 0.1], "Electrical Characteristics, row \"Quiescent Current\"."),
    ], [
        c("gain_err_vs_f", "Gain vs frequency", "f", "Hz", "dB", "Typical Characteristics, \"Gain vs Frequency\" (the -3 dB point is the bandwidth)."),
    ]),
    "adc": ([
        f("sinad", "Signal-to-noise-and-distortion", "SINAD", "dB", "t", [10, 140], "Dynamic Performance table, row \"SINAD\" at the stated input frequency.", ["f"]),
        f("sfdr", "Spurious-free dynamic range", "SFDR", "dB", "t", [10, 160], "Dynamic Performance table, row \"SFDR\".", ["f"]),
        f("thd", "Total harmonic distortion", "THD", "dB", "t", [-160, 0], "Dynamic Performance table, row \"THD\" (negative dB).", ["f"]),
        f("gain_err", "Gain error", "E_G", "%", "tx", [0, 20], "DC Accuracy table, row \"Gain Error\"."),
        f("offset_err", "Offset error", "E_OS", "V", "tx", [0, 1], "DC Accuracy table, row \"Offset Error\"."),
        f("t_ap", "Aperture jitter", "t_j", "s", "t", [1e-15, 1e-9], "Dynamic Performance or Timing table, row \"Aperture Jitter\"."),
        f("p_diss", "Power consumption", "P", "W", "t", [1e-6, 10], "Electrical Characteristics, row \"Power Dissipation\" at the stated rate.", ["f"]),
    ], []),
    "dac": ([
        f("gain_err", "Gain error", "E_G", "%", "tx", [0, 20], "DC Accuracy table, row \"Gain Error\"."),
        f("offset_err", "Offset error", "E_OS", "V", "tx", [0, 1], "DC Accuracy table, row \"Offset Error\"."),
        f("psrr", "Power-supply rejection", "PSRR", "dB", "t", [0, 160], "Electrical Characteristics, row \"PSRR\"."),
        f("iq", "Supply current", "I_Q", "A", "tx", [0, 1], "Electrical Characteristics, row \"Supply Current\"."),
        f("noise", "Output noise density", "e_n", "V/rtHz", "t", [1e-10, 1e-4], "Electrical Characteristics, row \"Output Noise Density\" at 1 kHz.", ["f"], "N"),
    ], []),
    "isolator": ([
        f("cmti", "Common-mode transient immunity", "CMTI", "V/s", "m", [1e6, 1e12], "Electrical Characteristics, row \"CMTI\" (kV/µs: 50 kV/µs is 5e10 V/s)."),
        f("data_rate", "Maximum data rate", "DR", "Hz", "m", [1e3, 1e10], "Switching Characteristics, row \"Data Rate\" (Mbps counts as MHz here)."),
        f("pwd", "Pulse width distortion", "PWD", "s", "x", [1e-12, 1e-6], "Switching Characteristics, row \"Pulse Width Distortion\"."),
        f("skew", "Channel-to-channel skew", "t_sk", "s", "x", [1e-12, 1e-6], "Switching Characteristics, row \"Channel-to-Channel Output Skew\"."),
    ], []),
    "ferrite": ([], [
        c("z_vs_f", "Impedance vs frequency", "f", "Hz", "Ohm", "Impedance-vs-frequency graph (the |Z| line)."),
        c("dcr_vs_i", "Impedance vs DC bias current", "i", "A", "Ohm", "Impedance-vs-DC-current graph at the stated frequency."),
    ]),
    "cmc": ([], [
        c("zcm_vs_f", "Common-mode impedance vs frequency", "f", "Hz", "Ohm", "Common-mode impedance graph vs frequency."),
        c("zdm_vs_f", "Differential impedance vs frequency", "f", "Hz", "Ohm", "Differential-mode impedance graph vs frequency."),
    ]),
    "xtal": ([
        f("ppm_age", "Aging", "Δf/f", "ppm", "x", [0, 100], "Electrical Specifications, row \"Aging (first year)\"."),
        f("stab_t", "Frequency stability over temperature", "Δf/f", "ppm", "x", [0, 1000], "Electrical Specifications, row \"Frequency Stability over Temperature\"."),
        f("pull", "Pullability", "S", "ppm/F", "t", [0, 1e15], "Electrical Specifications, row \"Pullability\" (ppm per pF: 20 ppm/pF is 2e13 per F)."),
    ], []),
    "relay": ([
        f("p_coil", "Coil power", "P_c", "W", "t", [1e-4, 100], "Specifications, row \"Coil Power\" (nominal)."),
        f("v_contact_max", "Maximum switching current", "I_sw", "A", "x", [0.001, 1000], "Contact data, row \"Switching Current (max)\"."),
        f("life_mech", "Mechanical life", "N_mech", "", "m", [1e3, 1e9], "Specifications, row \"Mechanical Life\" (operations)."),
        f("life_elec", "Electrical life", "N_elec", "", "m", [1e2, 1e9], "Specifications, row \"Electrical Life\" at the stated load (operations)."),
    ], []),
}
