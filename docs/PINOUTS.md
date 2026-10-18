# Pinouts for importers (KiCad, EasyEDA / LCSC)

How library symbols number and name pins, and how each maps onto our pin names (docs/DEVICES.md, docs/DEVICES_EXT.md). Machine-readable twin: `ui/public/catalog/pinouts.json` (same data; generated together by `python parts/templates/ext/_src/build_pinouts.py`).

## 1. Mapping strategy (in this order)

1. **Package table** (§4): if the part value / LCSC part number and the package match a row, use its pin-number → our-pin table. Rows marked *verify* differ between vendors or libraries: confirm with step 2 and prefer names when they disagree.
2. **Pin names** (§3): normalise each pin name (§2) and match it against the role patterns of the target type. This is the most reliable source for EasyEDA / LCSC symbols, which almost always name pins (G / D / S, B / C / E, A / K, IN+ / IN−, COM / NO / NC, S0 / EN…).
3. **Function detection** (§3.2): when the target type is unknown, the set of matched roles picks it (e.g. {G, D, S} → MOSFET, {COIL, COM, NO} → relay), refined by the symbol / value / library hints.
4. **KiCad generic symbols** (§4.1) carry the order in the symbol name (Device:Q_NPN_BCE, Device:Q_NMOS_GSD): pin k = k-th letter.
5. Nothing matched: import as `subckt` (pinout from the symbol) with a warning, never guess silently.

Multi-unit parts (LM358 A/B, 74HC00 A–D) import as **one part per unit**; shared supply pins (V+, V−, VCC, GND) go to every unit. KiCad hides power pins in the power unit; EasyEDA usually draws the whole package as one box (then use the `logic` / package-order types: their pin k is package pin k).

## 2. Name normalisation

| step | pattern | note |
|---|---|---|
| active-low markers | `^[~/!#]|^n(?=[A-Z]{2})|_?n$|_b$|\{slash\}` | removed for matching; the 'n' prefix is kept in our logic pin names |
| unit prefix | `^([1-4]|[A-D])(?=(in|out|[+-]|y|a|b|q|d)\b)` | 1IN+, AIN-, 2OUT: the unit number / letter is the unit index |
| unit suffix | `(?<=[a-z+-])([A-D]|[1-4])$` | IN+A, OUTB, IN-1: unit letter / digit at the end |
| unicode minus | `−` | treated as '-' |
| KiCad hidden '~' name | `^~$` | unnamed pin: use the pin number and the package table |

Supply names (any IC): `^(v?cc|v?dd|vdd[a-z0-9_]*|vcc[a-z0-9_]*|avdd|dvdd|iovdd|vbat|vin|v\+|vs|vbus|3v3|5v|\+3\.3v|\+5v|vio)$`. Ground names: `^(gnd|vss|agnd|dgnd|pgnd|gnd\d*|vss\d*|ep|epad|pad|thermal pad|v-|0v)$`.

## 3. Role patterns per target type

Full-match regexes (case-insensitive) on the normalised pin name; the first role that matches wins. Our pin names are the role names.

| type | our pin ← accepted names |
|---|---|
| `diode` | **anode** ← `^(a|an|anode|\+|p)$`; **cathode** ← `^(k|c|ka|cathode|kathode|-|n)$` |
| `led` | **anode** ← `^(a|an|anode|\+)$`; **cathode** ← `^(k|c|cathode|-)$` |
| `npn` | **c** ← `^(c|col|collector)$`; **b** ← `^(b|base)$`; **e** ← `^(e|emi|emitter)$` |
| `pnp` | **c** ← `^(c|col|collector)$`; **b** ← `^(b|base)$`; **e** ← `^(e|emi|emitter)$` |
| `nmos` | **d** ← `^(d|drain)$`; **g** ← `^(g|gate)$`; **s** ← `^(s|source)$`; **b** ← `^(b|bulk|sub|substrate)$` |
| `pmos` | **d** ← `^(d|drain)$`; **g** ← `^(g|gate)$`; **s** ← `^(s|source)$`; **b** ← `^(b|bulk|sub|substrate)$` |
| `njf` | **d** ← `^(d|drain)$`; **g** ← `^(g|gate)$`; **s** ← `^(s|source)$` |
| `igbt` | **c** ← `^(c|collector)$`; **g** ← `^(g|gate)$`; **e** ← `^(e|emitter)$` |
| `opamp` | **in+** ← `^(\+|in\+|\+in|inp|in_p|vin\+|\+vin|non.?inv)$`; **in−** ← `^(-|in-|-in|inn|in_n|vin-|-vin|inv)$`; **out** ← `^(out|o|vout|vo|output)$`; **v+** ← `^(v\+|vcc|vdd|vs\+|\+vs|v_pos|vcc\+|\+v|ec\+)$`; **v−** ← `^(v-|vee|vss|vs-|-vs|gnd|v_neg|\-v)$`; **null1** ← `^(null|n1|null1|offset ?null ?1|bal1|os1)$`; **null2** ← `^(n2|null2|offset ?null ?2|bal2|os2)$`; **en** ← `^(en|shdn|sd|~shdn|nshdn|enable)$` |
| `comparator` | **in+** ← `^(\+|in\+|\+in|inp|vin\+)$`; **in−** ← `^(-|in-|-in|inn|vin-)$`; **out** ← `^(out|o|vout)$`; **v+** ← `^(v\+|vcc|vdd|vs\+)$`; **v−** ← `^(v-|vee|vss|gnd)$` |
| `vref` | **cathode** ← `^(k|c|cathode)$`; **anode** ← `^(a|anode)$`; **ref** ← `^(r|ref|reference|adj)$`; **out** ← `^(out|vout)$`; **gnd** ← `^(gnd|vss)$` |
| `timer555` | **GND** ← `^(gnd|vss)$`; **TRIG** ← `^(trig|tr|trigger|~trig)$`; **OUT** ← `^(out|q|output)$`; **RESET** ← `^(reset|r|rst|~reset|~r)$`; **CTRL** ← `^(ctrl|cv|cont|control|vc)$`; **THR** ← `^(thr|th|thres|threshold)$`; **DIS** ← `^(dis|disch|discharge|dc)$`; **VCC** ← `^(vcc|vdd|v\+)$` |
| `ldo` | **IN** ← `^(in|vin|vi|input|v_in)$`; **OUT** ← `^(out|vout|vo|output|v_out)$`; **GND** ← `^(gnd|vss|ground|ep)$`; **ADJ** ← `^(adj|fb|gnd/adj|adj/gnd)$`; **EN** ← `^(en|ce|on/off|~shdn|shdn|enable|inh)$`; **PG** ← `^(pg|pgood|power ?good|err|flag)$`; **NC** ← `^(nc|bp|byp|bypass|nr|nr/fb)$` |
| `buckic` | **VIN** ← `^(vin|in|vcc|pvin)$`; **SW** ← `^(sw|lx|ph|phase|out|output)$`; **GND** ← `^(gnd|pgnd|agnd|ep)$`; **FB** ← `^(fb|vfb|feedback|vsense)$`; **EN** ← `^(en|on/off|~on/off|run|shdn|ctrl)$`; **BST** ← `^(bst|boot|bs|cb|cbst)$`; **PG** ← `^(pg|pgood)$` |
| `boostic` | **SW** ← `^(sw|lx)$`; **GND** ← `^(gnd|pgnd|ep)$`; **FB** ← `^(fb|vfb)$`; **EN** ← `^(en|shdn|~shdn|ce)$`; **VIN** ← `^(vin|in|vcc)$`; **VOUT** ← `^(vout|out)$` |
| `relay` | **coil+** ← `^(coil\+|\+|a1|coil1|coil_1|1coil|co\+|l\+)$`; **coil−** ← `^(coil-|-|a2|coil2|coil_2|2coil|co-|l-)$`; **com** ← `^(com|c|common|p|11|com\d)$`; **no** ← `^(no|n\.?o\.?|m|14|no\d|nopen)$`; **nc** ← `^(nc|n\.?c\.?|b|12|nc\d|nclose)$` |
| `relay_latch` | **set+** ← `^(s\+|set\+|set|s)$`; **set−** ← `^(s-|set-)$`; **reset+** ← `^(r\+|reset\+|rst\+|reset|r)$`; **reset−** ← `^(r-|reset-|rst-)$`; **coil+** ← `^(coil\+|\+)$`; **coil−** ← `^(coil-|-)$`; **com** ← `^(com\d?)$`; **no** ← `^(no\d?)$`; **nc** ← `^(nc\d?)$` |
| `ssr` | **in+** ← `^(\+|in\+|a|anode|led\+|1)$`; **in−** ← `^(-|in-|k|cathode|led-|2)$`; **out1** ← `^(out1|d|~|ac1|load1|3|l1)$`; **out2** ← `^(out2|s|ac2|load2|4|l2)$` |
| `sw` | **com** ← `^(com|c|common|1|p)$`; **a** ← `^(a|no|2|1a|t1)$`; **b** ← `^(b|nc|3|1b|t2)$` |
| `encoder` | **A** ← `^(a|cha|ch_a|out_a|clk)$`; **C** ← `^(c|com|common|gnd)$`; **B** ← `^(b|chb|ch_b|out_b|dt)$`; **S1** ← `^(s1|sw|sw1|d|push)$`; **S2** ← `^(s2|sw2|e)$` |
| `amux` | **S0** ← `^(s0|a0|a|sel0|addr0)$`; **S1** ← `^(s1|a1|b|sel1|addr1)$`; **S2** ← `^(s2|a2|c|sel2|addr2)$`; **S3** ← `^(s3|a3|d|sel3)$`; **EN** ← `^(en|~en|ne|e|~e|inh|inhibit|~ena|oe|~oe)$`; **VDD** ← `^(vdd|vcc|v\+)$`; **VSS** ← `^(vss|gnd)$`; **VEE** ← `^(vee|v-)$`; **Z** ← `^(z|com|x|y|d|common|out/in|in/out|da)$`; **Y{n}** ← `^(y|ch|x|s|i|in)(\d+)$`; **NO** ← `^(no|no\d)$`; **NC** ← `^(nc|nc\d)$`; **COM** ← `^(com\d?)$`; **IN** ← `^(in\d?|ctrl|ctl|sel)$` |
| `opto` | **anode** ← `^(a|an|anode|\+|led\+)$`; **cathode** ← `^(k|c_led|cathode|-|led-)$`; **collector** ← `^(c|col|collector)$`; **emitter** ← `^(e|emi|emitter)$`; **base** ← `^(b|base)$`; **mt1** ← `^(mt1|t1|a1)$`; **mt2** ← `^(mt2|t2|a2)$`; **vcc** ← `^(vcc|vdd)$`; **out** ← `^(vo|out|vout)$`; **gnd** ← `^(gnd|vss)$`; **en** ← `^(ve|en|enable)$` |
| `xtal` | **x1** ← `^(1|x1|xtal1|xin|osc_?in|in|xi)$`; **x2** ← `^(3|2|x2|xtal2|xout|osc_?out|out|xo)$`; **case1** ← `^(gnd|case|shield)$`; **case2** ← `^(gnd2|case2)$` |
| `xo` | **EN** ← `^(en|oe|e/d|st|~st|tri|nc)$`; **GND** ← `^(gnd|vss)$`; **OUT** ← `^(out|output|clk|fout)$`; **VDD** ← `^(vdd|vcc|v\+)$`; **VC** ← `^(vc|vcon|ctrl)$` |
| `hall` | **VCC** ← `^(vcc|vdd|v\+|vs)$`; **GND** ← `^(gnd|vss)$`; **OUT** ← `^(out|vout|o|dout|q)$` |
| `asensor` | **VCC** ← `^(vcc|vdd|\+vs|vs|v\+)$`; **GND** ← `^(gnd|vss)$`; **OUT** ← `^(out|vout|vo|aout)$` |
| `conn` | **{n}** ← `^(\d+)$ | ^p(\d+)$ | ^pin ?(\d+)$` |

### 3.2 Function detection from the matched roles

| detected type | variant | required roles | name hint (symbol / value / lib) | note |
|---|---|---|---|---|
| `relay_latch` | dual_coil | set+, reset+, com | `latch|bistable|-l2|_l2` | two coil pairs |
| `relay_latch` | single_coil | coil+, com | `latch|bistable|-l1|_l1` | latching in name, one coil |
| `relay` | – | coil+, coil−, com | `relay|^k\d|srd|hk\d|hf\d|g5|g6|jqc` | variant from the count of no / nc / com |
| `ssr` | – | in+, in−, out1, out2 | `ssr|solid.?state|g3mb|aqy|photomos` |  |
| `opto` | transistor | anode, cathode, collector, emitter | `opto|pc817|el357|ltv|tlp|4n\d|cny|ps28` | add base → transistor_b |
| `opto` | triac | anode, cathode, mt1, mt2 | `moc30[0-2]` | MOC304x / 306x / 308x → triac_zc |
| `amux` | – | S0, Z | `405[123]|4067|4066|mux|adg|ts5a|cd74hc40|max4[0-9]{3}` | variant from channel count; 4066 → spst_quad |
| `timer555` | – | TRIG, THR, DIS | `555` | 556 → timer556 |
| `opamp` | – | in+, in−, out | `` | comparator when the symbol / lib says comparator (LM393, LM339, LM311) |
| `buckic` | – | SW, FB, VIN | `buck|step.?down|mp1584|lm2596|xl1509|tps54|mp23` | BST present → sync / async by datasheet |
| `boostic` | – | SW, FB | `boost|step.?up|mt3608|sx1308|xl6009|tps61` |  |
| `ldo` | – | IN, OUT | `ldo|117|78\d\d|79\d\d|lm317|xc6206|ht73|me6211|ap2112|rt9013` | variant from pins: ADJ → adj3, EN → en5, PG → en_pg |
| `nmos` | – | g, d, s | `` | pmos when the symbol / model says P-channel (Q_PMOS, PMOS, AO34xx, Si23x1...) |
| `npn` | – | b, c, e | `` | pnp when the symbol / model says PNP |
| `led` | – | anode, cathode | `led|ws2812` | 2 pins + LED in symbol / value / lib |
| `diode` | – | anode, cathode | `` | variant from symbol: D_Zener → zener, D_Schottky → schottky, D_TVS → tvs |
| `xtal` | – | x1, x2 | `crystal|xtal|^y\d|mhz|khz` | 4 pads → 4pin |
| `encoder` | – | A, B, C | `encoder|ec11|ec12|rotary_enc` | S1 / S2 → 5pin |
| `conn` | 1xN | {n} | `conn|header|pin_?header|jst|xh|ph|terminal|socket` | 2 rows → 2xN |

Typical pin-name sets: diode / LED **A, K** (KiCad also 1 = K); BJT **B, C, E**; MOSFET **G, D, S**; op-amp **IN+ / IN− / OUT / V+ / V−** (dual: 1IN+ or IN+A, OUTA / OUT1); regulators **VIN / VOUT / GND / EN / ADJ / FB / SW / BST / PG**; relays **COIL / A1 A2 / + −, COM, NO, NC** (per pole COM1, NO1…; IEC numbers 11 / 12 / 14 = COM / NC / NO, A1 / A2 = coil); switches **COM / NO / NC** or 1 / 2 / 3; analog muxes **S0…S3 (or A, B, C), EN / INH, Y0…Yn (or CH0…), Z / COM, VDD, VSS, VEE**; optocouplers **A, K, C, E, B, MT1 / MT2, VCC, VO, VE, GND**; crystals **XTAL1 / XTAL2, GND / CASE**.

## 4. Package and part tables

Pin numbers as printed on the package / used by the footprint pads. `U:role` = unit U of a multi-unit part. Rows marked *verify* are not consistent across vendors: map by name first.

### 4.1 KiCad generic symbols

| id | matches (value / package / symbol) | our type | pin number → our pin | confidence | note |
|---|---|---|---|---|---|
| kicad_Device_R | symbol: `^Device:R(_Small|_US)?$` | `res` | 1 a, 2 b | high |  |
| kicad_Device_C_Polarized | symbol: `^Device:C(P|_Polarized)(_Small|_US)?$` | `cap` `polarized` | 1 a, 2 b | high | pin 1 = + |
| kicad_Device_D | symbol: `^Device:D(_Small|_Zener.*|_Schottky.*|_TVS.*)?$` | `diode` | 1 cathode, 2 anode | high | KiCad Device:D family: pin 1 = K, pin 2 = A (footprint pad 1 = cathode band) |
| kicad_Device_LED | symbol: `^Device:LED(_Small)?$` | `led` | 1 cathode, 2 anode | high | pin 1 = K |
| kicad_Device_Q_xxx | symbol: `^Device:Q_(NPN|PNP)_([BCE]{3})$` | `npn` | 1 $1, 2 $2, 3 $3 | high | pin k = the k-th letter of the suffix (Q_NPN_BCE: 1 B, 2 C, 3 E); PNP → pnp |
| kicad_Device_Q_FET | symbol: `^Device:Q_(NMOS|PMOS|NJFET|PJFET)_([GDS]{3})$` | `nmos` | 1 $1, 2 $2, 3 $3 | high | pin k = k-th letter (Q_NMOS_GSD: 1 G, 2 S, 3 D); PMOS → pmos, NJFET → njf |
| kicad_Device_L | symbol: `^Device:L(_Small|_Core.*)?$` | `ind` | 1 a, 2 b | high |  |
| kicad_Device_Crystal | symbol: `^Device:Crystal(_Small)?$` | `xtal` `2pin` | 1 x1, 2 x2 | high |  |
| kicad_Device_Crystal_GND24 | symbol: `^Device:Crystal_GND24(_Small)?$` | `xtal` `4pin` | 1 x1, 2 case1, 3 x2, 4 case2 | high |  |
| kicad_Device_Crystal_GND23 | symbol: `^Device:Crystal_GND23(_Small)?$` | `xtal` `4pin` | 1 x1, 2 case1, 3 case2, 4 x2 | high |  |
| kicad_Device_R_Pot | symbol: `^Device:R_Potentiometer.*$` | `pot` | 1 a, 2 wiper, 3 b | high |  |
| kicad_Switch_SW_Push | symbol: `^Switch:SW_Push(_Dual)?$` | `sw` `push_no` | 1 com, 2 a | high | footprints have 4 pads numbered 1, 1, 2, 2 (pairs joined) |
| kicad_Switch_SW_SPDT | symbol: `^Switch:SW_SPDT$` | `sw` `spdt` | 1 a, 2 com, 3 b | high |  |
| kicad_Relay_SPDT | symbol: `^Relay:(SANYOU_SRD_Form_C|G5LE-1|HK19F|FINDER-40\.31|Relay_SPDT)$` | `relay` `spdt` | by name | verify | map by pin NAME (KiCad names the pins: coil pins by number, contacts 11 / 12 / 14 = com / nc / no, or COM / NC / NO); numbering differs per relay |

### 4.2 Discrete semiconductors

| id | matches (value / package / symbol) | our type | pin number → our pin | confidence | note |
|---|---|---|---|---|---|
| sot23_mosfet | package: `SOT-?23(-3)?$ | TO-236`; value: `^(2N7002|BSS138|BSS84|BSS123|AO34\d\d|SI23\d\d|DMG\d+|IRLML\d+|NTR\d+|PMV\d+|FDN\d+|WNM\d+|CJ23\d\d|SL23\d\d)` | `nmos` | 1 g, 2 s, 3 d | high | all common SOT-23 MOSFETs; P-channel parts (BSS84, AO3401/3407, SI2301/2305/2307, IRLML6402) → pmos |
| sot23_bjt | package: `SOT-?23(-3)?$`; value: `^(MMBT\d+|BC8[0-9]{2}|S8050|S8550|SS8050|SS8550|S9013|S9012|2SC1815|MMBTA\d+|BC846|BC856|BC817|BC807|2N3904|2N3906|PMBT\d+)` | `npn` | 1 b, 2 e, 3 c | high | SOT-23 BJTs: 1 B, 2 E, 3 C; PNP (MMBT3906, BC856, BC807, S8550, SS8550, S9012) → pnp |
| to92_bc547 | package: `TO-?92`; value: `^(BC5[4-6]\d|BC327|BC337|BC516|BC517)` | `npn` | 1 c, 2 b, 3 e | high | European BC5xx / BC3xx TO-92: C B E (PNP: BC557/558/559, BC327 → pnp) |
| to92_2n3904 | package: `TO-?92`; value: `^(2N3904|2N3906|2N2222|2N4401|2N4403|2N5551|2N5401|PN2222|MPSA\d\d)` | `npn` | 1 e, 2 b, 3 c | high | US 2N / PN / MPSA TO-92: E B C |
| to92_s8050 | package: `TO-?92`; value: `^(S8050|S8550|S9013|S9012|S9014|S9015|S9018|SS8050|SS8550|C945|A1015)` | `npn` | 1 e, 2 b, 3 c | verify | Chinese S80xx / S90xx TO-92: E B C (C945 / A1015: E C B in some datasheets: verify) |
| to92_2n7000 | package: `TO-?92`; value: `^(2N7000|BS170|BS250|VN2222)` | `nmos` | 1 s, 2 g, 3 d | verify | 2N7000 / BS170 TO-92: S G D (BS170: D G S per onsemi: verify) |
| to220_mosfet | package: `TO-?220 | TO-?263 | TO-?252 | D2?PAK | TO-?247 | TO-?262`; value: `^(IRF|IRL|IRFZ|IRLZ|STP|FQP|FDP|IPP|AOT|NCE|HY|CSD|SUD|IRFB|IRFP|IXF)` | `nmos` `power` | 1 g, 2 d, 3 s | high | power MOSFETs in TO-220 / D2PAK / DPAK / TO-247: G D S, tab = D; P-channel (IRF9xxx, FQP27P06) → pmos |
| to126_bjt | package: `TO-?126 | TO-?225`; value: `^(BD1[34]\d|D882|B772|2SD882|2SB772|MJE340|MJE350)` | `npn` | 1 e, 2 c, 3 b | high | TO-126 / TO-225 BJTs (BD135-BD140, D882, B772, MJE340 / 350): E C B, tab = C (the TO-220 order is B C E); PNP (BD136 / 138 / 140, B772, MJE350) → pnp |
| to220_bjt | package: `TO-?220 | SOT-?89 | TO-?252`; value: `^(TIP\d+|BD\d{3}|MJE\d+|2SD\d+|2SB\d+|D882|B772|13005|MJ\d+)` | `npn` | 1 b, 2 c, 3 e | high | TIP / BD / MJE power BJTs, SOT-89 (D882 / B772): B C E, tab = C; TIP12x Darlington → npn:darlington; PNP (TIP42, TIP127, BD140, B772) → pnp |
| to247_igbt | package: `TO-?247 | TO-?220 | TO-?3P`; value: `^(IKW|IGW|FGH|FGA|IRG|STGW|STGF|NGTB|IXG)` | `igbt` | 1 g, 2 c, 3 e | high | IGBTs: G C E, tab = C |
| sod_sma_diode | package: `SOD-?\d+ | SM[ABC]$ | DO-?2\d\d | DO-?41 | MELF | SMA[J]? | SMB[J]? | SOD-?323 | SOD-?523 | 0603|0805|1206` | `diode` | 1 cathode, 2 anode | high | two-pad diodes and TVS (SOD-123, SMA, SMB, DO-41...): pad 1 = cathode (band); bidirectional TVS (…CA) → diode:tvs_bi, pins symmetric |
| sot23_diode_single | package: `SOT-?23`; value: `^(BAT54|BAS16|BAS21|MMBD4148|BZX84|MMBZ|BAV21|SMBJ?)$|^BZX84` | `diode` | 1 anode, 2 nc, 3 cathode | verify | single diodes / Zeners in SOT-23: 1 A, 3 K, 2 NC (BZX84: 1 A, 3 K); pin 2 is unconnected |
| sot23_bav99 | package: `SOT-?23`; value: `^(BAV99|BAT54S|BAS40-04|BAR43S|MMBD4448S)` | `diode2` `series` | 1 a, 2 k, 3 mid | high | series pair: 1 A(D1), 2 K(D2), 3 common |
| sot23_bav70 | package: `SOT-?23`; value: `^(BAV70|BAT54C|BAS40-05|BAR43C)` | `diode2` `cc` | 1 a1, 2 a2, 3 k | high | common cathode: 1 A1, 2 A2, 3 K |
| sot23_baw56 | package: `SOT-?23`; value: `^(BAW56|BAT54A|BAS40-06)` | `diode2` `ca` | 1 k1, 2 k2, 3 a | high | common anode: 1 K1, 2 K2, 3 A |
| bridge_dbs | package: `DB[SF]? | MB[SF]? | ABS | KBP | GBU | KBJ | SOIC-4`; value: `^(DB10\d|MB\d+[SF]?|ABS\d+|KBP\d+|GBU\d+|KBJ\d+|DF\d+)` | `bridge` | + +, - −, ~ ac1, ~2 ac2 | verify | bridges are marked +, −, ~, ~: map by pin NAME (numbering differs between DB / MB / GBU) |
| tl431_to92 | package: `TO-?92`; value: `^(TL431|TL432|AZ431|LM431|KA431)` | `vref` `shunt` | 1 ref, 2 anode, 3 cathode | high | TL431 TO-92 (LP): 1 REF, 2 A, 3 K |
| tl431_sot23 | package: `SOT-?23`; value: `^(TL431|TL432|AZ431|LMV431|ATL431)` | `vref` `shunt` | by name | verify | SOT-23 TL431 pinouts differ by vendor (TI DBZ vs. others): map by pin NAME (REF / K / A) |

### 4.3 Op-amps and comparators

| id | matches (value / package / symbol) | our type | pin number → our pin | confidence | note |
|---|---|---|---|---|---|
| opamp_single_8 | package: `SOIC-?8|SOP-?8|DIP-?8|MSOP-?8|TSSOP-?8`; units: `1` | `opamp` `8pin` | 1 null1, 2 in−, 3 in+, 4 v−, 5 null2, 6 out, 7 v+, 8 nc | high | classic single op-amp (741 / OP07 / TL071 / NE5534 / OPA2xx single): 1 and 5 offset null or NC, 8 NC or shutdown; without null pins use 5pin |
| opamp_dual_8 | package: `SOIC-?8|SOP-?8|DIP-?8|MSOP-?8|TSSOP-?8|VSSOP-?8`; units: `2` | `opamp` `5pin` | 1 A:out, 2 A:in−, 3 A:in+, 4 v−, 5 B:in+, 6 B:in−, 7 B:out, 8 v+ | high | dual op-amps and comparators (LM358, LM393, TL072, NE5532, MCP6002, OPA2xxx): one opamp part per unit, both share pins 4 / 8 |
| opamp_quad_14 | package: `SOIC-?14|SOP-?14|DIP-?14|TSSOP-?14`; units: `4`; value: `^(LM324|LM2902|TL074|TL084|MCP6004|OPA4|LMV324|TLV9004|AD8604)` | `opamp` `5pin` | 1 A:out, 2 A:in−, 3 A:in+, 4 v+, 5 B:in+, 6 B:in−, 7 B:out, 8 C:out, 9 C:in−, 10 C:in+, 11 v−, 12 D:in+, 13 D:in−, 14 D:out | high | quad op-amps: V+ on 4, V− on 11 |
| lm339_14 | package: `SOIC-?14|SOP-?14|DIP-?14|TSSOP-?14`; value: `^(LM339|LM2901|LM239|TLC339)` | `comparator` | 1 B:out, 2 A:out, 3 v+, 4 A:in−, 5 A:in+, 6 B:in−, 7 B:in+, 8 C:in−, 9 C:in+, 10 D:in−, 11 D:in+, 12 v−, 13 D:out, 14 C:out | high | quad comparator LM339: note the unusual order (OUT2 on pin 1) |
| opamp_sot23_5 | package: `SOT-?23-?5|SOT-?25|SC-?70-?5|SOT-?353`; units: `1` | `opamp` `5pin` | 1 out, 2 v−, 3 in+, 4 in−, 5 v+ | verify | most single op-amps / comparators in SOT-23-5 (LMV321, MCP6001, TLV9001, OPA333, LMV331): 1 OUT, 2 V−, 3 IN+, 4 IN−, 5 V+; the 'R' / 'U' variants (MCP6001R/U) swap pins: map by NAME |

### 4.4 Regulators, converters, chargers, battery protection

| id | matches (value / package / symbol) | our type | pin number → our pin | confidence | note |
|---|---|---|---|---|---|
| ams1117_sot223 | package: `SOT-?223`; value: `^(AMS1117|LM1117|AP1117|SPX1117|LD1117|NCP1117|TLV1117|AZ1117)` | `ldo` `ams1117` | 1 GND, 2 OUT, 3 IN, 4 OUT | high | 1117 family: 1 GND (ADJ on -ADJ parts → ldo:adj3 with 1 = ADJ), 2 and tab = OUT, 3 IN |
| 78xx_to220 | package: `TO-?220 | TO-?252 | D2?PAK | TO-?263`; value: `^(L?78\d\d|LM78\d\d|MC78\d\d|78M\d\d|KA78)` | `ldo` `fixed3` | 1 IN, 2 GND, 3 OUT | high | 78xx: 1 IN, 2 GND (tab), 3 OUT |
| 78lxx_to92 | package: `TO-?92 | SOT-?89`; value: `^(78L\d\d|L78L\d\d|MC78L\d\d)` | `ldo` `fixed3` | 1 OUT, 2 GND, 3 IN | verify | 78Lxx TO-92: 1 OUT, 2 GND, 3 IN (note: reversed against TO-220); SOT-89: 1 OUT, 2 GND, 3 IN |
| 79xx_to220 | package: `TO-?220`; value: `^(L?79\d\d|LM79\d\d|MC79\d\d)` | `ldo` `neg3` | 1 GND, 2 IN, 3 OUT | high | 79xx: 1 GND, 2 IN (tab), 3 OUT |
| lm317_to220 | package: `TO-?220 | SOT-?223 | TO-?263`; value: `^(LM317|LM338|LM350|LM1086-ADJ|LM1117-ADJ)` | `ldo` `adj3` | 1 ADJ, 2 OUT, 3 IN | high | LM317: 1 ADJ, 2 OUT (tab), 3 IN |
| xc6206_sot23 | package: `SOT-?23(-3)?$`; value: `^(XC6206|XC6219|HT7[0-9]{3}|ME6206|RT9193|TPS70|AP7333)` | `ldo` `fixed3` | 1 GND, 2 OUT, 3 IN | verify | SOT-23-3 LDOs (XC6206): 1 VSS, 2 VOUT, 3 VIN; HT73xx SOT-23 differs: map by NAME |
| ht73_sot89 | package: `SOT-?89`; value: `^(HT7[0-9]{3}|HT75\d\d|XC6206P.*PR)` | `ldo` `fixed3` | 1 GND, 2 IN, 3 OUT | verify | HT73xx SOT-89: 1 GND, 2 VIN, 3 VOUT |
| ldo_sot23_5 | package: `SOT-?23-?5|SOT-?25|SC-?70-?5`; value: `^(ME6211|AP2112|RT9013|RT9193|TLV7\d+|LP2985|LP5907|MIC5205|MIC5219|XC6219|TPS7A\d+|SPX3819|HX6206|AP7361)` | `ldo` `en5` | 1 IN, 2 GND, 3 EN, 4 NC, 5 OUT | high | SOT-23-5 LDOs: 1 IN, 2 GND, 3 EN, 4 BYP / NC / ADJ, 5 OUT |
| lm2596_to263 | package: `TO-?263-?5|TO-?220-?5`; value: `^(LM2596|LM2576|LM2575|XL4015|XL4016|LM2595)` | `buckic` `async` | 1 VIN, 2 SW, 3 GND, 4 FB, 5 EN | high | LM2596: 1 VIN, 2 OUTPUT (SW), 3 GND, 4 FB, 5 ON/OFF (active low: EN polarity inverted) |
| mp1584_soic8 | package: `SOIC-?8|SOP-?8`; value: `^MP1584` | `buckic` `async` | 1 SW, 2 EN, 3 COMP, 4 FB, 5 GND, 6 FREQ, 7 VIN, 8 BST | high | MP1584: COMP and FREQ connect to the R/C the datasheet shows (pass-through to the internal controller) |
| mt3608_sot23_6 | package: `SOT-?23-?6`; value: `^(MT3608|SX1308|B628|FP6291)` | `boostic` `async` | 1 SW, 2 GND, 3 FB, 4 EN, 5 VIN, 6 NC | high | MT3608: 6 NC |
| tp4056_sop8 | package: `SOP-?8|ESOP-?8|SOIC-?8`; value: `^(TP4056|TC4056|LTH7|4056)` | `charger` `tp4056` | 1 TEMP, 2 PROG, 3 GND, 4 VCC, 5 BAT, 6 STDBY, 7 CHRG, 8 CE | high | exposed pad = GND |
| mcp73831_sot23_5 | package: `SOT-?23-?5`; value: `^(MCP73831|MCP73832)` | `charger` `mcp73831` | 1 STAT, 2 VSS, 3 VBAT, 4 VDD, 5 PROG | high |  |
| dw01a_sot23_6 | package: `SOT-?23-?6`; value: `^(DW01|FS312F|XB4908)` | `batprot` `dw01a` | 1 OD, 2 CS, 3 OC, 4 TD, 5 VCC, 6 GND | high |  |
| fs8205_tssop8 | package: `TSSOP-?8|SOT-?23-?6`; value: `^(FS8205|8205A|ECH8601)` | `nmos` `power` | 1 D, 2 S1, 3 S1, 4 G1, 5 G2, 6 S2, 7 S2, 8 D | verify | dual N-MOSFET with common drain (battery protection): import as two nmos:power parts M1 (G1, S1, D) and M2 (G2, S2, D) |

### 4.5 Timing

| id | matches (value / package / symbol) | our type | pin number → our pin | confidence | note |
|---|---|---|---|---|---|
| ne555_dip8 | package: `DIP-?8|SOIC-?8|SOP-?8|MSOP-?8`; value: `^(NE555|LM555|TLC555|LMC555|ICM7555|SA555|NA555|555)` | `timer555` | 1 GND, 2 TRIG, 3 OUT, 4 RESET, 5 CTRL, 6 THR, 7 DIS, 8 VCC | high | pin k = timer555 pin k |
| xtal_3225_4pad | package: `(SMD|Crystal)[-_]?(3225|2520|2016|5032|7050)[-_]?4` | `xtal` `4pin` | 1 x1, 2 case1, 3 x2, 4 case2 | high | 4-pad SMD crystals: 1 / 3 crystal, 2 / 4 case (GND) |
| xtal_2pad | package: `HC-?49 | (SMD|Crystal)[-_]?(3215|2012|1610|5032)[-_]?2 | TF38|FC-?135|CM315` | `xtal` `2pin` | 1 x1, 2 x2 | high | HC-49 and 2-pad SMD (incl. 32.768 kHz) |
| osc_4pad | package: `(OSC|Oscillator)[-_]?(SMD)?[-_]?(7050|5032|3225|2520|2016) | SMD-?4P.*OSC` | `xo` `xo` | 1 EN, 2 GND, 3 OUT, 4 VDD | high | 4-pad oscillators: 1 OE / ST / NC, 2 GND, 3 OUT, 4 VDD |
| resonator_3pin | value: `^(CSTCE|CSTLS|CSTNE|ZTT|ZTA)` | `resonator` `3pin` | 1 in, 2 gnd, 3 out | high | 3-pin ceramic resonators: centre pin = GND |

### 4.6 Optoelectronics and sensors

| id | matches (value / package / symbol) | our type | pin number → our pin | confidence | note |
|---|---|---|---|---|---|
| pc817_dip4 | package: `DIP-?4|SOP-?4|SMD-?4|SO-?4`; value: `^(PC817|EL817|LTV-?817|PC357|EL357|LTV-?357|TLP181|TLP291|TLP785|KPC817|FOD817|PS2501)` | `opto` `transistor` | 1 anode, 2 cathode, 3 emitter, 4 collector | high | 4-pin transistor optos: 1 A, 2 K, 3 E, 4 C |
| 4n35_dip6 | package: `DIP-?6|SOP-?6|SMD-?6`; value: `^(4N2[5-8]|4N3[5-7]|CNY17|H11A|MCT2|IL1)` | `opto` `transistor_b` | 1 anode, 2 cathode, 3 nc, 4 emitter, 5 collector, 6 base | high | 6-pin with base: 1 A, 2 K, 3 NC, 4 E, 5 C, 6 B |
| moc30xx_dip6 | package: `DIP-?6|SOP-?6|SMD-?6`; value: `^(MOC30[0-2]\d|MOC304\d|MOC306\d|MOC308\d)` | `opto` `triac` | 1 anode, 2 cathode, 3 nc, 4 mt2, 5 nc, 6 mt1 | high | MOC30xx: 4 and 6 main terminals, 5 = substrate (do not connect); MOC304x/306x/308x → triac_zc |
| 6n137_dip8 | package: `DIP-?8|SOP-?8|SOIC-?8`; value: `^(6N137|HCPL-?2601|HCPL-?2611|TLP2361|EL6N137)` | `opto` `logic` | 1 nc, 2 anode, 3 cathode, 4 nc, 5 gnd, 6 out, 7 en, 8 vcc | high |  |
| hall_to92s | package: `TO-?92S?|SIP-?3`; value: `^(A3144|A3141|SS441|SS443|SS49E|SS495|US1881|AH3144|OH\d+|A1324|DRV5053|AH180|HAL\d+)` | `hall` | 1 VCC, 2 GND, 3 OUT | high | TO-92S Hall sensors: 1 VCC, 2 GND, 3 OUT (flat face toward you) |
| lm35_to92 | package: `TO-?92`; value: `^(LM35|TMP36|TMP37|LM34|LM50)` | `asensor` `temp` | 1 VCC, 2 OUT, 3 GND | high | LM35 / TMP36 TO-92: 1 +VS, 2 VOUT, 3 GND |
| mcp9700_to92 | package: `TO-?92 | SOT-?23`; value: `^(MCP970[01])` | `asensor` `temp` | 1 VCC, 2 OUT, 3 GND | high | MCP9700: 1 VDD, 2 VOUT, 3 GND (TO-92 and SOT-23) |
| ds18b20_to92 | package: `TO-?92`; value: `^(DS18B20|DS18S20|DS1822)` | `chip` `generic` | 1 GND, 2 DQ, 3 VDD | high | 1-Wire sensor placeholder: pinout 'GND:b DQ:r VDD:t' |
| tsop_irrx | value: `^(TSOP\d+|VS1838|HS0038|IRM-?\d+|TSSP\d+)` | `irrx` | 1 OUT, 2 GND, 3 VS | verify | TSOP382xx / VS1838B: 1 OUT, 2 GND, 3 VS (TSOP48xx / some IRM: 1 OUT, 2 VS, 3 GND: verify) |
| ws2812b_5050 | package: `5050|LED-?SMD.*4P|PLCC-?4`; value: `^(WS2812|SK6812|WS2813|APA106)` | `ws2812` `ws2812b` | 1 VDD, 2 DOUT, 3 GND, 4 DIN | high | WS2812B 5050 4-pin |
| ttp223_sot23_6 | package: `SOT-?23-?6`; value: `^TTP223` | `touch` `ttp223` | 1 Q, 2 VSS, 3 I, 4 AHLB, 5 VDD, 6 TOG | high |  |
| acs712_soic8 | package: `SOIC-?8|SOP-?8`; value: `^(ACS712|ACS723|ACS724|CC6900|CH701)` | `isense_hall` | 1 ip+, 2 ip+, 3 ip−, 4 ip−, 5 gnd, 6 filt, 7 out, 8 vcc | high | pins 1-2 and 3-4 are the current path (merge) |

### 4.7 Logic, interface, mixed-signal, MCUs

| id | matches (value / package / symbol) | our type | pin number → our pin | confidence | note |
|---|---|---|---|---|---|
| 74xx00 | value: `^(SN)?74(HC|HCT|LS|AHC|AHCT|LVC|ALS|F|AC|ACT|ABT|VHC)?00[A-Z]*` | `logic` `00` | * pin k = logic pin k | high | pins follow DEVICES_EXT.md 'Logic package pin orders' 1:1 (DIP / SOIC / TSSOP); family from the letters (HC, HCT, LVC, LS…) |
| 74xx02 | value: `^(SN)?74(HC|HCT|LS|AHC|AHCT|LVC|ALS|F|AC|ACT|ABT|VHC)?02[A-Z]*` | `logic` `02` | * pin k = logic pin k | high | pins follow DEVICES_EXT.md 'Logic package pin orders' 1:1 (DIP / SOIC / TSSOP); family from the letters (HC, HCT, LVC, LS…) |
| 74xx04 | value: `^(SN)?74(HC|HCT|LS|AHC|AHCT|LVC|ALS|F|AC|ACT|ABT|VHC)?04[A-Z]*` | `logic` `04` | * pin k = logic pin k | high | pins follow DEVICES_EXT.md 'Logic package pin orders' 1:1 (DIP / SOIC / TSSOP); family from the letters (HC, HCT, LVC, LS…) |
| 74xx08 | value: `^(SN)?74(HC|HCT|LS|AHC|AHCT|LVC|ALS|F|AC|ACT|ABT|VHC)?08[A-Z]*` | `logic` `08` | * pin k = logic pin k | high | pins follow DEVICES_EXT.md 'Logic package pin orders' 1:1 (DIP / SOIC / TSSOP); family from the letters (HC, HCT, LVC, LS…) |
| 74xx14 | value: `^(SN)?74(HC|HCT|LS|AHC|AHCT|LVC|ALS|F|AC|ACT|ABT|VHC)?14[A-Z]*` | `logic` `14` | * pin k = logic pin k | high | pins follow DEVICES_EXT.md 'Logic package pin orders' 1:1 (DIP / SOIC / TSSOP); family from the letters (HC, HCT, LVC, LS…) |
| 74xx32 | value: `^(SN)?74(HC|HCT|LS|AHC|AHCT|LVC|ALS|F|AC|ACT|ABT|VHC)?32[A-Z]*` | `logic` `32` | * pin k = logic pin k | high | pins follow DEVICES_EXT.md 'Logic package pin orders' 1:1 (DIP / SOIC / TSSOP); family from the letters (HC, HCT, LVC, LS…) |
| 74xx86 | value: `^(SN)?74(HC|HCT|LS|AHC|AHCT|LVC|ALS|F|AC|ACT|ABT|VHC)?86[A-Z]*` | `logic` `86` | * pin k = logic pin k | high | pins follow DEVICES_EXT.md 'Logic package pin orders' 1:1 (DIP / SOIC / TSSOP); family from the letters (HC, HCT, LVC, LS…) |
| 74xx125 | value: `^(SN)?74(HC|HCT|LS|AHC|AHCT|LVC|ALS|F|AC|ACT|ABT|VHC)?125[A-Z]*` | `logic` `125` | * pin k = logic pin k | high | pins follow DEVICES_EXT.md 'Logic package pin orders' 1:1 (DIP / SOIC / TSSOP); family from the letters (HC, HCT, LVC, LS…) |
| 74xx74 | value: `^(SN)?74(HC|HCT|LS|AHC|AHCT|LVC|ALS|F|AC|ACT|ABT|VHC)?74[A-Z]*` | `logic` `74` | * pin k = logic pin k | high | pins follow DEVICES_EXT.md 'Logic package pin orders' 1:1 (DIP / SOIC / TSSOP); family from the letters (HC, HCT, LVC, LS…) |
| 74xx138 | value: `^(SN)?74(HC|HCT|LS|AHC|AHCT|LVC|ALS|F|AC|ACT|ABT|VHC)?138[A-Z]*` | `logic` `138` | * pin k = logic pin k | high | pins follow DEVICES_EXT.md 'Logic package pin orders' 1:1 (DIP / SOIC / TSSOP); family from the letters (HC, HCT, LVC, LS…) |
| 74xx151 | value: `^(SN)?74(HC|HCT|LS|AHC|AHCT|LVC|ALS|F|AC|ACT|ABT|VHC)?151[A-Z]*` | `logic` `151` | * pin k = logic pin k | high | pins follow DEVICES_EXT.md 'Logic package pin orders' 1:1 (DIP / SOIC / TSSOP); family from the letters (HC, HCT, LVC, LS…) |
| 74xx157 | value: `^(SN)?74(HC|HCT|LS|AHC|AHCT|LVC|ALS|F|AC|ACT|ABT|VHC)?157[A-Z]*` | `logic` `157` | * pin k = logic pin k | high | pins follow DEVICES_EXT.md 'Logic package pin orders' 1:1 (DIP / SOIC / TSSOP); family from the letters (HC, HCT, LVC, LS…) |
| 74xx161 | value: `^(SN)?74(HC|HCT|LS|AHC|AHCT|LVC|ALS|F|AC|ACT|ABT|VHC)?161[A-Z]*` | `logic` `161` | * pin k = logic pin k | high | pins follow DEVICES_EXT.md 'Logic package pin orders' 1:1 (DIP / SOIC / TSSOP); family from the letters (HC, HCT, LVC, LS…) |
| 74xx164 | value: `^(SN)?74(HC|HCT|LS|AHC|AHCT|LVC|ALS|F|AC|ACT|ABT|VHC)?164[A-Z]*` | `logic` `164` | * pin k = logic pin k | high | pins follow DEVICES_EXT.md 'Logic package pin orders' 1:1 (DIP / SOIC / TSSOP); family from the letters (HC, HCT, LVC, LS…) |
| 74xx165 | value: `^(SN)?74(HC|HCT|LS|AHC|AHCT|LVC|ALS|F|AC|ACT|ABT|VHC)?165[A-Z]*` | `logic` `165` | * pin k = logic pin k | high | pins follow DEVICES_EXT.md 'Logic package pin orders' 1:1 (DIP / SOIC / TSSOP); family from the letters (HC, HCT, LVC, LS…) |
| 74xx244 | value: `^(SN)?74(HC|HCT|LS|AHC|AHCT|LVC|ALS|F|AC|ACT|ABT|VHC)?244[A-Z]*` | `logic` `244` | * pin k = logic pin k | high | pins follow DEVICES_EXT.md 'Logic package pin orders' 1:1 (DIP / SOIC / TSSOP); family from the letters (HC, HCT, LVC, LS…) |
| 74xx245 | value: `^(SN)?74(HC|HCT|LS|AHC|AHCT|LVC|ALS|F|AC|ACT|ABT|VHC)?245[A-Z]*` | `logic` `245` | * pin k = logic pin k | high | pins follow DEVICES_EXT.md 'Logic package pin orders' 1:1 (DIP / SOIC / TSSOP); family from the letters (HC, HCT, LVC, LS…) |
| 74xx573 | value: `^(SN)?74(HC|HCT|LS|AHC|AHCT|LVC|ALS|F|AC|ACT|ABT|VHC)?573[A-Z]*` | `logic` `573` | * pin k = logic pin k | high | pins follow DEVICES_EXT.md 'Logic package pin orders' 1:1 (DIP / SOIC / TSSOP); family from the letters (HC, HCT, LVC, LS…) |
| 74xx574 | value: `^(SN)?74(HC|HCT|LS|AHC|AHCT|LVC|ALS|F|AC|ACT|ABT|VHC)?574[A-Z]*` | `logic` `574` | * pin k = logic pin k | high | pins follow DEVICES_EXT.md 'Logic package pin orders' 1:1 (DIP / SOIC / TSSOP); family from the letters (HC, HCT, LVC, LS…) |
| 74xx595 | value: `^(SN)?74(HC|HCT|LS|AHC|AHCT|LVC|ALS|F|AC|ACT|ABT|VHC)?595[A-Z]*` | `logic` `595` | * pin k = logic pin k | high | pins follow DEVICES_EXT.md 'Logic package pin orders' 1:1 (DIP / SOIC / TSSOP); family from the letters (HC, HCT, LVC, LS…) |
| 74xx123 | value: `^(SN)?74(HC|HCT|LS|AHC|AHCT|LVC|ALS|F|AC|ACT|ABT|VHC)?123[A-Z]*` | `logic` `123` | * pin k = logic pin k | high | pins follow DEVICES_EXT.md 'Logic package pin orders' 1:1 (DIP / SOIC / TSSOP); family from the letters (HC, HCT, LVC, LS…) |
| cd4017 | value: `^(CD|HEF|MC1|HCF)?4017[A-Z]* | ^74HC4017` | `logic` `4017` | * pin k = logic pin k | high | family cd4000 (74HC4017 / 4040 / 4060: family hc) |
| cd4040 | value: `^(CD|HEF|MC1|HCF)?4040[A-Z]* | ^74HC4040` | `logic` `4040` | * pin k = logic pin k | high | family cd4000 (74HC4017 / 4040 / 4060: family hc) |
| cd4060 | value: `^(CD|HEF|MC1|HCF)?4060[A-Z]* | ^74HC4060` | `logic` `4060` | * pin k = logic pin k | high | family cd4000 (74HC4017 / 4040 / 4060: family hc) |
| cd4511 | value: `^(CD|HEF|MC1|HCF)?4511[A-Z]* | ^74HC4511` | `logic` `4511` | * pin k = logic pin k | high | family cd4000 (74HC4017 / 4040 / 4060: family hc) |
| 4051_16 | value: `^(CD|HEF|MC1)?4051|^74(HC|HCT|LV)4051` | `amux` `1x8` | 1 Y4, 2 Y6, 3 Z, 4 Y7, 5 Y5, 6 EN, 7 VEE, 8 VSS, 9 S2, 10 S1, 11 S0, 12 Y3, 13 Y0, 14 Y1, 15 Y2, 16 VDD | high | CD4051 / 74HC4051 (INH / E on 6, active high inhibit = our EN active-low) |
| 4052_16 | value: `^(CD|HEF)?4052|^74(HC|HCT)4052` | `amux` `2x4` | 1 Y0, 2 Y2, 3 Y, 4 Y3, 5 Y1, 6 EN, 7 VEE, 8 VSS, 9 S1, 10 S0, 11 X3, 12 X0, 13 X, 14 X1, 15 X2, 16 VDD | high |  |
| 4053_16 | value: `^(CD|HEF)?4053|^74(HC|HCT)4053` | `amux` `3x2` | 1 Y1, 2 Y0, 3 Z1, 4 Z, 5 Z0, 6 EN, 7 VEE, 8 VSS, 9 S2, 10 S1, 11 S0, 12 X0, 13 X1, 14 X, 15 Y, 16 VDD | high | selects: A (11) → X, B (10) → Y, C (9) → Z |
| 4066_14 | value: `^(CD|HEF)?4066|^74(HC|HCT|LV)4066|^(CD|HEF)?4016` | `amux` `spst_quad` | 1 Y0, 2 Z0, 3 Z1, 4 Y1, 5 C1, 6 C2, 7 VSS, 8 Y2, 9 Z2, 10 Z3, 11 Y3, 12 C3, 13 C0, 14 VDD | high |  |
| 4067_24 | value: `^(CD|HEF)?4067|^74(HC|HCT)4067` | `amux` `1x16` | 1 Z, 2 Y7, 3 Y6, 4 Y5, 5 Y4, 6 Y3, 7 Y2, 8 Y1, 9 Y0, 10 S0, 11 S1, 12 VSS, 13 S3, 14 S2, 15 EN, 16 Y15, 17 Y14, 18 Y13, 19 Y12, 20 Y11, 21 Y10, 22 Y9, 23 Y8, 24 VDD | verify |  |
| uln2003_16 | value: `^(ULN2003|ULQ2003|MC1413|TD62003)` | `darr` `uln2003` | * pin k = darr pin k | high | ULN2003: 1-7 IN, 8 GND, 9 COM, 10-16 OUT7…OUT1 |
| uln2803_18 | value: `^(ULN2803|ULN2804|TD62083)` | `darr` `uln2803` | * pin k = darr pin k | high |  |
| max485_8 | value: `^(MAX485|MAX3485|SP3485|SP485|SN75176|ST485|THVD14\d\d|MAX13487|SN65HVD7\d)` | `rs485` | * pin k = rs485 pin k | high | RO, nRE, DE, DI, GND, A, B, VCC |
| tja1050_8 | value: `^(TJA1050|TJA1040|MCP2551|MCP2561|TJA1051|SIT1050)` | `can` `5v` | * pin k = can pin k | high | TXD, GND, VCC, RXD, VREF/NC, CANL, CANH, S |
| sn65hvd230_8 | value: `^(SN65HVD23[0-2]|VP23[0-2])` | `can` `3v3` | * pin k = can pin k | high |  |
| max232_16 | value: `^(MAX232|ICL232|ST232|SP232|HIN232)` | `rs232` `max232` | * pin k = rs232 pin k | high |  |
| max3232_16 | value: `^(MAX3232|SP3232|ST3232|MAX202|MAX3222)` | `rs232` `max3232` | * pin k = rs232 pin k | high |  |
| ch340c_16 | value: `^CH340[CEK]?$` | `chip` `usb_uart` | * pin k = chip:usb_uart pin k | high | CH340G has XI / XO on 7 / 8 (crystal) instead of NC |
| 24cxx_8 | value: `^(AT24C|24LC|24AA|M24C|BL24C|FT24C|CAT24C)` | `chip` `eeprom` | * pin k = chip:eeprom pin k | high |  |
| w25qxx_8 | value: `^(W25Q|W25X|GD25Q|MX25L|AT25|IS25|XM25|ZB25|P25Q|BY25)` | `chip` `spi_flash` | * pin k = chip:spi_flash pin k | high |  |
| ds3231_16 | value: `^(DS3231)` | `chip` `rtc` | by name | verify | SOIC-16 has NC pins: map by NAME (32kHz, VCC, INT/SQW, RST, GND, VBAT, SDA, SCL) |
| txs0108_20 | value: `^(TXS0108|TXB0108)` | `lvlshift` `txs8` | by name | verify | map by NAME (A1…A8, B1…B8, VCCA, VCCB, OE, GND); package order interleaves A pins with VCCA |
| lvc1t45_6 | value: `^(SN)?74(LVC|AVC|AXC)1T45` | `lvlshift` `1t45` | * pin k = lvlshift:1t45 pin k | high |  |
| lvc2t45_8 | value: `^(SN)?74(LVC|AVC|AXC)2T45` | `lvlshift` `2t45` | * pin k = lvlshift:2t45 pin k | high |  |
| x9c103_8 | value: `^X9C\d{3}` | `digipot` `updown` | * pin k = digipot:updown pin k | high |  |
| mcp41x1_8 | value: `^(MCP41[0-9]1|MCP413\d)` | `digipot` `spi` | * pin k = digipot:spi pin k | verify | MCP41010 (SOIC-8) has a different order: map by NAME |
| ne556_14 | value: `^(NE556|LM556|TLC556|ICM7556)` | `timer556` | * pin k = timer556 pin k | high |  |
| lm386_8 | value: `^(LM386|NS8002?|LM386M)` | `audioamp` `lm386` | * pin k = audioamp:lm386 pin k | high |  |
| atmega328p_tqfp32 | value: `^ATMEGA(328|168|88|48)P?(B)?-?(AU|MU|AN)` | `mcu` `atmega328p_tqfp32` | * pin k = mcu preset pin k | high | QFN-32 (-MU) has the same numbering |
| attiny85_dip8 | value: `^ATTINY(25|45|85)` | `mcu` `attiny85_dip8` | * pin k = mcu preset pin k | high | SOIC-8 same numbering |
| stm32f103c8_lqfp48 | value: `^(STM32F103C[468B]|GD32F103C|CKS32F103C|APM32F103C|STM32F030C|STM32F072C)` | `mcu` `stm32f103c8_lqfp48` | * pin k = mcu preset pin k | verify | other STM32 C-package (LQFP-48) parts share most positions but differ in power / PF pins: verify |

### 4.8 Relays, switches, encoders

| id | matches (value / package / symbol) | our type | pin number → our pin | confidence | note |
|---|---|---|---|---|---|
| srd_relay | value: `^(SRD-\d+VDC-SL-C|JQC-3F|HK3FF|SRD)` | `relay` `spdt` | by name | verify | Songle SRD / JQC-3F (5 pins): two coil pins on the narrow side, COM in the middle of the other side, NO and NC at the far end. EasyEDA / LCSC symbols number them 1 COM, 2 coil, 3 NO, 4 NC, 5 coil in most libraries, KiCad SANYOU_SRD uses 1 coil, 2 COM, 3 NC, 4 NO, 5 coil: map by NAME |
| hf46f_g5nb | value: `^(HF46F|G5NB|G6M|HF49FD)` | `relay` `spst_no` | 1 coil+, 2 coil−, 3 no, 4 com | verify | slim 4-pin SPST-NO power relays: coil 1-2, contact 3-4 (check polarity marks) |
| hk4100f | value: `^(HK4100F|HK19F|HFD4)` | `relay` `spdt` | 1 coil+, 2 com, 3 nc, 4 no, 5 no, 6 coil− | verify | HK4100F 6-pin |
| g5v2_hfd2_dpdt | value: `^(G5V-2|HFD2|TQ2|EC2|G6K-2|IM0\d|HFD4)` | `relay` `dpdt` | 1 coil+, 16 coil−, 4 com1, 6 no1, 8 nc1, 13 com2, 11 no2, 9 nc2 | verify | DIP-16-style DPDT signal relays (G5V-2, HFD2, TQ2): coil 1 / 16, poles on 4/6/8 and 13/11/9 (NC / NO naming flips between vendors: map by NAME) |
| hfd2_latch_l2 | value: `^(HFD2/\d+-[SM]-L2|TQ2-L2|G6KU-2|EC2-.*-L2)` | `relay_latch` `dual_coil_2p` | 1 set+, 2 set−, 16 reset+, 15 reset− | verify | 2-coil latching DPDT (-L2): coil pins as listed; contacts as g5v2_hfd2_dpdt; single-coil (-L) variants → single_coil_2p |
| tact_4pin | package: `SW[-_]?(TS|SMD)?.*(6X6|6\.0X6\.0|3X6|5\.2X5\.2|12X12|4X4|TS-?1187|TS-?1088|KMR|TL3342) | TS-?1187|TS-?665|KAN0\d|SKQG|EVQ` | `sw` `tact4` | 1 a1, 2 a2, 3 b1, 4 b2 | verify | 4-pin tactile switches: pins on the same long side are joined internally. Most LCSC symbols number them 1-2 (joined) and 3-4 (joined); KiCad footprints number pads 1, 1, 2, 2. Map: equal numbers / joined pairs → a / b |
| ec11_encoder | value: `^(EC11|EC12|PEC11|EC16|RE11|PEC12)` | `encoder` `5pin` | A A, C C, B B, D S1, E S2 | high | EC11: three pins A, C (common), B on one side, switch D / E on the other |
| dip_switch | symbol: `SW_DIP_x0?(\d+) | DIP.?SW` | `sw` `dip4` | * pin k (left) = com_k, pin 2n+1−k (right) = a_k | high | n positions → variant dip<n> |

### 4.9 Connectors and board items

| id | matches (value / package / symbol) | our type | pin number → our pin | confidence | note |
|---|---|---|---|---|---|
| usb_c_16 | symbol: `USB_C_Receptacle(_USB2\.0)? | TYPE-?C`; value: `TYPE-?C|USB-?C|USB4105|USB4110|TYPEC` | `conn` `usb_c` | A1 GND, A12 GND, B1 GND, B12 GND, A4 VBUS, A9 VBUS, B4 VBUS, B9 VBUS, A5 CC1, B5 CC2, A6 D+, B6 D+, A7 D-, B7 D-, A8 SBU1, B8 SBU2, S1 SHIELD | high | multiple physical pins per signal merge onto one conn pin (they are joined on any sane board anyway); 6-pin power-only USB-C: VBUS, GND, CC1, CC2 |
| micro_usb_5 | symbol: `USB_Micro-?B | MICRO-?USB`; value: `MICRO-?USB|USB-?MICRO|U254|MK5P` | `conn` `usb_micro` | 1 VBUS, 2 D-, 3 D+, 4 ID, 5 GND, 6 SHIELD | high | shell pins (6…) → SHIELD |
| usb_a | symbol: `USB_A`; value: `USB-?A|AF\d` | `conn` `usb_a` | 1 VBUS, 2 D-, 3 D+, 4 GND, 5 SHIELD | high |  |
| barrel_jack | symbol: `Barrel_Jack.*`; value: `DC-?00\d|DC-?0\d\dB?|PJ-?0\d\d` | `conn` `barrel` | 1 TIP, 2 SLEEVE, 3 SW | verify | KiCad Barrel_Jack: 1 tip (centre pin), 2 sleeve, 3 switch |
| audio_jack_3_5 | value: `PJ-?3\d\d|PJ-?3[0-9]{2}|SJ-?3\d+|AUDIO.?JACK` | `conn` `trs_sw` | by name | verify | 3.5 mm jacks: numbering differs per vendor; names T / R / S (tip, ring, sleeve) and TN / RN (switches): map by NAME |
| rj45 | symbol: `RJ45`; value: `RJ45|HR911105|HY911105` | `conn` `rj45` | * pin k = conn pin k (1…8), shield → SHIELD | high | MagJacks with LEDs / magnetics: chip placeholder or conn + xfmr_multi |
| microsd | symbol: `Micro_SD_Card.*`; value: `TF-?\d+|MICRO-?SD|TF CARD|112J-TDAR|DM3` | `conn` `microsd` | 1 DAT2, 2 DAT3, 3 CMD, 4 VDD, 5 CLK, 6 VSS, 7 DAT0, 8 DAT1, 9 CD, 10 SHIELD | verify | card-detect numbering varies |
| header_1xN | symbol: `Conn_01x(\d+) | Header_?1x(\d+)`; package: `PinHeader_1x(\d+) | PinSocket_1x(\d+) | JST_.*_1x(\d+) | TerminalBlock.*_1x(\d+) | (HDR|PZ254|PH|XH|ZH|SH|GH)-?.*1X(\d+)` | `conn` `1xN` | * pin k = conn pin k | high | n from the symbol / footprint name |
| header_2xN | symbol: `Conn_02x(\d+)(_Odd_Even|_Counter_Clockwise|_Top_Bottom)?`; package: `PinHeader_2x(\d+) | IDC-?Header_2x(\d+) | Box.?Header.*2X(\d+)` | `conn` `2xN` | * pin k = conn pin k (Odd_Even numbering) | high | Counter_Clockwise / Top_Bottom numbering: renumber to odd / even |
| test_point | symbol: `TestPoint.*`; package: `TestPoint.* | TP\d*` | `tp` `pad` | 1 tp | high |  |
| mounting_hole | symbol: `MountingHole(_Pad)?` | `mhole` `np` | 1 mh | high | MountingHole_Pad (1 pin) → mhole:pad; MountingHole (no pin) → mhole:np |
| fiducial | symbol: `Fiducial` | `fiducial` `global` | by name | high |  |
| net_tie | symbol: `NetTie_(\d)` | `net_tie` `2` | 1 a, 2 b, 3 c | high |  |
| solder_jumper | symbol: `SolderJumper_(2|3)_(Open|Bridged)` | `jumper` `open` | 1 a, 2 b | high | SolderJumper_3_*: 1 a, 2 c (centre), 3 b; _Bridged → closed |

## 5. Stepper and servo wiring (cables, not packages)

- **28BYJ-48** (5 wire, `stepper:unipolar5`): red = com, orange = a1, yellow = b1, pink = a2, blue = b2 (coil A = orange / pink, coil B = yellow / blue). ULN2003 boards drive IN1…IN4 → orange, yellow, pink, blue.
- **NEMA 17 bipolar** (`stepper:bipolar`): find the pairs by resistance (a few Ω within a pair). Common colours: black / green = A+ / A−, red / blue = B+ / B− (varies by maker: verify).
- **RC servo** (`servo`): brown / black = gnd, red = vcc, orange / yellow / white = sig. 3-pin headers are usually S, +, − (JR / Futaba order).
- **A4988 / DRV8825 modules** (`stepdrv`): left row EN, MS1, MS2, MS3, RST, SLP, STEP, DIR; right row VMOT, GND, 2B, 2A, 1A, 1B, VDD, GND (two GND pins merge). VREF is the trimmer wiper (test pad).
- **HC-SR04** (`ultrasonic`): VCC, TRIG, ECHO, GND. **HC-SR501** (`pir`): VCC, OUT, GND.

