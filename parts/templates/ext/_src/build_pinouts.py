"""Generates docs/PINOUTS.md and ui/public/catalog/pinouts.json (pin knowledge for the KiCad / EasyEDA / LCSC importers).

Run from the repo root:  python parts/templates/ext/_src/build_pinouts.py
Edit the data here, not the outputs.

Our pin names (the "role" an imported pin maps to) are the pin names of docs/DEVICES.md / docs/DEVICES_EXT.md
for the target type and variant (e.g. nmos: d, g, s; opamp 5pin: in+, in−, out, v+, v−; relay spdt: coil+, coil−, com, no, nc).
"""
import json
import os
from collections import OrderedDict

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", ".."))
M = "−"  # our minus sign in analog pin names (in−, v−, coil−)

# ------------------------------------------------------------------ 1. name -> role, per target type
# Regexes are matched case-insensitively against the imported pin NAME after normalisation (see NORMALISE).
# Order matters: the first role whose pattern matches wins.
ROLES = OrderedDict([
    ("diode", OrderedDict([("anode", [r"^(a|an|anode|\+|p)$"]), ("cathode", [r"^(k|c|ka|cathode|kathode|-|n)$"])])),
    ("led", OrderedDict([("anode", [r"^(a|an|anode|\+)$"]), ("cathode", [r"^(k|c|cathode|-)$"])])),
    ("npn", OrderedDict([("c", [r"^(c|col|collector)$"]), ("b", [r"^(b|base)$"]), ("e", [r"^(e|emi|emitter)$"])])),
    ("pnp", OrderedDict([("c", [r"^(c|col|collector)$"]), ("b", [r"^(b|base)$"]), ("e", [r"^(e|emi|emitter)$"])])),
    ("nmos", OrderedDict([("d", [r"^(d|drain)$"]), ("g", [r"^(g|gate)$"]), ("s", [r"^(s|source)$"]), ("b", [r"^(b|bulk|sub|substrate)$"])])),
    ("pmos", OrderedDict([("d", [r"^(d|drain)$"]), ("g", [r"^(g|gate)$"]), ("s", [r"^(s|source)$"]), ("b", [r"^(b|bulk|sub|substrate)$"])])),
    ("njf", OrderedDict([("d", [r"^(d|drain)$"]), ("g", [r"^(g|gate)$"]), ("s", [r"^(s|source)$"])])),
    ("igbt", OrderedDict([("c", [r"^(c|collector)$"]), ("g", [r"^(g|gate)$"]), ("e", [r"^(e|emitter)$"])])),
    ("opamp", OrderedDict([
        ("in+", [r"^(\+|in\+|\+in|inp|in_p|vin\+|\+vin|non.?inv)$"]),
        ("in" + M, [r"^(-|in-|-in|inn|in_n|vin-|-vin|inv)$"]),
        ("out", [r"^(out|o|vout|vo|output)$"]),
        ("v+", [r"^(v\+|vcc|vdd|vs\+|\+vs|v_pos|vcc\+|\+v|ec\+)$"]),
        ("v" + M, [r"^(v-|vee|vss|vs-|-vs|gnd|v_neg|\-v)$"]),
        ("null1", [r"^(null|n1|null1|offset ?null ?1|bal1|os1)$"]), ("null2", [r"^(n2|null2|offset ?null ?2|bal2|os2)$"]),
        ("en", [r"^(en|shdn|sd|~shdn|nshdn|enable)$"]),
    ])),
    ("comparator", OrderedDict([("in+", [r"^(\+|in\+|\+in|inp|vin\+)$"]), ("in" + M, [r"^(-|in-|-in|inn|vin-)$"]),
                                ("out", [r"^(out|o|vout)$"]), ("v+", [r"^(v\+|vcc|vdd|vs\+)$"]), ("v" + M, [r"^(v-|vee|vss|gnd)$"])])),
    ("vref", OrderedDict([("cathode", [r"^(k|c|cathode)$"]), ("anode", [r"^(a|anode)$"]), ("ref", [r"^(r|ref|reference|adj)$"]),
                          ("out", [r"^(out|vout)$"]), ("gnd", [r"^(gnd|vss)$"])])),
    ("timer555", OrderedDict([("GND", [r"^(gnd|vss)$"]), ("TRIG", [r"^(trig|tr|trigger|~trig)$"]), ("OUT", [r"^(out|q|output)$"]),
                              ("RESET", [r"^(reset|r|rst|~reset|~r)$"]), ("CTRL", [r"^(ctrl|cv|cont|control|vc)$"]), ("THR", [r"^(thr|th|thres|threshold)$"]),
                              ("DIS", [r"^(dis|disch|discharge|dc)$"]), ("VCC", [r"^(vcc|vdd|v\+)$"])])),
    ("ldo", OrderedDict([("IN", [r"^(in|vin|vi|input|v_in)$"]), ("OUT", [r"^(out|vout|vo|output|v_out)$"]), ("GND", [r"^(gnd|vss|ground|ep)$"]),
                         ("ADJ", [r"^(adj|fb|gnd/adj|adj/gnd)$"]), ("EN", [r"^(en|ce|on/off|~shdn|shdn|enable|inh)$"]), ("PG", [r"^(pg|pgood|power ?good|err|flag)$"]),
                         ("NC", [r"^(nc|bp|byp|bypass|nr|nr/fb)$"])])),
    ("buckic", OrderedDict([("VIN", [r"^(vin|in|vcc|pvin)$"]), ("SW", [r"^(sw|lx|ph|phase|out|output)$"]), ("GND", [r"^(gnd|pgnd|agnd|ep)$"]),
                            ("FB", [r"^(fb|vfb|feedback|vsense)$"]), ("EN", [r"^(en|on/off|~on/off|run|shdn|ctrl)$"]), ("BST", [r"^(bst|boot|bs|cb|cbst)$"]),
                            ("PG", [r"^(pg|pgood)$"])])),
    ("boostic", OrderedDict([("SW", [r"^(sw|lx)$"]), ("GND", [r"^(gnd|pgnd|ep)$"]), ("FB", [r"^(fb|vfb)$"]), ("EN", [r"^(en|shdn|~shdn|ce)$"]),
                             ("VIN", [r"^(vin|in|vcc)$"]), ("VOUT", [r"^(vout|out)$"])])),
    ("relay", OrderedDict([
        ("coil+", [r"^(coil\+|\+|a1|coil1|coil_1|1coil|co\+|l\+)$"]), ("coil" + M, [r"^(coil-|-|a2|coil2|coil_2|2coil|co-|l-)$"]),
        ("com", [r"^(com|c|common|p|11|com\d)$"]), ("no", [r"^(no|n\.?o\.?|m|14|no\d|nopen)$"]), ("nc", [r"^(nc|n\.?c\.?|b|12|nc\d|nclose)$"]),
    ])),
    ("relay_latch", OrderedDict([("set+", [r"^(s\+|set\+|set|s)$"]), ("set" + M, [r"^(s-|set-)$"]), ("reset+", [r"^(r\+|reset\+|rst\+|reset|r)$"]),
                                 ("reset" + M, [r"^(r-|reset-|rst-)$"]), ("coil+", [r"^(coil\+|\+)$"]), ("coil" + M, [r"^(coil-|-)$"]),
                                 ("com", [r"^(com\d?)$"]), ("no", [r"^(no\d?)$"]), ("nc", [r"^(nc\d?)$"])])),
    ("ssr", OrderedDict([("in+", [r"^(\+|in\+|a|anode|led\+|1)$"]), ("in" + M, [r"^(-|in-|k|cathode|led-|2)$"]), ("out1", [r"^(out1|d|~|ac1|load1|3|l1)$"]),
                         ("out2", [r"^(out2|s|ac2|load2|4|l2)$"])])),
    ("sw", OrderedDict([("com", [r"^(com|c|common|1|p)$"]), ("a", [r"^(a|no|2|1a|t1)$"]), ("b", [r"^(b|nc|3|1b|t2)$"])])),
    ("encoder", OrderedDict([("A", [r"^(a|cha|ch_a|out_a|clk)$"]), ("C", [r"^(c|com|common|gnd)$"]), ("B", [r"^(b|chb|ch_b|out_b|dt)$"]),
                             ("S1", [r"^(s1|sw|sw1|d|push)$"]), ("S2", [r"^(s2|sw2|e)$"])])),
    ("amux", OrderedDict([
        ("S0", [r"^(s0|a0|a|sel0|addr0)$"]), ("S1", [r"^(s1|a1|b|sel1|addr1)$"]), ("S2", [r"^(s2|a2|c|sel2|addr2)$"]), ("S3", [r"^(s3|a3|d|sel3)$"]),
        ("EN", [r"^(en|~en|ne|e|~e|inh|inhibit|~ena|oe|~oe)$"]), ("VDD", [r"^(vdd|vcc|v\+)$"]), ("VSS", [r"^(vss|gnd)$"]), ("VEE", [r"^(vee|v-)$"]),
        ("Z", [r"^(z|com|x|y|d|common|out/in|in/out|da)$"]), ("Y{n}", [r"^(y|ch|x|s|i|in)(\d+)$"]),
        ("NO", [r"^(no|no\d)$"]), ("NC", [r"^(nc|nc\d)$"]), ("COM", [r"^(com\d?)$"]), ("IN", [r"^(in\d?|ctrl|ctl|sel)$"]),
    ])),
    ("opto", OrderedDict([("anode", [r"^(a|an|anode|\+|led\+)$"]), ("cathode", [r"^(k|c_led|cathode|-|led-)$"]), ("collector", [r"^(c|col|collector)$"]),
                          ("emitter", [r"^(e|emi|emitter)$"]), ("base", [r"^(b|base)$"]), ("mt1", [r"^(mt1|t1|a1)$"]), ("mt2", [r"^(mt2|t2|a2)$"]),
                          ("vcc", [r"^(vcc|vdd)$"]), ("out", [r"^(vo|out|vout)$"]), ("gnd", [r"^(gnd|vss)$"]), ("en", [r"^(ve|en|enable)$"])])),
    ("xtal", OrderedDict([("x1", [r"^(1|x1|xtal1|xin|osc_?in|in|xi)$"]), ("x2", [r"^(3|2|x2|xtal2|xout|osc_?out|out|xo)$"]),
                          ("case1", [r"^(gnd|case|shield)$"]), ("case2", [r"^(gnd2|case2)$"])])),
    ("xo", OrderedDict([("EN", [r"^(en|oe|e/d|st|~st|tri|nc)$"]), ("GND", [r"^(gnd|vss)$"]), ("OUT", [r"^(out|output|clk|fout)$"]),
                        ("VDD", [r"^(vdd|vcc|v\+)$"]), ("VC", [r"^(vc|vcon|ctrl)$"])])),
    ("hall", OrderedDict([("VCC", [r"^(vcc|vdd|v\+|vs)$"]), ("GND", [r"^(gnd|vss)$"]), ("OUT", [r"^(out|vout|o|dout|q)$"])])),
    ("asensor", OrderedDict([("VCC", [r"^(vcc|vdd|\+vs|vs|v\+)$"]), ("GND", [r"^(gnd|vss)$"]), ("OUT", [r"^(out|vout|vo|aout)$"])])),
    ("conn", OrderedDict([("{n}", [r"^(\d+)$", r"^p(\d+)$", r"^pin ?(\d+)$"])])),
])

# Names that mean supply / ground on any IC (for placeholders and power-pin detection).
SUPPLY = [r"^(v?cc|v?dd|vdd[a-z0-9_]*|vcc[a-z0-9_]*|avdd|dvdd|iovdd|vbat|vin|v\+|vs|vbus|3v3|5v|\+3\.3v|\+5v|vio)$"]
GROUND = [r"^(gnd|vss|agnd|dgnd|pgnd|gnd\d*|vss\d*|ep|epad|pad|thermal pad|v-|0v)$"]
# Normalisation before matching: strip overbars / active-low marks, unit prefixes and suffixes.
NORMALISE = [
    ("active-low markers", r"^[~/!#]|^n(?=[A-Z]{2})|_?n$|_b$|\{slash\}", "removed for matching; the 'n' prefix is kept in our logic pin names"),
    ("unit prefix", r"^([1-4]|[A-D])(?=(in|out|[+-]|y|a|b|q|d)\b)", "1IN+, AIN-, 2OUT: the unit number / letter is the unit index"),
    ("unit suffix", r"(?<=[a-z+-])([A-D]|[1-4])$", "IN+A, OUTB, IN-1: unit letter / digit at the end"),
    ("unicode minus", "−", "treated as '-'"),
    ("KiCad hidden '~' name", r"^~$", "unnamed pin: use the pin number and the package table"),
]

# ------------------------------------------------------------------ 2. function detection from the role set
DETECT = [
    # type, variant, required role names (after per-type matching), extra hint (symbol / value / lib regex), note
    ("relay_latch", "dual_coil", ["set+", "reset+", "com"], r"latch|bistable|-l2|_l2", "two coil pairs"),
    ("relay_latch", "single_coil", ["coil+", "com"], r"latch|bistable|-l1|_l1", "latching in name, one coil"),
    ("relay", None, ["coil+", "coil" + M, "com"], r"relay|^k\d|srd|hk\d|hf\d|g5|g6|jqc", "variant from the count of no / nc / com"),
    ("ssr", None, ["in+", "in" + M, "out1", "out2"], r"ssr|solid.?state|g3mb|aqy|photomos", ""),
    ("opto", "transistor", ["anode", "cathode", "collector", "emitter"], r"opto|pc817|el357|ltv|tlp|4n\d|cny|ps28", "add base → transistor_b"),
    ("opto", "triac", ["anode", "cathode", "mt1", "mt2"], r"moc30[0-2]", "MOC304x / 306x / 308x → triac_zc"),
    ("amux", None, ["S0", "Z"], r"405[123]|4067|4066|mux|adg|ts5a|cd74hc40|max4[0-9]{3}", "variant from channel count; 4066 → spst_quad"),
    ("timer555", None, ["TRIG", "THR", "DIS"], r"555", "556 → timer556"),
    ("opamp", None, ["in+", "in" + M, "out"], r"", "comparator when the symbol / lib says comparator (LM393, LM339, LM311)"),
    ("buckic", None, ["SW", "FB", "VIN"], r"buck|step.?down|mp1584|lm2596|xl1509|tps54|mp23", "BST present → sync / async by datasheet"),
    ("boostic", None, ["SW", "FB"], r"boost|step.?up|mt3608|sx1308|xl6009|tps61", ""),
    ("ldo", None, ["IN", "OUT"], r"ldo|117|78\d\d|79\d\d|lm317|xc6206|ht73|me6211|ap2112|rt9013", "variant from pins: ADJ → adj3, EN → en5, PG → en_pg"),
    ("nmos", None, ["g", "d", "s"], r"", "pmos when the symbol / model says P-channel (Q_PMOS, PMOS, AO34xx, Si23x1...)"),
    ("npn", None, ["b", "c", "e"], r"", "pnp when the symbol / model says PNP"),
    ("led", None, ["anode", "cathode"], r"led|ws2812", "2 pins + LED in symbol / value / lib"),
    ("diode", None, ["anode", "cathode"], r"", "variant from symbol: D_Zener → zener, D_Schottky → schottky, D_TVS → tvs"),
    ("xtal", None, ["x1", "x2"], r"crystal|xtal|^y\d|mhz|khz", "4 pads → 4pin"),
    ("encoder", None, ["A", "B", "C"], r"encoder|ec11|ec12|rotary_enc", "S1 / S2 → 5pin"),
    ("conn", "1xN", ["{n}"], r"conn|header|pin_?header|jst|xh|ph|terminal|socket", "2 rows → 2xN"),
]

# ------------------------------------------------------------------ 3. package / part tables (pin NUMBER -> our pin)
# confidence: "high" = stable industry convention; "verify" = differs between vendors / libraries, check names.
PK = []


def pk(pid, typ, variant, match, pins, note="", confidence="high"):
    PK.append(OrderedDict([("id", pid), ("type", typ), ("variant", variant), ("match", match), ("pins", OrderedDict(pins)),
                           ("confidence", confidence), ("note", note)]))


# --- KiCad Device library generic symbols
pk("kicad_Device_R", "res", None, {"symbol": [r"^Device:R(_Small|_US)?$"]}, [("1", "a"), ("2", "b")])
pk("kicad_Device_C_Polarized", "cap", "polarized", {"symbol": [r"^Device:C(P|_Polarized)(_Small|_US)?$"]}, [("1", "a"), ("2", "b")], "pin 1 = +")
pk("kicad_Device_D", "diode", None, {"symbol": [r"^Device:D(_Small|_Zener.*|_Schottky.*|_TVS.*)?$"]}, [("1", "cathode"), ("2", "anode")],
   "KiCad Device:D family: pin 1 = K, pin 2 = A (footprint pad 1 = cathode band)")
pk("kicad_Device_LED", "led", None, {"symbol": [r"^Device:LED(_Small)?$"]}, [("1", "cathode"), ("2", "anode")], "pin 1 = K")
pk("kicad_Device_Q_xxx", "npn", None, {"symbol": [r"^Device:Q_(NPN|PNP)_([BCE]{3})$"]}, [("1", "$1"), ("2", "$2"), ("3", "$3")],
   "pin k = the k-th letter of the suffix (Q_NPN_BCE: 1 B, 2 C, 3 E); PNP → pnp")
pk("kicad_Device_Q_FET", "nmos", None, {"symbol": [r"^Device:Q_(NMOS|PMOS|NJFET|PJFET)_([GDS]{3})$"]}, [("1", "$1"), ("2", "$2"), ("3", "$3")],
   "pin k = k-th letter (Q_NMOS_GSD: 1 G, 2 S, 3 D); PMOS → pmos, NJFET → njf")
pk("kicad_Device_L", "ind", None, {"symbol": [r"^Device:L(_Small|_Core.*)?$"]}, [("1", "a"), ("2", "b")])
pk("kicad_Device_Crystal", "xtal", "2pin", {"symbol": [r"^Device:Crystal(_Small)?$"]}, [("1", "x1"), ("2", "x2")])
pk("kicad_Device_Crystal_GND24", "xtal", "4pin", {"symbol": [r"^Device:Crystal_GND24(_Small)?$"]}, [("1", "x1"), ("2", "case1"), ("3", "x2"), ("4", "case2")])
pk("kicad_Device_Crystal_GND23", "xtal", "4pin", {"symbol": [r"^Device:Crystal_GND23(_Small)?$"]}, [("1", "x1"), ("2", "case1"), ("3", "case2"), ("4", "x2")])
pk("kicad_Device_R_Pot", "pot", None, {"symbol": [r"^Device:R_Potentiometer.*$"]}, [("1", "a"), ("2", "wiper"), ("3", "b")])
pk("kicad_Switch_SW_Push", "sw", "push_no", {"symbol": [r"^Switch:SW_Push(_Dual)?$"]}, [("1", "com"), ("2", "a")], "footprints have 4 pads numbered 1, 1, 2, 2 (pairs joined)")
pk("kicad_Switch_SW_SPDT", "sw", "spdt", {"symbol": [r"^Switch:SW_SPDT$"]}, [("1", "a"), ("2", "com"), ("3", "b")])
pk("kicad_Relay_SPDT", "relay", "spdt", {"symbol": [r"^Relay:(SANYOU_SRD_Form_C|G5LE-1|HK19F|FINDER-40\.31|Relay_SPDT)$"]},
   [], "map by pin NAME (KiCad names the pins: coil pins by number, contacts 11 / 12 / 14 = com / nc / no, or COM / NC / NO); numbering differs per relay", "verify")

# --- discrete packages (by value / part number, then package)
pk("sot23_mosfet", "nmos", None, {"package": [r"SOT-?23(-3)?$", r"TO-236"], "value": [r"^(2N7002|BSS138|BSS84|BSS123|AO34\d\d|SI23\d\d|DMG\d+|IRLML\d+|NTR\d+|PMV\d+|FDN\d+|WNM\d+|CJ23\d\d|SL23\d\d)"]},
   [("1", "g"), ("2", "s"), ("3", "d")], "all common SOT-23 MOSFETs; P-channel parts (BSS84, AO3401/3407, SI2301/2305/2307, IRLML6402) → pmos")
pk("sot23_bjt", "npn", None, {"package": [r"SOT-?23(-3)?$"], "value": [r"^(MMBT\d+|BC8[0-9]{2}|S8050|S8550|SS8050|SS8550|S9013|S9012|2SC1815|MMBTA\d+|BC846|BC856|BC817|BC807|2N3904|2N3906|PMBT\d+)"]},
   [("1", "b"), ("2", "e"), ("3", "c")], "SOT-23 BJTs: 1 B, 2 E, 3 C; PNP (MMBT3906, BC856, BC807, S8550, SS8550, S9012) → pnp")
pk("to92_bc547", "npn", None, {"package": [r"TO-?92"], "value": [r"^(BC5[4-6]\d|BC327|BC337|BC516|BC517)"]}, [("1", "c"), ("2", "b"), ("3", "e")],
   "European BC5xx / BC3xx TO-92: C B E (PNP: BC557/558/559, BC327 → pnp)")
pk("to92_2n3904", "npn", None, {"package": [r"TO-?92"], "value": [r"^(2N3904|2N3906|2N2222|2N4401|2N4403|2N5551|2N5401|PN2222|MPSA\d\d)"]}, [("1", "e"), ("2", "b"), ("3", "c")],
   "US 2N / PN / MPSA TO-92: E B C")
pk("to92_s8050", "npn", None, {"package": [r"TO-?92"], "value": [r"^(S8050|S8550|S9013|S9012|S9014|S9015|S9018|SS8050|SS8550|C945|A1015)"]}, [("1", "e"), ("2", "b"), ("3", "c")],
   "Chinese S80xx / S90xx TO-92: E B C (C945 / A1015: E C B in some datasheets: verify)", "verify")
pk("to92_2n7000", "nmos", None, {"package": [r"TO-?92"], "value": [r"^(2N7000|BS170|BS250|VN2222)"]}, [("1", "s"), ("2", "g"), ("3", "d")],
   "2N7000 / BS170 TO-92: S G D (BS170: D G S per onsemi: verify)", "verify")
pk("to220_mosfet", "nmos", "power", {"package": [r"TO-?220", r"TO-?263", r"TO-?252", r"D2?PAK", r"TO-?247", r"TO-?262"], "value": [r"^(IRF|IRL|IRFZ|IRLZ|STP|FQP|FDP|IPP|AOT|NCE|HY|CSD|SUD|IRFB|IRFP|IXF)"]},
   [("1", "g"), ("2", "d"), ("3", "s")], "power MOSFETs in TO-220 / D2PAK / DPAK / TO-247: G D S, tab = D; P-channel (IRF9xxx, FQP27P06) → pmos")
pk("to126_bjt", "npn", None, {"package": [r"TO-?126", r"TO-?225"], "value": [r"^(BD1[34]\d|D882|B772|2SD882|2SB772|MJE340|MJE350)"]},
   [("1", "e"), ("2", "c"), ("3", "b")], "TO-126 / TO-225 BJTs (BD135-BD140, D882, B772, MJE340 / 350): E C B, tab = C (the TO-220 order is B C E); PNP (BD136 / 138 / 140, B772, MJE350) → pnp")
pk("to220_bjt", "npn", None, {"package": [r"TO-?220", r"SOT-?89", r"TO-?252"], "value": [r"^(TIP\d+|BD\d{3}|MJE\d+|2SD\d+|2SB\d+|D882|B772|13005|MJ\d+)"]},
   [("1", "b"), ("2", "c"), ("3", "e")], "TIP / BD / MJE power BJTs, SOT-89 (D882 / B772): B C E, tab = C; TIP12x Darlington → npn:darlington; PNP (TIP42, TIP127, BD140, B772) → pnp")
pk("to247_igbt", "igbt", None, {"package": [r"TO-?247", r"TO-?220", r"TO-?3P"], "value": [r"^(IKW|IGW|FGH|FGA|IRG|STGW|STGF|NGTB|IXG)"]}, [("1", "g"), ("2", "c"), ("3", "e")], "IGBTs: G C E, tab = C")
pk("sod_sma_diode", "diode", None, {"package": [r"SOD-?\d+", r"SM[ABC]$", r"DO-?2\d\d", r"DO-?41", r"MELF", r"SMA[J]?", r"SMB[J]?", r"SOD-?323", r"SOD-?523", r"0603|0805|1206"]},
   [("1", "cathode"), ("2", "anode")], "two-pad diodes and TVS (SOD-123, SMA, SMB, DO-41...): pad 1 = cathode (band); bidirectional TVS (…CA) → diode:tvs_bi, pins symmetric")
pk("sot23_diode_single", "diode", None, {"package": [r"SOT-?23"], "value": [r"^(BAT54|BAS16|BAS21|MMBD4148|BZX84|MMBZ|BAV21|SMBJ?)$|^BZX84"]}, [("1", "anode"), ("2", "nc"), ("3", "cathode")],
   "single diodes / Zeners in SOT-23: 1 A, 3 K, 2 NC (BZX84: 1 A, 3 K); pin 2 is unconnected", "verify")
pk("sot23_bav99", "diode2", "series", {"package": [r"SOT-?23"], "value": [r"^(BAV99|BAT54S|BAS40-04|BAR43S|MMBD4448S)"]}, [("1", "a"), ("2", "k"), ("3", "mid")], "series pair: 1 A(D1), 2 K(D2), 3 common")
pk("sot23_bav70", "diode2", "cc", {"package": [r"SOT-?23"], "value": [r"^(BAV70|BAT54C|BAS40-05|BAR43C)"]}, [("1", "a1"), ("2", "a2"), ("3", "k")], "common cathode: 1 A1, 2 A2, 3 K")
pk("sot23_baw56", "diode2", "ca", {"package": [r"SOT-?23"], "value": [r"^(BAW56|BAT54A|BAS40-06)"]}, [("1", "k1"), ("2", "k2"), ("3", "a")], "common anode: 1 K1, 2 K2, 3 A")
pk("bridge_dbs", "bridge", None, {"package": [r"DB[SF]?", r"MB[SF]?", r"ABS", r"KBP", r"GBU", r"KBJ", r"SOIC-4"], "value": [r"^(DB10\d|MB\d+[SF]?|ABS\d+|KBP\d+|GBU\d+|KBJ\d+|DF\d+)"]},
   [("+", "+"), ("-", M), ("~", "ac1"), ("~2", "ac2")], "bridges are marked +, −, ~, ~: map by pin NAME (numbering differs between DB / MB / GBU)", "verify")
pk("tl431_to92", "vref", "shunt", {"package": [r"TO-?92"], "value": [r"^(TL431|TL432|AZ431|LM431|KA431)"]}, [("1", "ref"), ("2", "anode"), ("3", "cathode")], "TL431 TO-92 (LP): 1 REF, 2 A, 3 K")
pk("tl431_sot23", "vref", "shunt", {"package": [r"SOT-?23"], "value": [r"^(TL431|TL432|AZ431|LMV431|ATL431)"]}, [],
   "SOT-23 TL431 pinouts differ by vendor (TI DBZ vs. others): map by pin NAME (REF / K / A)", "verify")

# --- op-amps and comparators
pk("opamp_single_8", "opamp", "8pin", {"package": [r"SOIC-?8|SOP-?8|DIP-?8|MSOP-?8|TSSOP-?8"], "units": [1]},
   [("1", "null1"), ("2", "in" + M), ("3", "in+"), ("4", "v" + M), ("5", "null2"), ("6", "out"), ("7", "v+"), ("8", "nc")],
   "classic single op-amp (741 / OP07 / TL071 / NE5534 / OPA2xx single): 1 and 5 offset null or NC, 8 NC or shutdown; without null pins use 5pin")
pk("opamp_dual_8", "opamp", "5pin", {"package": [r"SOIC-?8|SOP-?8|DIP-?8|MSOP-?8|TSSOP-?8|VSSOP-?8"], "units": [2]},
   [("1", "A:out"), ("2", "A:in" + M), ("3", "A:in+"), ("4", "v" + M), ("5", "B:in+"), ("6", "B:in" + M), ("7", "B:out"), ("8", "v+")],
   "dual op-amps and comparators (LM358, LM393, TL072, NE5532, MCP6002, OPA2xxx): one opamp part per unit, both share pins 4 / 8")
pk("opamp_quad_14", "opamp", "5pin", {"package": [r"SOIC-?14|SOP-?14|DIP-?14|TSSOP-?14"], "units": [4], "value": [r"^(LM324|LM2902|TL074|TL084|MCP6004|OPA4|LMV324|TLV9004|AD8604)"]},
   [("1", "A:out"), ("2", "A:in" + M), ("3", "A:in+"), ("4", "v+"), ("5", "B:in+"), ("6", "B:in" + M), ("7", "B:out"), ("8", "C:out"), ("9", "C:in" + M),
    ("10", "C:in+"), ("11", "v" + M), ("12", "D:in+"), ("13", "D:in" + M), ("14", "D:out")], "quad op-amps: V+ on 4, V− on 11")
pk("lm339_14", "comparator", None, {"package": [r"SOIC-?14|SOP-?14|DIP-?14|TSSOP-?14"], "value": [r"^(LM339|LM2901|LM239|TLC339)"]},
   [("1", "B:out"), ("2", "A:out"), ("3", "v+"), ("4", "A:in" + M), ("5", "A:in+"), ("6", "B:in" + M), ("7", "B:in+"), ("8", "C:in" + M), ("9", "C:in+"),
    ("10", "D:in" + M), ("11", "D:in+"), ("12", "v" + M), ("13", "D:out"), ("14", "C:out")], "quad comparator LM339: note the unusual order (OUT2 on pin 1)")
pk("opamp_sot23_5", "opamp", "5pin", {"package": [r"SOT-?23-?5|SOT-?25|SC-?70-?5|SOT-?353"], "units": [1]},
   [("1", "out"), ("2", "v" + M), ("3", "in+"), ("4", "in" + M), ("5", "v+")],
   "most single op-amps / comparators in SOT-23-5 (LMV321, MCP6001, TLV9001, OPA333, LMV331): 1 OUT, 2 V−, 3 IN+, 4 IN−, 5 V+; the 'R' / 'U' variants (MCP6001R/U) swap pins: map by NAME", "verify")

# --- regulators and converters
pk("ams1117_sot223", "ldo", "ams1117", {"package": [r"SOT-?223"], "value": [r"^(AMS1117|LM1117|AP1117|SPX1117|LD1117|NCP1117|TLV1117|AZ1117)"]},
   [("1", "GND"), ("2", "OUT"), ("3", "IN"), ("4", "OUT")], "1117 family: 1 GND (ADJ on -ADJ parts → ldo:adj3 with 1 = ADJ), 2 and tab = OUT, 3 IN")
pk("78xx_to220", "ldo", "fixed3", {"package": [r"TO-?220", r"TO-?252", r"D2?PAK", r"TO-?263"], "value": [r"^(L?78\d\d|LM78\d\d|MC78\d\d|78M\d\d|KA78)"]},
   [("1", "IN"), ("2", "GND"), ("3", "OUT")], "78xx: 1 IN, 2 GND (tab), 3 OUT")
pk("78lxx_to92", "ldo", "fixed3", {"package": [r"TO-?92", r"SOT-?89"], "value": [r"^(78L\d\d|L78L\d\d|MC78L\d\d)"]}, [("1", "OUT"), ("2", "GND"), ("3", "IN")],
   "78Lxx TO-92: 1 OUT, 2 GND, 3 IN (note: reversed against TO-220); SOT-89: 1 OUT, 2 GND, 3 IN", "verify")
pk("79xx_to220", "ldo", "neg3", {"package": [r"TO-?220"], "value": [r"^(L?79\d\d|LM79\d\d|MC79\d\d)"]}, [("1", "GND"), ("2", "IN"), ("3", "OUT")], "79xx: 1 GND, 2 IN (tab), 3 OUT")
pk("lm317_to220", "ldo", "adj3", {"package": [r"TO-?220", r"SOT-?223", r"TO-?263"], "value": [r"^(LM317|LM338|LM350|LM1086-ADJ|LM1117-ADJ)"]}, [("1", "ADJ"), ("2", "OUT"), ("3", "IN")], "LM317: 1 ADJ, 2 OUT (tab), 3 IN")
pk("xc6206_sot23", "ldo", "fixed3", {"package": [r"SOT-?23(-3)?$"], "value": [r"^(XC6206|XC6219|HT7[0-9]{3}|ME6206|RT9193|TPS70|AP7333)"]}, [("1", "GND"), ("2", "OUT"), ("3", "IN")],
   "SOT-23-3 LDOs (XC6206): 1 VSS, 2 VOUT, 3 VIN; HT73xx SOT-23 differs: map by NAME", "verify")
pk("ht73_sot89", "ldo", "fixed3", {"package": [r"SOT-?89"], "value": [r"^(HT7[0-9]{3}|HT75\d\d|XC6206P.*PR)"]}, [("1", "GND"), ("2", "IN"), ("3", "OUT")], "HT73xx SOT-89: 1 GND, 2 VIN, 3 VOUT", "verify")
pk("ldo_sot23_5", "ldo", "en5", {"package": [r"SOT-?23-?5|SOT-?25|SC-?70-?5"], "value": [r"^(ME6211|AP2112|RT9013|RT9193|TLV7\d+|LP2985|LP5907|MIC5205|MIC5219|XC6219|TPS7A\d+|SPX3819|HX6206|AP7361)"]},
   [("1", "IN"), ("2", "GND"), ("3", "EN"), ("4", "NC"), ("5", "OUT")], "SOT-23-5 LDOs: 1 IN, 2 GND, 3 EN, 4 BYP / NC / ADJ, 5 OUT")
pk("lm2596_to263", "buckic", "async", {"package": [r"TO-?263-?5|TO-?220-?5"], "value": [r"^(LM2596|LM2576|LM2575|XL4015|XL4016|LM2595)"]},
   [("1", "VIN"), ("2", "SW"), ("3", "GND"), ("4", "FB"), ("5", "EN")], "LM2596: 1 VIN, 2 OUTPUT (SW), 3 GND, 4 FB, 5 ON/OFF (active low: EN polarity inverted)")
pk("mp1584_soic8", "buckic", "async", {"package": [r"SOIC-?8|SOP-?8"], "value": [r"^MP1584"]},
   [("1", "SW"), ("2", "EN"), ("3", "COMP"), ("4", "FB"), ("5", "GND"), ("6", "FREQ"), ("7", "VIN"), ("8", "BST")], "MP1584: COMP and FREQ connect to the R/C the datasheet shows (pass-through to the internal controller)")
pk("mt3608_sot23_6", "boostic", "async", {"package": [r"SOT-?23-?6"], "value": [r"^(MT3608|SX1308|B628|FP6291)"]}, [("1", "SW"), ("2", "GND"), ("3", "FB"), ("4", "EN"), ("5", "VIN"), ("6", "NC")], "MT3608: 6 NC")
pk("tp4056_sop8", "charger", "tp4056", {"package": [r"SOP-?8|ESOP-?8|SOIC-?8"], "value": [r"^(TP4056|TC4056|LTH7|4056)"]},
   [("1", "TEMP"), ("2", "PROG"), ("3", "GND"), ("4", "VCC"), ("5", "BAT"), ("6", "STDBY"), ("7", "CHRG"), ("8", "CE")], "exposed pad = GND")
pk("mcp73831_sot23_5", "charger", "mcp73831", {"package": [r"SOT-?23-?5"], "value": [r"^(MCP73831|MCP73832)"]}, [("1", "STAT"), ("2", "VSS"), ("3", "VBAT"), ("4", "VDD"), ("5", "PROG")])
pk("dw01a_sot23_6", "batprot", "dw01a", {"package": [r"SOT-?23-?6"], "value": [r"^(DW01|FS312F|XB4908)"]}, [("1", "OD"), ("2", "CS"), ("3", "OC"), ("4", "TD"), ("5", "VCC"), ("6", "GND")])
pk("fs8205_tssop8", "nmos", "power", {"package": [r"TSSOP-?8|SOT-?23-?6"], "value": [r"^(FS8205|8205A|ECH8601)"]},
   [("1", "D"), ("2", "S1"), ("3", "S1"), ("4", "G1"), ("5", "G2"), ("6", "S2"), ("7", "S2"), ("8", "D")],
   "dual N-MOSFET with common drain (battery protection): import as two nmos:power parts M1 (G1, S1, D) and M2 (G2, S2, D)", "verify")

# --- timing
pk("ne555_dip8", "timer555", None, {"package": [r"DIP-?8|SOIC-?8|SOP-?8|MSOP-?8"], "value": [r"^(NE555|LM555|TLC555|LMC555|ICM7555|SA555|NA555|555)"]},
   [("1", "GND"), ("2", "TRIG"), ("3", "OUT"), ("4", "RESET"), ("5", "CTRL"), ("6", "THR"), ("7", "DIS"), ("8", "VCC")], "pin k = timer555 pin k")
pk("xtal_3225_4pad", "xtal", "4pin", {"package": [r"(SMD|Crystal)[-_]?(3225|2520|2016|5032|7050)[-_]?4"]}, [("1", "x1"), ("2", "case1"), ("3", "x2"), ("4", "case2")], "4-pad SMD crystals: 1 / 3 crystal, 2 / 4 case (GND)")
pk("xtal_2pad", "xtal", "2pin", {"package": [r"HC-?49", r"(SMD|Crystal)[-_]?(3215|2012|1610|5032)[-_]?2", r"TF38|FC-?135|CM315"]}, [("1", "x1"), ("2", "x2")], "HC-49 and 2-pad SMD (incl. 32.768 kHz)")
pk("osc_4pad", "xo", "xo", {"package": [r"(OSC|Oscillator)[-_]?(SMD)?[-_]?(7050|5032|3225|2520|2016)", r"SMD-?4P.*OSC"]}, [("1", "EN"), ("2", "GND"), ("3", "OUT"), ("4", "VDD")],
   "4-pad oscillators: 1 OE / ST / NC, 2 GND, 3 OUT, 4 VDD")
pk("resonator_3pin", "resonator", "3pin", {"value": [r"^(CSTCE|CSTLS|CSTNE|ZTT|ZTA)"]}, [("1", "in"), ("2", "gnd"), ("3", "out")], "3-pin ceramic resonators: centre pin = GND")

# --- opto, sensors
pk("pc817_dip4", "opto", "transistor", {"package": [r"DIP-?4|SOP-?4|SMD-?4|SO-?4"], "value": [r"^(PC817|EL817|LTV-?817|PC357|EL357|LTV-?357|TLP181|TLP291|TLP785|KPC817|FOD817|PS2501)"]},
   [("1", "anode"), ("2", "cathode"), ("3", "emitter"), ("4", "collector")], "4-pin transistor optos: 1 A, 2 K, 3 E, 4 C")
pk("4n35_dip6", "opto", "transistor_b", {"package": [r"DIP-?6|SOP-?6|SMD-?6"], "value": [r"^(4N2[5-8]|4N3[5-7]|CNY17|H11A|MCT2|IL1)"]},
   [("1", "anode"), ("2", "cathode"), ("3", "nc"), ("4", "emitter"), ("5", "collector"), ("6", "base")], "6-pin with base: 1 A, 2 K, 3 NC, 4 E, 5 C, 6 B")
pk("moc30xx_dip6", "opto", "triac", {"package": [r"DIP-?6|SOP-?6|SMD-?6"], "value": [r"^(MOC30[0-2]\d|MOC304\d|MOC306\d|MOC308\d)"]},
   [("1", "anode"), ("2", "cathode"), ("3", "nc"), ("4", "mt2"), ("5", "nc"), ("6", "mt1")], "MOC30xx: 4 and 6 main terminals, 5 = substrate (do not connect); MOC304x/306x/308x → triac_zc")
pk("6n137_dip8", "opto", "logic", {"package": [r"DIP-?8|SOP-?8|SOIC-?8"], "value": [r"^(6N137|HCPL-?2601|HCPL-?2611|TLP2361|EL6N137)"]},
   [("1", "nc"), ("2", "anode"), ("3", "cathode"), ("4", "nc"), ("5", "gnd"), ("6", "out"), ("7", "en"), ("8", "vcc")])
pk("hall_to92s", "hall", None, {"package": [r"TO-?92S?|SIP-?3"], "value": [r"^(A3144|A3141|SS441|SS443|SS49E|SS495|US1881|AH3144|OH\d+|A1324|DRV5053|AH180|HAL\d+)"]},
   [("1", "VCC"), ("2", "GND"), ("3", "OUT")], "TO-92S Hall sensors: 1 VCC, 2 GND, 3 OUT (flat face toward you)")
pk("lm35_to92", "asensor", "temp", {"package": [r"TO-?92"], "value": [r"^(LM35|TMP36|TMP37|LM34|LM50)"]}, [("1", "VCC"), ("2", "OUT"), ("3", "GND")], "LM35 / TMP36 TO-92: 1 +VS, 2 VOUT, 3 GND")
pk("mcp9700_to92", "asensor", "temp", {"package": [r"TO-?92", r"SOT-?23"], "value": [r"^(MCP970[01])"]}, [("1", "VCC"), ("2", "OUT"), ("3", "GND")], "MCP9700: 1 VDD, 2 VOUT, 3 GND (TO-92 and SOT-23)")
pk("ds18b20_to92", "chip", "generic", {"package": [r"TO-?92"], "value": [r"^(DS18B20|DS18S20|DS1822)"]}, [("1", "GND"), ("2", "DQ"), ("3", "VDD")], "1-Wire sensor placeholder: pinout 'GND:b DQ:r VDD:t'")
pk("tsop_irrx", "irrx", None, {"value": [r"^(TSOP\d+|VS1838|HS0038|IRM-?\d+|TSSP\d+)"]}, [("1", "OUT"), ("2", "GND"), ("3", "VS")], "TSOP382xx / VS1838B: 1 OUT, 2 GND, 3 VS (TSOP48xx / some IRM: 1 OUT, 2 VS, 3 GND: verify)", "verify")
pk("ws2812b_5050", "ws2812", "ws2812b", {"package": [r"5050|LED-?SMD.*4P|PLCC-?4"], "value": [r"^(WS2812|SK6812|WS2813|APA106)"]}, [("1", "VDD"), ("2", "DOUT"), ("3", "GND"), ("4", "DIN")], "WS2812B 5050 4-pin")
pk("ttp223_sot23_6", "touch", "ttp223", {"package": [r"SOT-?23-?6"], "value": [r"^TTP223"]}, [("1", "Q"), ("2", "VSS"), ("3", "I"), ("4", "AHLB"), ("5", "VDD"), ("6", "TOG")])
pk("acs712_soic8", "isense_hall", None, {"package": [r"SOIC-?8|SOP-?8"], "value": [r"^(ACS712|ACS723|ACS724|CC6900|CH701)"]},
   [("1", "ip+"), ("2", "ip+"), ("3", "ip" + M), ("4", "ip" + M), ("5", "gnd"), ("6", "filt"), ("7", "out"), ("8", "vcc")], "pins 1-2 and 3-4 are the current path (merge)")

# --- logic, interface
for code in ["00", "02", "04", "08", "14", "32", "86", "125", "74", "138", "151", "157", "161", "164", "165", "244", "245", "573", "574", "595", "123"]:
    pk(f"74xx{code}", "logic", code, {"value": [rf"^(SN)?74(HC|HCT|LS|AHC|AHCT|LVC|ALS|F|AC|ACT|ABT|VHC)?{code}[A-Z]*"]}, [("*", "pin k = logic pin k")],
       "pins follow DEVICES_EXT.md 'Logic package pin orders' 1:1 (DIP / SOIC / TSSOP); family from the letters (HC, HCT, LVC, LS…)")
for code in ["4017", "4040", "4060", "4511"]:
    pk(f"cd{code}", "logic", code, {"value": [rf"^(CD|HEF|MC1|HCF)?{code}[A-Z]*", rf"^74HC{code}"]}, [("*", "pin k = logic pin k")], "family cd4000 (74HC4017 / 4040 / 4060: family hc)")
pk("4051_16", "amux", "1x8", {"value": [r"^(CD|HEF|MC1)?4051|^74(HC|HCT|LV)4051"]},
   [("1", "Y4"), ("2", "Y6"), ("3", "Z"), ("4", "Y7"), ("5", "Y5"), ("6", "EN"), ("7", "VEE"), ("8", "VSS"), ("9", "S2"), ("10", "S1"), ("11", "S0"), ("12", "Y3"),
    ("13", "Y0"), ("14", "Y1"), ("15", "Y2"), ("16", "VDD")], "CD4051 / 74HC4051 (INH / E on 6, active high inhibit = our EN active-low)")
pk("4052_16", "amux", "2x4", {"value": [r"^(CD|HEF)?4052|^74(HC|HCT)4052"]},
   [("1", "Y0"), ("2", "Y2"), ("3", "Y"), ("4", "Y3"), ("5", "Y1"), ("6", "EN"), ("7", "VEE"), ("8", "VSS"), ("9", "S1"), ("10", "S0"), ("11", "X3"), ("12", "X0"),
    ("13", "X"), ("14", "X1"), ("15", "X2"), ("16", "VDD")])
pk("4053_16", "amux", "3x2", {"value": [r"^(CD|HEF)?4053|^74(HC|HCT)4053"]},
   [("1", "Y1"), ("2", "Y0"), ("3", "Z1"), ("4", "Z"), ("5", "Z0"), ("6", "EN"), ("7", "VEE"), ("8", "VSS"), ("9", "S2"), ("10", "S1"), ("11", "S0"), ("12", "X0"),
    ("13", "X1"), ("14", "X"), ("15", "Y"), ("16", "VDD")], "selects: A (11) → X, B (10) → Y, C (9) → Z")
pk("4066_14", "amux", "spst_quad", {"value": [r"^(CD|HEF)?4066|^74(HC|HCT|LV)4066|^(CD|HEF)?4016"]},
   [("1", "Y0"), ("2", "Z0"), ("3", "Z1"), ("4", "Y1"), ("5", "C1"), ("6", "C2"), ("7", "VSS"), ("8", "Y2"), ("9", "Z2"), ("10", "Z3"), ("11", "Y3"),
    ("12", "C3"), ("13", "C0"), ("14", "VDD")])
pk("4067_24", "amux", "1x16", {"value": [r"^(CD|HEF)?4067|^74(HC|HCT)4067"]},
   [("1", "Z"), ("2", "Y7"), ("3", "Y6"), ("4", "Y5"), ("5", "Y4"), ("6", "Y3"), ("7", "Y2"), ("8", "Y1"), ("9", "Y0"), ("10", "S0"), ("11", "S1"), ("12", "VSS"),
    ("13", "S3"), ("14", "S2"), ("15", "EN"), ("16", "Y15"), ("17", "Y14"), ("18", "Y13"), ("19", "Y12"), ("20", "Y11"), ("21", "Y10"), ("22", "Y9"), ("23", "Y8"), ("24", "VDD")], "", "verify")
pk("uln2003_16", "darr", "uln2003", {"value": [r"^(ULN2003|ULQ2003|MC1413|TD62003)"]}, [("*", "pin k = darr pin k")], "ULN2003: 1-7 IN, 8 GND, 9 COM, 10-16 OUT7…OUT1")
pk("uln2803_18", "darr", "uln2803", {"value": [r"^(ULN2803|ULN2804|TD62083)"]}, [("*", "pin k = darr pin k")])
pk("max485_8", "rs485", None, {"value": [r"^(MAX485|MAX3485|SP3485|SP485|SN75176|ST485|THVD14\d\d|MAX13487|SN65HVD7\d)"]}, [("*", "pin k = rs485 pin k")], "RO, nRE, DE, DI, GND, A, B, VCC")
pk("tja1050_8", "can", "5v", {"value": [r"^(TJA1050|TJA1040|MCP2551|MCP2561|TJA1051|SIT1050)"]}, [("*", "pin k = can pin k")], "TXD, GND, VCC, RXD, VREF/NC, CANL, CANH, S")
pk("sn65hvd230_8", "can", "3v3", {"value": [r"^(SN65HVD23[0-2]|VP23[0-2])"]}, [("*", "pin k = can pin k")])
pk("max232_16", "rs232", "max232", {"value": [r"^(MAX232|ICL232|ST232|SP232|HIN232)"]}, [("*", "pin k = rs232 pin k")])
pk("max3232_16", "rs232", "max3232", {"value": [r"^(MAX3232|SP3232|ST3232|MAX202|MAX3222)"]}, [("*", "pin k = rs232 pin k")])
pk("ch340c_16", "chip", "usb_uart", {"value": [r"^CH340[CEK]?$"]}, [("*", "pin k = chip:usb_uart pin k")], "CH340G has XI / XO on 7 / 8 (crystal) instead of NC")
pk("24cxx_8", "chip", "eeprom", {"value": [r"^(AT24C|24LC|24AA|M24C|BL24C|FT24C|CAT24C)"]}, [("*", "pin k = chip:eeprom pin k")])
pk("w25qxx_8", "chip", "spi_flash", {"value": [r"^(W25Q|W25X|GD25Q|MX25L|AT25|IS25|XM25|ZB25|P25Q|BY25)"]}, [("*", "pin k = chip:spi_flash pin k")])
pk("ds3231_16", "chip", "rtc", {"value": [r"^(DS3231)"]}, [], "SOIC-16 has NC pins: map by NAME (32kHz, VCC, INT/SQW, RST, GND, VBAT, SDA, SCL)", "verify")
pk("txs0108_20", "lvlshift", "txs8", {"value": [r"^(TXS0108|TXB0108)"]}, [], "map by NAME (A1…A8, B1…B8, VCCA, VCCB, OE, GND); package order interleaves A pins with VCCA", "verify")
pk("lvc1t45_6", "lvlshift", "1t45", {"value": [r"^(SN)?74(LVC|AVC|AXC)1T45"]}, [("*", "pin k = lvlshift:1t45 pin k")])
pk("lvc2t45_8", "lvlshift", "2t45", {"value": [r"^(SN)?74(LVC|AVC|AXC)2T45"]}, [("*", "pin k = lvlshift:2t45 pin k")])
pk("x9c103_8", "digipot", "updown", {"value": [r"^X9C\d{3}"]}, [("*", "pin k = digipot:updown pin k")])
pk("mcp41x1_8", "digipot", "spi", {"value": [r"^(MCP41[0-9]1|MCP413\d)"]}, [("*", "pin k = digipot:spi pin k")], "MCP41010 (SOIC-8) has a different order: map by NAME", "verify")
pk("ne556_14", "timer556", None, {"value": [r"^(NE556|LM556|TLC556|ICM7556)"]}, [("*", "pin k = timer556 pin k")])
pk("lm386_8", "audioamp", "lm386", {"value": [r"^(LM386|NS8002?|LM386M)"]}, [("*", "pin k = audioamp:lm386 pin k")])
pk("atmega328p_tqfp32", "mcu", "atmega328p_tqfp32", {"value": [r"^ATMEGA(328|168|88|48)P?(B)?-?(AU|MU|AN)"]}, [("*", "pin k = mcu preset pin k")], "QFN-32 (-MU) has the same numbering")
pk("attiny85_dip8", "mcu", "attiny85_dip8", {"value": [r"^ATTINY(25|45|85)"]}, [("*", "pin k = mcu preset pin k")], "SOIC-8 same numbering")
pk("stm32f103c8_lqfp48", "mcu", "stm32f103c8_lqfp48", {"value": [r"^(STM32F103C[468B]|GD32F103C|CKS32F103C|APM32F103C|STM32F030C|STM32F072C)"]}, [("*", "pin k = mcu preset pin k")],
   "other STM32 C-package (LQFP-48) parts share most positions but differ in power / PF pins: verify", "verify")

# --- electromechanical
pk("srd_relay", "relay", "spdt", {"value": [r"^(SRD-\d+VDC-SL-C|JQC-3F|HK3FF|SRD)"]}, [],
   "Songle SRD / JQC-3F (5 pins): two coil pins on the narrow side, COM in the middle of the other side, NO and NC at the far end. "
   "EasyEDA / LCSC symbols number them 1 COM, 2 coil, 3 NO, 4 NC, 5 coil in most libraries, KiCad SANYOU_SRD uses 1 coil, 2 COM, 3 NC, 4 NO, 5 coil: map by NAME", "verify")
pk("hf46f_g5nb", "relay", "spst_no", {"value": [r"^(HF46F|G5NB|G6M|HF49FD)"]}, [("1", "coil+"), ("2", "coil" + M), ("3", "no"), ("4", "com")], "slim 4-pin SPST-NO power relays: coil 1-2, contact 3-4 (check polarity marks)", "verify")
pk("hk4100f", "relay", "spdt", {"value": [r"^(HK4100F|HK19F|HFD4)"]}, [("1", "coil+"), ("2", "com"), ("3", "nc"), ("4", "no"), ("5", "no"), ("6", "coil" + M)], "HK4100F 6-pin", "verify")
pk("g5v2_hfd2_dpdt", "relay", "dpdt", {"value": [r"^(G5V-2|HFD2|TQ2|EC2|G6K-2|IM0\d|HFD4)"]},
   [("1", "coil+"), ("16", "coil" + M), ("4", "com1"), ("6", "no1"), ("8", "nc1"), ("13", "com2"), ("11", "no2"), ("9", "nc2")],
   "DIP-16-style DPDT signal relays (G5V-2, HFD2, TQ2): coil 1 / 16, poles on 4/6/8 and 13/11/9 (NC / NO naming flips between vendors: map by NAME)", "verify")
pk("hfd2_latch_l2", "relay_latch", "dual_coil_2p", {"value": [r"^(HFD2/\d+-[SM]-L2|TQ2-L2|G6KU-2|EC2-.*-L2)"]},
   [("1", "set+"), ("2", "set" + M), ("16", "reset+"), ("15", "reset" + M)], "2-coil latching DPDT (-L2): coil pins as listed; contacts as g5v2_hfd2_dpdt; single-coil (-L) variants → single_coil_2p", "verify")
pk("tact_4pin", "sw", "tact4", {"package": [r"SW[-_]?(TS|SMD)?.*(6X6|6\.0X6\.0|3X6|5\.2X5\.2|12X12|4X4|TS-?1187|TS-?1088|KMR|TL3342)", r"TS-?1187|TS-?665|KAN0\d|SKQG|EVQ"]},
   [("1", "a1"), ("2", "a2"), ("3", "b1"), ("4", "b2")],
   "4-pin tactile switches: pins on the same long side are joined internally. Most LCSC symbols number them 1-2 (joined) and 3-4 (joined); KiCad footprints number pads 1, 1, 2, 2. Map: equal numbers / joined pairs → a / b", "verify")
pk("ec11_encoder", "encoder", "5pin", {"value": [r"^(EC11|EC12|PEC11|EC16|RE11|PEC12)"]}, [("A", "A"), ("C", "C"), ("B", "B"), ("D", "S1"), ("E", "S2")], "EC11: three pins A, C (common), B on one side, switch D / E on the other")
pk("dip_switch", "sw", "dip4", {"symbol": [r"SW_DIP_x0?(\d+)", r"DIP.?SW"]}, [("*", "pin k (left) = com_k, pin 2n+1−k (right) = a_k")], "n positions → variant dip<n>")

# --- connectors
pk("usb_c_16", "conn", "usb_c", {"symbol": [r"USB_C_Receptacle(_USB2\.0)?", r"TYPE-?C"], "value": [r"TYPE-?C|USB-?C|USB4105|USB4110|TYPEC"]},
   [("A1", "GND"), ("A12", "GND"), ("B1", "GND"), ("B12", "GND"), ("A4", "VBUS"), ("A9", "VBUS"), ("B4", "VBUS"), ("B9", "VBUS"), ("A5", "CC1"), ("B5", "CC2"),
    ("A6", "D+"), ("B6", "D+"), ("A7", "D-"), ("B7", "D-"), ("A8", "SBU1"), ("B8", "SBU2"), ("S1", "SHIELD")],
   "multiple physical pins per signal merge onto one conn pin (they are joined on any sane board anyway); 6-pin power-only USB-C: VBUS, GND, CC1, CC2")
pk("micro_usb_5", "conn", "usb_micro", {"symbol": [r"USB_Micro-?B", r"MICRO-?USB"], "value": [r"MICRO-?USB|USB-?MICRO|U254|MK5P"]},
   [("1", "VBUS"), ("2", "D-"), ("3", "D+"), ("4", "ID"), ("5", "GND"), ("6", "SHIELD")], "shell pins (6…) → SHIELD")
pk("usb_a", "conn", "usb_a", {"symbol": [r"USB_A"], "value": [r"USB-?A|AF\d"]}, [("1", "VBUS"), ("2", "D-"), ("3", "D+"), ("4", "GND"), ("5", "SHIELD")])
pk("barrel_jack", "conn", "barrel", {"symbol": [r"Barrel_Jack.*"], "value": [r"DC-?00\d|DC-?0\d\dB?|PJ-?0\d\d"]}, [("1", "TIP"), ("2", "SLEEVE"), ("3", "SW")], "KiCad Barrel_Jack: 1 tip (centre pin), 2 sleeve, 3 switch", "verify")
pk("audio_jack_3_5", "conn", "trs_sw", {"value": [r"PJ-?3\d\d|PJ-?3[0-9]{2}|SJ-?3\d+|AUDIO.?JACK"]}, [], "3.5 mm jacks: numbering differs per vendor; names T / R / S (tip, ring, sleeve) and TN / RN (switches): map by NAME", "verify")
pk("rj45", "conn", "rj45", {"symbol": [r"RJ45"], "value": [r"RJ45|HR911105|HY911105"]}, [("*", "pin k = conn pin k (1…8), shield → SHIELD")], "MagJacks with LEDs / magnetics: chip placeholder or conn + xfmr_multi")
pk("microsd", "conn", "microsd", {"symbol": [r"Micro_SD_Card.*"], "value": [r"TF-?\d+|MICRO-?SD|TF CARD|112J-TDAR|DM3"]},
   [("1", "DAT2"), ("2", "DAT3"), ("3", "CMD"), ("4", "VDD"), ("5", "CLK"), ("6", "VSS"), ("7", "DAT0"), ("8", "DAT1"), ("9", "CD"), ("10", "SHIELD")], "card-detect numbering varies", "verify")
pk("header_1xN", "conn", "1xN", {"symbol": [r"Conn_01x(\d+)", r"Header_?1x(\d+)"], "package": [r"PinHeader_1x(\d+)", r"PinSocket_1x(\d+)", r"JST_.*_1x(\d+)", r"TerminalBlock.*_1x(\d+)", r"(HDR|PZ254|PH|XH|ZH|SH|GH)-?.*1X(\d+)"]},
   [("*", "pin k = conn pin k")], "n from the symbol / footprint name")
pk("header_2xN", "conn", "2xN", {"symbol": [r"Conn_02x(\d+)(_Odd_Even|_Counter_Clockwise|_Top_Bottom)?"], "package": [r"PinHeader_2x(\d+)", r"IDC-?Header_2x(\d+)", r"Box.?Header.*2X(\d+)"]},
   [("*", "pin k = conn pin k (Odd_Even numbering)")], "Counter_Clockwise / Top_Bottom numbering: renumber to odd / even")
pk("test_point", "tp", "pad", {"symbol": [r"TestPoint.*"], "package": [r"TestPoint.*", r"TP\d*"]}, [("1", "tp")])
pk("mounting_hole", "mhole", "np", {"symbol": [r"MountingHole(_Pad)?"]}, [("1", "mh")], "MountingHole_Pad (1 pin) → mhole:pad; MountingHole (no pin) → mhole:np")
pk("fiducial", "fiducial", "global", {"symbol": [r"Fiducial"]}, [])
pk("net_tie", "net_tie", "2", {"symbol": [r"NetTie_(\d)"]}, [("1", "a"), ("2", "b"), ("3", "c")])
pk("solder_jumper", "jumper", "open", {"symbol": [r"SolderJumper_(2|3)_(Open|Bridged)"]}, [("1", "a"), ("2", "b")], "SolderJumper_3_*: 1 a, 2 c (centre), 3 b; _Bridged → closed")


# ------------------------------------------------------------------ outputs
def build_json():
    roles = OrderedDict((t, OrderedDict((k, v) for k, v in r.items())) for t, r in ROLES.items())
    return OrderedDict([
        ("pinouts", 1),
        ("generated_by", "parts/templates/ext/_src/build_pinouts.py"),
        ("doc", "docs/PINOUTS.md"),
        ("conventions", OrderedDict([
            ("match", "regexes are case-insensitive; package / footprint / symbol / value patterns are searched (re.search), role patterns are full matches after normalisation"),
            ("pin_ref", "'$k' = the k-th letter of the first capture group that spells the order (Device:Q_NPN_BCE); 'U:role' = unit U (A, B, C, D) of a multi-unit part; '*' = pin k maps to our pin k"),
            ("minus", "our analog pin names use U+2212 MINUS SIGN (in−, v−, coil−); logic / IC-box names are ASCII"),
            ("units", "multi-unit parts (dual / quad op-amps, gates) import as one part per unit; shared supply pins go to every unit"),
            ("unmapped", "pins mapped to 'nc' are left unconnected; any other unmapped pin falls back to name-based roles, then to subckt"),
        ])),
        ("normalise", [OrderedDict([("what", a), ("regex", b), ("note", c)]) for a, b, c in NORMALISE]),
        ("supply_names", SUPPLY),
        ("ground_names", GROUND),
        ("roles", roles),
        ("detect", [OrderedDict([("type", t), ("variant", v), ("requires", req), ("hint", h), ("note", n)]) for t, v, req, h, n in DETECT]),
        ("packages", PK),
    ])


def build_md():
    o = ["# Pinouts for importers (KiCad, EasyEDA / LCSC)", "",
         "How library symbols number and name pins, and how each maps onto our pin names (docs/DEVICES.md, docs/DEVICES_EXT.md). "
         "Machine-readable twin: `ui/public/catalog/pinouts.json` (same data; generated together by `python parts/templates/ext/_src/build_pinouts.py`).", "",
         "## 1. Mapping strategy (in this order)", "",
         "1. **Package table** (§4): if the part value / LCSC part number and the package match a row, use its pin-number → our-pin table. Rows marked *verify* differ between vendors or libraries: confirm with step 2 and prefer names when they disagree.",
         "2. **Pin names** (§3): normalise each pin name (§2) and match it against the role patterns of the target type. This is the most reliable source for EasyEDA / LCSC symbols, which almost always name pins (G / D / S, B / C / E, A / K, IN+ / IN−, COM / NO / NC, S0 / EN…).",
         "3. **Function detection** (§3.2): when the target type is unknown, the set of matched roles picks it (e.g. {G, D, S} → MOSFET, {COIL, COM, NO} → relay), refined by the symbol / value / library hints.",
         "4. **KiCad generic symbols** (§4.1) carry the order in the symbol name (Device:Q_NPN_BCE, Device:Q_NMOS_GSD): pin k = k-th letter.",
         "5. Nothing matched: import as `subckt` (pinout from the symbol) with a warning, never guess silently.", "",
         "Multi-unit parts (LM358 A/B, 74HC00 A–D) import as **one part per unit**; shared supply pins (V+, V−, VCC, GND) go to every unit. KiCad hides power pins in the power unit; EasyEDA usually draws the whole package as one box (then use the `logic` / package-order types: their pin k is package pin k).", "",
         "## 2. Name normalisation", "",
         "| step | pattern | note |", "|---|---|---|"]
    for a, b, c in NORMALISE:
        o.append(f"| {a} | `{b}` | {c} |")
    o += ["", "Supply names (any IC): " + ", ".join(f"`{x}`" for x in SUPPLY) + ". Ground names: " + ", ".join(f"`{x}`" for x in GROUND) + ".", "",
          "## 3. Role patterns per target type", "",
          "Full-match regexes (case-insensitive) on the normalised pin name; the first role that matches wins. Our pin names are the role names.", "",
          "| type | our pin ← accepted names |", "|---|---|"]
    for t, r in ROLES.items():
        o.append(f"| `{t}` | " + "; ".join(f"**{k}** ← `{' | '.join(v)}`" for k, v in r.items()) + " |")
    o += ["", "### 3.2 Function detection from the matched roles", "",
          "| detected type | variant | required roles | name hint (symbol / value / lib) | note |", "|---|---|---|---|---|"]
    for t, v, req, h, n in DETECT:
        o.append(f"| `{t}` | {v or '–'} | {', '.join(req)} | `{h}` | {n} |")
    o += ["", "Typical pin-name sets: diode / LED **A, K** (KiCad also 1 = K); BJT **B, C, E**; MOSFET **G, D, S**; op-amp **IN+ / IN− / OUT / V+ / V−** "
          "(dual: 1IN+ or IN+A, OUTA / OUT1); regulators **VIN / VOUT / GND / EN / ADJ / FB / SW / BST / PG**; relays **COIL / A1 A2 / + −, COM, NO, NC** (per pole COM1, NO1…; IEC numbers 11 / 12 / 14 = COM / NC / NO, A1 / A2 = coil); switches **COM / NO / NC** or 1 / 2 / 3; "
          "analog muxes **S0…S3 (or A, B, C), EN / INH, Y0…Yn (or CH0…), Z / COM, VDD, VSS, VEE**; optocouplers **A, K, C, E, B, MT1 / MT2, VCC, VO, VE, GND**; crystals **XTAL1 / XTAL2, GND / CASE**.", "",
          "## 4. Package and part tables", "",
          "Pin numbers as printed on the package / used by the footprint pads. `U:role` = unit U of a multi-unit part. Rows marked *verify* are not consistent across vendors: map by name first.", ""]
    groups = OrderedDict([("4.1 KiCad generic symbols", lambda p: p["id"].startswith("kicad_")),
                          ("4.2 Discrete semiconductors", lambda p: p["type"] in ("nmos", "npn", "igbt", "diode", "diode2", "bridge", "vref") and not p["id"].startswith(("kicad_", "fs8205"))),
                          ("4.3 Op-amps and comparators", lambda p: p["type"] in ("opamp", "comparator") and not p["id"].startswith("kicad_")),
                          ("4.4 Regulators, converters, chargers, battery protection", lambda p: p["type"] in ("ldo", "buckic", "boostic", "charger", "batprot") or p["id"].startswith("fs8205")),
                          ("4.5 Timing", lambda p: p["type"] in ("timer555", "xtal", "xo", "resonator") and not p["id"].startswith("kicad_")),
                          ("4.6 Optoelectronics and sensors", lambda p: p["type"] in ("opto", "hall", "asensor", "irrx", "ws2812", "touch", "isense_hall") or p["id"].startswith("ds18b20")),
                          ("4.7 Logic, interface, mixed-signal, MCUs", lambda p: p["type"] in ("logic", "amux", "darr", "rs485", "can", "rs232", "lvlshift", "digipot", "timer556", "audioamp", "mcu") or (p["type"] == "chip" and not p["id"].startswith("ds18b20"))),
                          ("4.8 Relays, switches, encoders", lambda p: p["type"] in ("relay", "relay_latch", "sw", "encoder") and not p["id"].startswith("kicad_")),
                          ("4.9 Connectors and board items", lambda p: p["type"] in ("conn", "tp", "mhole", "fiducial", "net_tie", "jumper"))])
    used = set()
    for title, pred in groups.items():
        rows = [p for p in PK if pred(p) and p["id"] not in used]
        if not rows:
            continue
        o += [f"### {title}", "", "| id | matches (value / package / symbol) | our type | pin number → our pin | confidence | note |", "|---|---|---|---|---|---|"]
        for p in rows:
            used.add(p["id"])
            m = "; ".join(f"{k}: `{' | '.join(str(x) for x in v)}`" for k, v in p["match"].items())
            pins = ", ".join(f"{k} {v}" for k, v in p["pins"].items()) if p["pins"] else "by name"
            tv = f"`{p['type']}`" + (f" `{p['variant']}`" if p["variant"] else "")
            o.append(f"| {p['id']} | {m} | {tv} | {pins} | {p['confidence']} | {p['note']} |")
        o.append("")
    left = [p for p in PK if p["id"] not in used]
    assert not left, [p["id"] for p in left]
    o += ["## 5. Stepper and servo wiring (cables, not packages)", "",
          "- **28BYJ-48** (5 wire, `stepper:unipolar5`): red = com, orange = a1, yellow = b1, pink = a2, blue = b2 (coil A = orange / pink, coil B = yellow / blue). ULN2003 boards drive IN1…IN4 → orange, yellow, pink, blue.",
          "- **NEMA 17 bipolar** (`stepper:bipolar`): find the pairs by resistance (a few Ω within a pair). Common colours: black / green = A+ / A−, red / blue = B+ / B− (varies by maker: verify).",
          "- **RC servo** (`servo`): brown / black = gnd, red = vcc, orange / yellow / white = sig. 3-pin headers are usually S, +, − (JR / Futaba order).",
          "- **A4988 / DRV8825 modules** (`stepdrv`): left row EN, MS1, MS2, MS3, RST, SLP, STEP, DIR; right row VMOT, GND, 2B, 2A, 1A, 1B, VDD, GND (two GND pins merge). VREF is the trimmer wiper (test pad).",
          "- **HC-SR04** (`ultrasonic`): VCC, TRIG, ECHO, GND. **HC-SR501** (`pir`): VCC, OUT, GND.", ""]
    return "\n".join(o) + "\n"


def main():
    js = build_json()
    with open(os.path.join(ROOT, "ui", "public", "catalog", "pinouts.json"), "w", encoding="utf-8", newline="\n") as fh:
        json.dump(js, fh, ensure_ascii=False, indent=1)
        fh.write("\n")
    with open(os.path.join(ROOT, "docs", "PINOUTS.md"), "w", encoding="utf-8", newline="\n") as fh:
        fh.write(build_md())
    print(f"{len(ROLES)} role tables, {len(DETECT)} detection rules, {len(PK)} package rows")


if __name__ == "__main__":
    main()
