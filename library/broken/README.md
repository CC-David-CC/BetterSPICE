# Retired catalog entries

Generated 2026-10-24T15:59:28Z by `tools/model-index/retire.py` (last step of `tools/model-index/rebuild.py`).

These catalog entries do not run in BetterSPICE (not works / converted in ngspice, no PSpice pass) and have no running replacement, encrypted entries included, after every fix (dependency resolver, ngspice-native conversion, bench re-runs, replacement search, vendor fetch). They are out of the library. Copies of their model files are in `library/broken/files/`, one row per entry in `library/broken/index.csv`; the originals in `library/raw` are untouched. The machine-readable records (id, part, maker, file:line, reason, what was tried, the original catalog entry) are in `library/broken/catalog/<kind>.json`. A later rebuild restores every entry first and retires it again only if it still fails.

**10952 entries retired.**

| kind | retired | top causes |
|---|---|---|
| other | 6687 | undefined parameter 2167, encrypted 2137, other ngspice failure 875, missing dependency 570 |
| regulator | 1232 | other ngspice failure 571, encrypted 266, undefined parameter 111, syntax 101 |
| nmos | 1097 | other ngspice failure 741, undefined parameter 241, convergence 53, model / subcircuit not found by ngspice 29 |
| opamp | 899 | other ngspice failure 592, convergence 111, encrypted 88, undefined parameter 48 |
| logic | 255 | encrypted 109, undefined parameter 64, other ngspice failure 47, missing dependency 12 |
| pmos | 218 | undefined parameter 122, other ngspice failure 67, convergence 22, missing dependency 3 |
| comparator | 197 | other ngspice failure 163, convergence 16, model / subcircuit not found by ngspice 13, undefined parameter 4 |
| diode | 173 | other ngspice failure 63, undefined parameter 63, missing dependency 26, model / subcircuit not found by ngspice 7 |
| npn | 78 | other ngspice failure 24, undefined parameter 21, missing dependency 18, convergence 10 |
| reference | 43 | other ngspice failure 36, encrypted 3, convergence 2, undefined parameter 1 |
| pnp | 28 | undefined parameter 9, missing dependency 9, other ngspice failure 7, model not found by ngspice 2 |
| jfet | 18 | model / subcircuit not found by ngspice 7, convergence 6, undefined parameter 4, other ngspice failure 1 |
| zener | 18 | undefined parameter 8, other ngspice failure 5, encrypted 4, convergence 1 |
| led | 4 | undefined parameter 2, syntax 1, other ngspice failure 1 |
| timer | 3 | model not found by ngspice 2, missing dependency 1 |
| schottky | 2 | undefined parameter 2 |

## Examples per kind

### comparator
- `COMP1444` (Analog Devices (Linear Technology)), kicad/uncategorized/spice_complete/LTC_ampliop.lib:10115: broken: ngspice (threshold bench, raw text) failed fatally: Reducing trtol to 1 for xspice 'A' devices   Doing analysis at TEMP = 27.000000 and TNOM = 27.000000   Using SPARSE 1.3 as Direc
- `COMP1444` (Analog Devices (Linear Technology)), raw/ltspice-yahoo-group/messages/LTC/LTC.lib:8993: broken: ngspice (threshold bench, raw text) failed fatally: Reducing trtol to 1 for xspice 'A' devices   Doing analysis at TEMP = 27.000000 and TNOM = 27.000000   Using SPARSE 1.3 as Direc
- `COMP2_1` (Texas Instruments), rawfix/cat/ti/SLIM006/TPS40211_PSpice_TRANS_01Nov2008/TPS40211_TRANS_START/tps40211start.lib:81: broken: Runs (works, operating point only), but no pin roles for a Comparator bench with 4 pins (1 2 3 4).
- `FFLOP_A` (unknown maker), raw/ltspice-yahoo-group/messages/PSPICE_HALF_VM/power456.lib:1337: broken: Runs (converted, operating point only), but no pin roles for a Comparator bench with 4 pins (6 8 2 1).
- `FLYBCK77ac` (Unitrode), kicad/uncategorized/spice_complete/PWM.LIB:1812: broken: threshold bench: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench flybck77ac threshold   Error:
- `FLYBCK87ac` (Unitrode), kicad/uncategorized/spice_complete/PWM.LIB:1948: broken: threshold bench: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench flybck87ac threshold   Error:
- `FreerunNDT` (unknown maker), raw/microcap-12/power456.lib:786: broken: ngspice (threshold bench, raw text) failed fatally: ngspice did not finish within 20 s.; converted deck, threshold bench: ngspice did not finish within 30 s.
- `GLUEac` (Unitrode), kicad/uncategorized/spice_complete/PWM.LIB:2003: broken: threshold bench: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench glueac threshold   Error: unk
- `HS3516` (unknown maker), raw/community-reg/HenniePeters-LTSpice/_PERSONAL/opamps/opamps.lib:1001: broken: threshold bench: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench hs3516 threshold   Warning: M
- `LM311` (unknown maker), raw/gh-FOSSEE-eSim/library/SubcircuitLibrary/LM311/LM311.sub:2: broken: Runs (works), but no pin order tried switches cleanly at the reference with a 10 kΩ pull-up (5 V, ±5 V, 12 V, 3.3 V, 1.8 V supplies; pins plus minus balance/strobe balance vminus v
- `LM393` (unknown maker), raw/gh-FOSSEE-eSim/library/SubcircuitLibrary/LM393/LM393.sub:2: broken: Runs (works), but no pin order tried switches cleanly at the reference with a 10 kΩ pull-up (5 V, ±5 V, 12 V, 3.3 V, 1.8 V supplies; pins net-_j1-pad1_ net-_d1-pad1_ net-_d5-pad1_ 
- `lm393_ab` (unknown maker), raw/bordodynov/lib/lib/sub/LM393_AB.sub:1: broken: Runs (converted), but no pin order tried switches cleanly at the reference with a 10 kΩ pull-up (5 V, ±5 V, 12 V, 3.3 V, 1.8 V supplies; pins in- in+ VCC VSS OUT).
- `LS204MS` (unknown maker), kicad/uncategorized/spice_complete/SGS.LIB:846: broken: Runs (works), but no pin order tried switches cleanly at the reference with a 10 kΩ pull-up (5 V, ±5 V, 12 V, 3.3 V, 1.8 V supplies; pins 1 3 2 4 5).
- `LS404MS` (unknown maker), kicad/uncategorized/spice_complete/SGS.LIB:904: broken: Runs (works), but no pin order tried switches cleanly at the reference with a 10 kΩ pull-up (5 V, ±5 V, 12 V, 3.3 V, 1.8 V supplies; pins 1 3 2 4 5).
- `LT1011_sub` (unknown maker), raw/gh-FOSSEE-eSim/library/SubcircuitLibrary/LT1011_sub/LT1011_sub.sub:2: broken: Runs (works), but no pin order tried switches cleanly at the reference with a 10 kΩ pull-up (5 V, ±5 V, 12 V, 3.3 V, 1.8 V supplies; pins net-_r52-pad2_ net-_d5-pad2_ net-_d6-pad2_
- ... 182 more in `catalog/comparator.json`

### diode
- `211_VT4C` (unknown maker), raw/bordodynov/lib/lib/sym/ValVol/Tubes/triodes.sub:581: broken: op bench: Doing analysis at TEMP = 27.000000 and TNOM = 27.000000   Using SPARSE 1.3 as Direct Linear Solver   Error: -0.00538069 out of range for log   in line b.xdut.bg1   Note: 
- `308PWMX7` (unknown maker), raw/microcap-12/smps_cb.lib:795: broken: fwd bench: Reducing trtol to 1 for xspice 'A' devices   Doing analysis at TEMP = 27.000000 and TNOM = 27.000000   Fatal error: instance e.xdut.eb2 is a shorted VCVS   doAnalyses: o
- `6dj8ii` (unknown maker), raw/ltspice-yahoo-group/lib/TUBE/TUBE/Pspice and Spice Models Archive @ PAEng.txt:80: broken: ngspice (op bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench 6
- `6P14P_T` (unknown maker), raw/bordodynov/lib/lib/sym/ValVol/Tubes/Tube_IM.lib:662: broken:  DX  is used but defined nowhere in ./library/raw/bordodynov/lib/lib/sym/ValVol/Tubes/Tube_IM.lib or its includes.
- `6P43P_T` (unknown maker), raw/bordodynov/lib/lib/sub/Triode_audioportal.lib:86: broken: ngspice (op bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench 6
- `A08TB60` (Toshiba), kicad/uncategorized/spice_complete/DIODE4.LIB:1463: broken: ngspice (fwd bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench 
- `A15TB60` (Toshiba), kicad/uncategorized/spice_complete/DIODE4.LIB:1393: broken: ngspice (fwd bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench 
- `A25TA60` (Toshiba), kicad/uncategorized/spice_complete/DIODE4.LIB:1358: broken: ngspice (fwd bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench 
- `A30TA60C` (Toshiba), kicad/uncategorized/spice_complete/DIODE4.LIB:1428: broken: ngspice (fwd bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench 
- `A50PA60C` (Toshiba), kicad/uncategorized/spice_complete/DIODE4.LIB:1498: broken: ngspice (fwd bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench 
- `A81-A230X` (unknown maker), raw/ltspice-yahoo-group/messages/Files sorted by message number/msg_102649/Radar and Thyratons/Automotive.cir:175: broken: ngspice (fwd bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench 
- `AD590` (Analog Devices), ltspice/sub/ADR.lib:3: broken: fwd bench: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench ad590 fwd   Value -0.1 below limit 
- `AU2PJ` (Vishay), raw/vishay/98530/p_au2pj.txt:7: broken: ngspice (fwd bench, raw text) failed fatally: ngspice did not finish within 12 s.; converted deck, fwd bench: Doing analysis at TEMP = 27.000000 and TNOM = 27.000000   Warning: au2
- `Batt6_SLA` (unknown maker), raw/ltspice-yahoo-group/messages/ChargerLM317/ChargerLM317/batt6_sla.sub:46: broken: ngspice crashed the worker process on this model during the fwd bench (raw vendor text) (exit code -1073741819).; converted deck, fwd bench: Note: No compatibility mode selected!  
- `Batt_SLA` (unknown maker), raw/ltspice-yahoo-group/lib/batt_SLA/batt_SLA.sub:40: broken: ngspice (fwd bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Error: malloc: can't allocate 
- ... 158 more in `catalog/diode.json`

### jfet
- `ATF551_XN` (unknown maker), raw/ltspice-yahoo-group/messages/Files sorted by message number/msg_33316/ATF551_XN.sub:2: broken: op bench: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench atf551_xn op   Error: unknown subckt
- `BATF34143` (unknown maker), raw/kraus-spice-model-cd/Mixed Part List/Transistors_and_FETs/atf34143.lib:26: broken: op bench: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench batf34143 op   Error: unknown subckt
- `driver` (unknown maker), raw/gh-gnucap-gnucap-models/ngspice17/ref/mesosc.cir.out:16: broken: op bench: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench driver op   Error: unknown subckt: x
- `emic` (unknown maker), kicad/uncategorized/Bordodynovs Electronics Lib/sub/emic.sub:9: broken: ngspice (transfer bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model b
- `emic` (unknown maker), raw/ltspice-yahoo-group/lib/Lib/ELECTRET MICROPHONE/emic.sub:9: broken: ngspice (transfer bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model b
- `emic` (unknown maker), raw/ltspice-yahoo-group/lib/micelectret1_test1/emic1.sub:9: broken: ngspice (transfer bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model b
- `emic1` (unknown maker), kicad/uncategorized/Bordodynovs Electronics Lib/sub/emic.sub:68: broken: ngspice (transfer bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model b
- `GAS` (unknown maker), kicad/uncategorized/spice_complete/DEVICE.LIB:245: broken: transfer bench: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench gas transfer   Error: unknown 
- `mesmod` (unknown maker), raw/gh-gnucap-gnucap-models/spice3f5/mes/PaR.ckt:13: broken: op bench: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench mesmod op   Error: unknown subckt: x
- `mesmod` (unknown maker), raw/gh-gnucap-gnucap-models/spice3f5/mes/mpar.ckt:12: broken: op bench: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench mesmod op   Error: unknown subckt: x
- `NE325S01/CEL` (NEC), raw/kraus-spice-model-cd/Vendor List/NEC/Spice/GaAsFETs/ne325s01.cir:40: broken: transfer bench: Doing analysis at TEMP = 27.000000 and TNOM = 27.000000   Using SPARSE 1.3 as Direct Linear Solver   Note: Starting dynamic gmin stepping   Warning: Dynamic gmin st
- `NE33200/CEL` (NEC), raw/kraus-spice-model-cd/Vendor List/NEC/Spice/GaAsFETs/ne33200.cir:29: broken: ngspice (transfer bench, raw text) failed fatally: Doing analysis at TEMP = 27.000000 and TNOM = 27.000000   Using SPARSE 1.3 as Direct Linear Solver   Note: Starting dynamic gmin 
- `NE71300N/CEL` (NEC), raw/kraus-spice-model-cd/Vendor List/NEC/Spice/GaAsFETs/ne71300n.cir:31: broken: transfer bench: Doing analysis at TEMP = 27.000000 and TNOM = 27.000000   Using SPARSE 1.3 as Direct Linear Solver   Note: Starting dynamic gmin stepping   Warning: singular matrix
- `NE721S01/CEL` (NEC), raw/kraus-spice-model-cd/Vendor List/NEC/Spice/GaAsFETs/ne721s01.cir:40: broken: transfer bench: Doing analysis at TEMP = 27.000000 and TNOM = 27.000000   Using SPARSE 1.3 as Direct Linear Solver   Note: Starting dynamic gmin stepping   Warning: Dynamic gmin st
- `NE76038` (NEC), raw/kraus-spice-model-cd/Vendor List/NEC/Spice/GaAsFETs/ne76038.lib:6: broken: op bench: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench ne76038 op   Error: unknown subckt: 
- ... 3 more in `catalog/jfet.json`

### led
- `H11F1M` (unknown maker), kicad/uncategorized/Bordodynovs Electronics Lib/sub/H11F1M.sub:1: broken: ngspice (op bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench h
- `H11F1M_AB` (unknown maker), kicad/uncategorized/Bordodynovs Electronics Lib/sub/H11F1M_AB.sub:1: broken: ngspice (op bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench h
- `Led_Ldr` (Fairchild), kicad/uncategorized/Bordodynovs Electronics Lib/sub/Led_Ldr.lib:3: broken: ngspice (op bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Error: bad syntax in line 7   g
- `nsl-32sr3` (unknown maker), kicad/uncategorized/Bordodynovs Electronics Lib/sub/NSL-32SR3.sub:1: broken: ngspice (op bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   ERROR: mal formed resistor inst

### logic
- `4046` (unknown maker), raw/gh-GLuisF-LTspice/lib/sym/Robertugo/Modelos/Pll/4046/Ag06/X4046.Lib:2: broken: ngspice (probe_lo bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   warning, can't find model
- `4046` (unknown maker), raw/gh-GLuisF-LTspice/lib/sym/Robertugo/Modelos/Pll/4046/Sep06/x4046.lib:2: broken: ngspice (probe_lo bench, raw text) failed fatally: oops Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   warning, can't find 
- `4046Vco` (unknown maker), raw/gh-GLuisF-LTspice/lib/sym/Robertugo/Modelos/Pll/4046/46VcoOld/4046Vco.Old/vco4046.sub:8: broken: ngspice (probe_lo bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model b
- `4046Vco` (unknown maker), raw/gh-GLuisF-LTspice/lib/sym/Robertugo/Modelos/Pll/4046/46VcoOld/vco4046.sub:6: broken: ngspice (probe_lo bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model b
- `4049UB` (Hitachi), raw/ltspice-yahoo-group/lib/TUBE/TUBE/HIFI_LIB.LIB:2800: broken: ngspice (probe_lo bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model b
- `4050THM` (Fairchild), raw/kraus-spice-model-cd/Vendor List/Fairchild/ND/NDB4050.lib:29: broken: E_rjc: TABLE has 85 values; it needs (x, y) pairs. (raw text also fails: probe_lo bench: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selecte
- `4051` (Texas Instruments (National)), kicad/uncategorized/Bordodynovs Electronics Lib/sub/SwitchAna.Lib:413: broken: ngspice (probe_lo bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model b
- `4051a` (Texas Instruments (National)), kicad/uncategorized/Bordodynovs Electronics Lib/sub/SwitchAna.Lib:256: broken: probe_lo bench: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench 4051a probe_lo   Error: unknow
- `4052` (Texas Instruments (National)), kicad/uncategorized/Bordodynovs Electronics Lib/sub/SwitchAna.Lib:426: broken: ngspice (probe_lo bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model b
- `4052a` (Texas Instruments (National)), kicad/uncategorized/Bordodynovs Electronics Lib/sub/SwitchAna.Lib:305: broken: probe_lo bench: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench 4052a probe_lo   Error: unknow
- `4053` (Texas Instruments (National)), kicad/uncategorized/Bordodynovs Electronics Lib/sub/SwitchAna.Lib:455: broken: ngspice (probe_lo bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model b
- `4053a` (Texas Instruments (National)), kicad/uncategorized/Bordodynovs Electronics Lib/sub/SwitchAna.Lib:360: broken: probe_lo bench: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench 4053a probe_lo   Error: unknow
- `54164` (unknown maker), kicad/Digital Logic/5400.LIB:1986: broken: ngspice (probe_lo bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model b
- `54hc164` (Texas Instruments), kicad/Digital Logic/54hcxx.lib:771: broken: ngspice (probe_lo bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model b
- `54L121` (unknown maker), raw/kraus-spice-model-cd/Vendor List/Spice-Models-collection/1_shot.lib:387: broken: PSpice digital U-device  UQx  (ISX) could not be converted (node count does not match the primitive). (raw text also fails: probe_lo bench: Error: there aren't any circuits loaded.
- ... 240 more in `catalog/logic.json`

### nmos
- `POWERMOS1` (Texas Instruments), raw/ti-pspice/SNVMB14/LM5170-Q1_PSPICE_TRANS/LM5170-Q1_TRANS.lib:2696: encrypted: Cadence-encrypted; fails in PSpice: ERROR(ORPSIM-16362): Name on .ENDS does not match .SUBCKT (at: .ends POWERMOS)
- `$EKV_N` (unknown maker), raw/microcap-12/utility2.lib:211: broken: transfer bench: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench $ekv_n transfer   Warning: Mod
- `114813` (Advanced Linear Devices), raw/ltspice-yahoo-group/lib/ALD21XXYY_test/11XXYY.lib:256: broken: Runs (converted), but does not behave like a nmos with pins 1 2 3 4 5: as N-channel: drain current 7.493e-4 A at Vgs = 0 is not off (max 3.383e-2 A); as P-channel: drain current 3.
- `114813` (Advanced Linear Devices), raw/ltspice-yahoo-group/lib/ALD21XXYY_test/21XXYY.lib:294: broken: Runs (converted), but does not behave like a nmos with pins 1 2 3 4 5: as N-channel: drain current 7.674e-4 A at Vgs = 0 is not off (max 3.642e-2 A); as P-channel: drain current 3.
- `114835` (Advanced Linear Devices), raw/ltspice-yahoo-group/lib/ALD21XXYY_test/11XXYY.lib:286: broken: Runs (converted), but does not behave like a nmos with pins 1 2 3 4 5: as N-channel: drain current 4.396e-3 A at Vgs = 0 is not off (max 4.380e-2 A); as P-channel: drain current 4.
- `114835` (Advanced Linear Devices), raw/ltspice-yahoo-group/lib/ALD21XXYY_test/21XXYY.lib:322: broken: Runs (converted), but does not behave like a nmos with pins 1 2 3 4 5: as N-channel: drain current 4.671e-3 A at Vgs = 0 is not off (max 4.713e-2 A); as P-channel: drain current 4.
- `214804` (Advanced Linear Devices), raw/ltspice-yahoo-group/lib/ALD21XXYY_test/21XXYY.lib:546: broken: Runs (converted), but does not behave like a nmos with pins 1 2 3 4 5: as N-channel: threshold 0.025 V is not plausible; as P-channel: drain current 5.898e-2 A at Vgs = 0 is not of
- `214813` (Advanced Linear Devices), raw/ltspice-yahoo-group/lib/ALD21XXYY_test/21XXYY.lib:574: broken: Runs (converted), but does not behave like a nmos with pins 1 2 3 4 5: as N-channel: drain current 1.768e-3 A at Vgs = 0 is not off (max 6.818e-2 A); as P-channel: drain current 6.
- `214835` (Advanced Linear Devices), raw/ltspice-yahoo-group/lib/ALD21XXYY_test/21XXYY.lib:602: broken: Runs (converted), but does not behave like a nmos with pins 1 2 3 4 5: as N-channel: drain current 1.021e-2 A at Vgs = 0 is not off (max 8.695e-2 A); as P-channel: drain current 8.
- `216904` (Advanced Linear Devices), raw/ltspice-yahoo-group/lib/ALD21XXYY_test/21XXYY.lib:798: broken: Runs (converted), but does not behave like a nmos with pins 1 2 3 4 5: as N-channel: threshold 0.025 V is not plausible; as P-channel: drain current 5.898e-2 A at Vgs = 0 is not of
- `216913` (Advanced Linear Devices), raw/ltspice-yahoo-group/lib/ALD21XXYY_test/21XXYY.lib:826: broken: Runs (converted), but does not behave like a nmos with pins 1 2 3 4 5: as N-channel: drain current 1.768e-3 A at Vgs = 0 is not off (max 6.818e-2 A); as P-channel: drain current 6.
- `216935` (Advanced Linear Devices), raw/ltspice-yahoo-group/lib/ALD21XXYY_test/21XXYY.lib:854: broken: Runs (converted), but does not behave like a nmos with pins 1 2 3 4 5: as N-channel: drain current 1.021e-2 A at Vgs = 0 is not off (max 8.695e-2 A); as P-channel: drain current 8.
- `21x8yy` (Advanced Linear Devices), raw/ltspice-yahoo-group/lib/ALD21XXYY_test/21XXYY.lib:630: broken: ngspice (transfer bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model b
- `21x9yy` (Advanced Linear Devices), raw/ltspice-yahoo-group/lib/ALD21XXYY_test/21XXYY.lib:882: broken: ngspice (transfer bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model b
- `2N7002THM` (Fairchild), raw/kraus-spice-model-cd/Vendor List/Fairchild/2N/2N7002.lib:31: broken: transfer bench: Reducing trtol to 1 for xspice 'A' devices   Doing analysis at TEMP = 27.000000 and TNOM = 27.000000   Using SPARSE 1.3 as Direct Linear Solver   Warning: singular 
- ... 1082 more in `catalog/nmos.json`

### npn
- `2N5061` (ON Semiconductor), raw/ltspice-yahoo-group/lib/Lib/Thyristors/scr.lib:34: broken: gummel bench: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench 2n5061 gummel   Error on line 9 
- `40041AMP` (Texas Instruments), raw/ti-pspice/SLVJ008/TPS40040_PSpice-AVG-Oct-09-2008/tps40040avg.lib:61: broken: gummel bench: Doing analysis at TEMP = 27.000000 and TNOM = 27.000000   Fatal error: instance v.xdut.v11 is a shorted VSRC   doAnalyses: operation not supported   run simulation(s)
- `BFG235x` (Siemens), kicad/uncategorized/spice_complete/S_RFBJT.LIB:1114: broken:  T236  is used but defined nowhere in ./sources/models/KiCad-Spice-Library/Models/uncategorized/spice_complete/S_RFBJT.LIB or its includes.
- `BPX81` (Osram), raw/microcap-12/osram.lib:4099: broken: ngspice (out bench, raw text) failed fatally: Doing analysis at TEMP = 27.000000 and TNOM = 27.000000   Using SPARSE 1.3 as Direct Linear Solver   Warning: singular matrix:  check 
- `BPX8x` (Osram), raw/microcap-12/osram.lib:4087: broken: ngspice (out bench, raw text) failed fatally: Doing analysis at TEMP = 27.000000 and TNOM = 27.000000   Using SPARSE 1.3 as Direct Linear Solver   Warning: singular matrix:  check 
- `BRF340` (Infineon), raw/kraus-spice-model-cd/Vendor List/Infineon/RF-Transistors/SPICE_S-Param_BFR340F_x/BFR340.txt:8: broken: gummel bench: Doing analysis at TEMP = 27.000000 and TNOM = 27.000000   Using SPARSE 1.3 as Direct Linear Solver   Warning: singular matrix:  check node qdut#collCX   Note: Startin
- `CNY17F3M` (unknown maker), raw/ltspice-yahoo-group/lib/Test_Optocoupler/Test_Optocoupler/CNY17F3M.txt:1: broken: ngspice (gummel bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model ben
- `DI_MMSTA13` (Diodes Incorporated), raw/gl-forregister84-ltspice/bordodynov_lib/unfinished_x/lib/cmp/_lib/Transistor (BJT) Master Table.spice.txt:10140: broken:  DSUB  is used but defined nowhere in ./library/raw/gl-forregister84-ltspice/bordodynov_lib/unfinished_x/lib/cmp/_lib/Transistor (BJT) Master Table
- `DI_MMSTA13` (Diodes Incorporated), raw/kraus-spice-model-cd/Vendor List/Diodes Incorporated/Spice/spicemodels_darlington_transistors.txt:119: broken:  DSUB  is used but defined nowhere in ./library/raw/kraus-spice-model-cd/Vendor List/Diodes Incorporated/Spice/spicemodels_darlington_transistors.t
- `DI_MMSTA13` (Diodes Incorporated), raw/ltspice-yahoo-group/lib/spicemodels_all_2B/spicemodels_all_2.txt:19026: broken:  DSUB  is used but defined nowhere in ./library/raw/ltspice-yahoo-group/lib/spicemodels_all_2B/spicemodels_all_2.txt or its includes.
- `DI_MMSTA14` (Diodes Incorporated), raw/gl-forregister84-ltspice/bordodynov_lib/unfinished_x/lib/cmp/_lib/Transistor (BJT) Master Table.spice.txt:10154: broken:  DSUB  is used but defined nowhere in ./library/raw/gl-forregister84-ltspice/bordodynov_lib/unfinished_x/lib/cmp/_lib/Transistor (BJT) Master Table
- `DI_MMSTA14` (Diodes Incorporated), raw/kraus-spice-model-cd/Vendor List/Diodes Incorporated/Spice/spicemodels_darlington_transistors.txt:132: broken:  DSUB  is used but defined nowhere in ./library/raw/kraus-spice-model-cd/Vendor List/Diodes Incorporated/Spice/spicemodels_darlington_transistors.t
- `DI_MMSTA14` (Diodes Incorporated), raw/ltspice-yahoo-group/lib/spicemodels_all_2B/spicemodels_all_2.txt:19040: broken:  DSUB  is used but defined nowhere in ./library/raw/ltspice-yahoo-group/lib/spicemodels_all_2B/spicemodels_all_2.txt or its includes.
- `DII_MMBT6427` (Diodes Incorporated), raw/gh-lucasmoraeseng-CanisTech_LTSpice/bkp_Ltspice_org/Vendor List/Diodes Incorporated/Spice/spicemodels_darlington_transistors.txt:3: broken:  DSUB  is used but defined nowhere in ./library/raw/gh-lucasmoraeseng-CanisTech_LTSpice/bkp_Ltspice_org/Vendor List/Diodes Incorporated/Spice/spice
- `DII_MMBT6427` (Diodes Incorporated), raw/gl-forregister84-ltspice/bordodynov_lib/unfinished_x/lib/cmp/_lib/Transistor (BJT) Master Table.spice.txt:9437: broken:  DSUB  is used but defined nowhere in ./library/raw/gl-forregister84-ltspice/bordodynov_lib/unfinished_x/lib/cmp/_lib/Transistor (BJT) Master Table
- ... 63 more in `catalog/npn.json`

### opamp
- `COMP` (Texas Instruments), raw/ti-pspice/SLAM066/TPA2034D1_PSPICE_AIO/tpa2034d1.lib:206: encrypted: Cadence-encrypted; fails in PSpice: ERROR(ORPSIM-16362): Name on .ENDS does not match .SUBCKT (at: .ENDS COM)
- `HPA_COMP` (Texas Instruments), raw/ti-pspice/SNOM562/LP2996A_TRANS.LIB:613: encrypted: Cadence-encrypted; fails in PSpice: PSpice returned no data.
- `LM10011_TRANS` (Texas Instruments), raw/ti-pspice/SNVMAC4/LM10011_PSPICE_TRANS/LM10011_TRANS.LIB:41: encrypted: Cadence-encrypted; fails in PSpice: PSpice did not finish this circuit within 60 s.
- `LM21212-1_AVG` (Texas Instruments), raw/ti-pspice/SNVM395/LM21212-1_PSPICE_AVG/LM21212-1_AVG.LIB:41: encrypted: Cadence-encrypted; fails in PSpice: ERROR -- Convergence problem in DC sweep
- `LM21212-1_TRANS` (Texas Instruments), raw/ti-pspice/SNVM394/LM21212-1_PSPICE_TRANS/LM21212-1_TRANS.LIB:41: encrypted: Cadence-encrypted; fails in PSpice: PSpice did not finish this circuit within 60 s.
- `LM21212-1_TRANS` (Texas Instruments), raw/ti-pspice/SNVMAC4/LM10011_PSPICE_TRANS/LM21212-1_TRANS.LIB:41: encrypted: Cadence-encrypted; fails in PSpice: PSpice did not finish this circuit within 60 s.
- `LM21215_AVG` (Texas Instruments), raw/ti-pspice/SNVM399/LM21215_PSPICE_AVG/LM21215_AVG.LIB:41: encrypted: Cadence-encrypted; fails in PSpice: ERROR -- Convergence problem in DC sweep
- `LM22670-5P0_TRANS` (Texas Instruments), raw/ti-pspice/SNVM151/LM22670-5.0_PSPICE_TRANS/LM22670-5.0_TRANS.LIB:41: encrypted: Cadence-encrypted; fails in PSpice: PSpice did not finish this circuit within 60 s.
- `LM22670-ADJ_TRANS` (Texas Instruments), raw/ti-pspice/SNVM231/LM22670-ADJ_PSPICE_TRANS/LM22670-ADJ_TRANS.LIB:41: encrypted: Cadence-encrypted; fails in PSpice: PSpice did not finish this circuit within 60 s.
- `LM22671-5P0_TRANS` (Texas Instruments), raw/ti-pspice/SNVM234/LM22671-5.0_PSPICE_TRANS/LM22671-5.0_TRANS.LIB:41: encrypted: Cadence-encrypted; fails in PSpice: PSpice did not finish this circuit within 60 s.
- `LM22671-ADJ_TRANS` (Texas Instruments), raw/ti-pspice/SNVM277/LM22671-ADJ_PSPICE_TRANS/LM22671-ADJ_TRANS.LIB:41: encrypted: Cadence-encrypted; fails in PSpice: PSpice did not finish this circuit within 60 s.
- `LM22672-ADJ_TRANS` (Texas Instruments), raw/ti-pspice/SNVM320/LM22672-ADJ_PSPICE_TRANS/LM22672-ADJ_TRANS.LIB:59: encrypted: Cadence-encrypted; fails in PSpice: PSpice did not finish this circuit within 60 s.
- `LM22673-5P0_TRANS` (Texas Instruments), raw/ti-pspice/SNVM182/LM22673-5.0_PSPICE_TRANS/LM22673-5.0_TRANS.LIB:41: encrypted: Cadence-encrypted; fails in PSpice: PSpice did not finish this circuit within 60 s.
- `LM22673-ADJ_TRANS` (Texas Instruments), raw/ti-pspice/SNVM280/LM22673-ADJ_PSPICE_TRANS/LM22673-ADJ_TRANS.LIB:41: encrypted: Cadence-encrypted; fails in PSpice: PSpice did not finish this circuit within 60 s.
- `LM22674-5p0_TRANS` (Texas Instruments), raw/ti-pspice/SNVM177/LM22674-5.0_PSPICE_TRANS/LM22674-5.0_TRANS.LIB:41: encrypted: Cadence-encrypted; fails in PSpice: PSpice did not finish this circuit within 60 s.
- ... 884 more in `catalog/opamp.json`

### other
- `40200driver` (Texas Instruments), raw/ti-pspice/SLVM070/TPS40200_PSPICE_TRANS_11_NOV_2008_BUCK/tps40200p.lib:195: encrypted: Cadence-encrypted; fails in PSpice: skipped: another bench of this model did not finish in time
- `749050010A` (Wurth Elektronik), raw/wurth-pspice/library/WE-LAN10G.lib:24: encrypted: Cadence-encrypted; fails in PSpice: PSpice did not finish this circuit within 60 s.
- `749050010U` (Wurth Elektronik), raw/wurth-pspice/library/WE-LAN10G.lib:1229: encrypted: Cadence-encrypted; fails in PSpice: skipped: another bench of this model did not finish in time
- `749050017` (Wurth Elektronik), raw/wurth-pspice/library/WE-LAN10G.lib:2044: encrypted: Cadence-encrypted; fails in PSpice: skipped: another bench of this model did not finish in time
- `749050018` (Wurth Elektronik), raw/wurth-pspice/library/WE-LAN10G.lib:5530: encrypted: Cadence-encrypted; fails in PSpice: skipped: another bench of this model did not finish in time
- `749052011` (Wurth Elektronik), raw/wurth-pspice/library/WE-LAN10G.lib:8391: encrypted: Cadence-encrypted; fails in PSpice: skipped: another bench of this model did not finish in time
- `749052012` (Wurth Elektronik), raw/wurth-pspice/library/WE-LAN10G.lib:36728: encrypted: Cadence-encrypted; fails in PSpice: skipped: another bench of this model did not finish in time
- `749052014` (Wurth Elektronik), raw/wurth-pspice/library/WE-LAN10G.lib:41185: encrypted: Cadence-encrypted; fails in PSpice: skipped: another bench of this model did not finish in time
- `749052050` (Wurth Elektronik), raw/wurth-pspice/library/WE-LAN10G.lib:42108: encrypted: Cadence-encrypted; fails in PSpice: skipped: another bench of this model did not finish in time
- `749052051` (Wurth Elektronik), raw/wurth-pspice/library/WE-LAN10G.lib:67589: encrypted: Cadence-encrypted; fails in PSpice: skipped: another bench of this model did not finish in time
- `749053010` (Wurth Elektronik), raw/wurth-pspice/library/WE-LAN10G.lib:74890: encrypted: Cadence-encrypted; fails in PSpice: skipped: another bench of this model did not finish in time
- `749053011` (Wurth Elektronik), raw/wurth-pspice/library/WE-LAN10G.lib:77812: encrypted: Cadence-encrypted; fails in PSpice: PSpice did not finish this circuit within 60 s.
- `749053012` (Wurth Elektronik), raw/wurth-pspice/library/WE-LAN10G.lib:80960: encrypted: Cadence-encrypted; fails in PSpice: skipped: another bench of this model did not finish in time
- `749053013` (Wurth Elektronik), raw/wurth-pspice/library/WE-LAN10G.lib:83251: encrypted: Cadence-encrypted; fails in PSpice: skipped: another bench of this model did not finish in time
- `749054010` (Wurth Elektronik), raw/wurth-pspice/library/WE-LAN10G.lib:85656: encrypted: Cadence-encrypted; fails in PSpice: skipped: another bench of this model did not finish in time
- ... 6672 more in `catalog/other.json`

### pmos
- `Si7148DP_2` (Texas Instruments), raw/ti-regulators/LM25118/SNVM212_lm25118_trans.lib:599: encrypted: Cadence-encrypted; fails in PSpice: ERROR(ORPSIM-15142): Node XDUT.g is floating
- `$EKV_P` (unknown maker), raw/microcap-12/utility2.lib:279: broken: transfer bench: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench $ekv_p transfer   Warning: Mod
- `ACPL-P343-000E` (unknown maker), raw/bordodynov/lib/lib/sub/ACPL-P343-000E.sub:1: broken: Runs (works), but does not behave like a pmos with pins AN CA VEE VOUT VCC: as P-channel: drain current only 6.766e-9 A at  Vgs  = 10 V; as N-channel: drain current 5.559e-1 A at V
- `ADP16xa` (Analog Devices), ltspice/sub/ADP16x.lib:3: broken: transfer bench: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench adp16xa transfer   Error on li
- `ADP16xad` (Analog Devices), ltspice/sub/ADP16x.lib:24: broken: transfer bench: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench adp16xad transfer   Error on l
- `ADP16xf` (Analog Devices), ltspice/sub/ADP16x.lib:46: broken: ngspice (transfer bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model b
- `ADP16xfd` (Analog Devices), ltspice/sub/ADP16x.lib:69: broken: ngspice (transfer bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model b
- `ANALOGSW` (Texas Instruments (National)), kicad/uncategorized/Bordodynovs Electronics Lib/sub/SwitchAna.Lib:533: broken: transfer bench: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench analogsw transfer   Error on l
- `CSD22202W15` (Texas Instruments), raw/ti-pspice/SLPM141/CSD22202W15.lib:43: broken: Runs (converted), but does not behave like a pmos with pins 1 2 3: as P-channel: drain current 1.371e-1 A at Vgs = 0 is not off (max 9.990e-1 A); as N-channel: drain current 9.296e
- `CSD22204W` (Texas Instruments), raw/ti-pspice/SLPM148/CSD22204W.LIB:51: broken: ngspice (transfer bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model b
- `csd22205L` (Texas Instruments), raw/ti-pspice/SLPM298/CSD22205L.LIB:45: broken: ngspice (transfer bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model b
- `csd22206w` (Texas Instruments), raw/ti-pspice/SLPM287/CSD22206W.lib:46: broken: ngspice (transfer bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model b
- `CSD23280F3` (Texas Instruments), raw/ti-pspice/SLPM175/CSD23280F3.LIB:55: broken: ngspice (transfer bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model b
- `CSD23285F5` (Texas Instruments), raw/ti-pspice/SLPM195/CSD23285F5.LIB:48: broken: ngspice (transfer bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model b
- `CSD23381F4` (Texas Instruments), raw/ti-pspice/SLPM089/CSD23381F4.LIB:44: broken: ngspice (transfer bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model b
- ... 203 more in `catalog/pmos.json`

### pnp
- `AtoD_STD` (Analog Devices), raw/microcap-12/analog.lib:76997: broken: ngspice (gummel bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   warning, model type mismatc
- `AtoD_STD_AD` (Analog Devices), raw/microcap-12/analog.lib:71562: broken: ngspice (gummel bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   warning, model type mismatc
- `BC856c` (Diotec), raw/diotec/bc856c/bc856c_spice.lib:14: broken: Runs (converted), but does not behave like a pnp with pins E B C: as PNP: no current gain (hFE 1.000, Ic 1.001e-4 A at Ib = 100 µA); as NPN: no current gain (hFE -0.333, Ic -3.331e
- `DII_MMBTA63` (Diodes Incorporated), raw/gl-forregister84-ltspice/bordodynov_lib/unfinished_x/lib/cmp/_lib/Transistor (BJT) Master Table.spice.txt:9570: broken:  DSUB  is used but defined nowhere in ./library/raw/gl-forregister84-ltspice/bordodynov_lib/unfinished_x/lib/cmp/_lib/Transistor (BJT) Master Table
- `DII_MMBTA63` (Diodes Incorporated), raw/kraus-spice-model-cd/Vendor List/Diodes Incorporated/Spice/spicemodels_darlington_transistors.txt:80: broken:  DSUB  is used but defined nowhere in ./library/raw/kraus-spice-model-cd/Vendor List/Diodes Incorporated/Spice/spicemodels_darlington_transistors.t
- `DII_MMBTA63` (Diodes Incorporated), raw/ltspice-yahoo-group/lib/spicemodels_all_2B/spicemodels_all_2.txt:18730: broken:  DSUB  is used but defined nowhere in ./library/raw/ltspice-yahoo-group/lib/spicemodels_all_2B/spicemodels_all_2.txt or its includes.
- `DII_MMBTA64` (Diodes Incorporated), raw/kraus-spice-model-cd/Vendor List/Diodes Incorporated/Spice/spicemodels_darlington_transistors.txt:93: broken:  DSUB  is used but defined nowhere in ./library/raw/kraus-spice-model-cd/Vendor List/Diodes Incorporated/Spice/spicemodels_darlington_transistors.t
- `DII_MMBTA64` (Diodes Incorporated), raw/ltspice-yahoo-group/lib/spicemodels_all_2B/spicemodels_all_2.txt:18744: broken:  DSUB  is used but defined nowhere in ./library/raw/ltspice-yahoo-group/lib/spicemodels_all_2B/spicemodels_all_2.txt or its includes.
- `DII_MMSTA63` (Diodes Incorporated), raw/kraus-spice-model-cd/Vendor List/Diodes Incorporated/Spice/spicemodels_darlington_transistors.txt:145: broken:  DSUB  is used but defined nowhere in ./library/raw/kraus-spice-model-cd/Vendor List/Diodes Incorporated/Spice/spicemodels_darlington_transistors.t
- `DII_MMSTA63` (Diodes Incorporated), raw/ltspice-yahoo-group/lib/spicemodels_all_2B/spicemodels_all_2.txt:19054: broken:  DSUB  is used but defined nowhere in ./library/raw/ltspice-yahoo-group/lib/spicemodels_all_2B/spicemodels_all_2.txt or its includes.
- `DII_MMSTA64` (Diodes Incorporated), raw/kraus-spice-model-cd/Vendor List/Diodes Incorporated/Spice/spicemodels_darlington_transistors.txt:158: broken:  DSUB  is used but defined nowhere in ./library/raw/kraus-spice-model-cd/Vendor List/Diodes Incorporated/Spice/spicemodels_darlington_transistors.t
- `DII_MMSTA64` (Diodes Incorporated), raw/ltspice-yahoo-group/lib/spicemodels_all_2B/spicemodels_all_2.txt:19068: broken:  DSUB  is used but defined nowhere in ./library/raw/ltspice-yahoo-group/lib/spicemodels_all_2B/spicemodels_all_2.txt or its includes.
- `MMBTA56-AQ` (Diotec), raw/diotec/mmbta56-aq/mmbta56-aq_spice.lib:14: broken: Runs (converted), but does not behave like a pnp with pins E B C: as PNP: no current gain (hFE 1.000, Ic 1.001e-4 A at Ib = 100 µA); as NPN: no current gain (hFE -0.333, Ic -3.331e
- `MMBTRA104SS` (Diotec), raw/diotec/mmbtra104ss/mmbtra104ss_spice.lib:14: broken: Runs (converted), but does not behave like a pnp with pins In Out Gnd: as PNP: no current gain (hFE 1.016, Ic 1.016e-4 A at Ib = 100 µA); as NPN: no current gain (hFE 0.282, Ic 2.8
- `mod1_pnp` (IHP), rawfix/cat/ihp/models/sg13g2_dschottky_nbl1_mod.lib:58: broken: ngspice (gummel bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model ben
- ... 13 more in `catalog/pnp.json`

### reference
- `REF6045` (Texas Instruments), raw/ti-pspice/SBOMBX7/REF6050.LIB:15: encrypted: Cadence-encrypted; fails in PSpice: skipped: another bench of this model did not finish in time
- `REF6045_50` (Texas Instruments), raw/ti-pspice/SBOMBX7/REF6050.LIB:23: encrypted: Cadence-encrypted; fails in PSpice: skipped: another bench of this model did not finish in time
- `REF6050` (Texas Instruments), raw/ti-pspice/SBOMBX7/REF6050.LIB:7: encrypted: Cadence-encrypted; fails in PSpice: PSpice did not finish this circuit within 60 s.
- `608PWM` (unknown maker), raw/microcap-12/smps_cb.lib:41: broken: line bench: Reducing trtol to 1 for xspice 'A' devices   Doing analysis at TEMP = 27.000000 and TNOM = 27.000000   Fatal error: instance e.xdut.e2 is a shorted VCVS   doAnalyses: o
- `AZ431` (ON Semiconductor), raw/ltspice-yahoo-group/lib/KA7805_alternative/KA7805_alternative/AZ431.cir:6: broken: ngspice (line bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench
- `LM4041_N_ADJC1P233` (Texas Instruments), rawfix/cat/ti/SNOM528/LM4041-NADJ_C1P233_PSPICE_TRANS/LM4041_N_ADJC1P233_TRANS.lib:36: broken: Runs (works), but no pin order tried gives a reference voltage of 0.5-12 V (shunt from 2.2 kΩ, series into 10 kΩ; pins FB V+ V-).
- `LM4041_N_ADJD1P233` (Texas Instruments), rawfix/cat/ti/SNOM527/LM4041-NADJ_D1P233_PSPICE_TRANS/LM4041_N_ADJD1P233_TRANS.lib:36: broken: Runs (works), but no pin order tried gives a reference voltage of 0.5-12 V (shunt from 2.2 kΩ, series into 10 kΩ; pins FB V+ V-).
- `LT1236-10` (Analog Devices (Linear Technology)), ltspice/sub/LTC4.lib:1322: broken: Runs (converted), but no pin order tried gives a reference voltage of 0.5-12 V (shunt from 2.2 kΩ, series into 10 kΩ; pins 1 2 3).
- `LT1236-10` (Analog Devices (Linear Technology)), raw/gh-mainster-LTspiceWorkspace/LTspice_librarys/lib_replacement/sub/LTC4.lib:1367: broken: Runs (converted), but no pin order tried gives a reference voltage of 0.5-12 V (shunt from 2.2 kΩ, series into 10 kΩ; pins 1 2 3).
- `LT1236-5` (Analog Devices (Linear Technology)), ltspice/sub/LTC4.lib:1296: broken: Runs (converted), but no pin order tried gives a reference voltage of 0.5-12 V (shunt from 2.2 kΩ, series into 10 kΩ; pins 1 2 3).
- `LT1236-5` (Analog Devices (Linear Technology)), raw/gh-mainster-LTspiceWorkspace/LTspice_librarys/lib_replacement/sub/LTC4.lib:1341: broken: Runs (converted), but no pin order tried gives a reference voltage of 0.5-12 V (shunt from 2.2 kΩ, series into 10 kΩ; pins 1 2 3).
- `REF1635` (Analog Devices (Linear Technology)), kicad/uncategorized/spice_complete/LTC_ampliop.lib:12770: broken: line bench: Reducing trtol to 1 for xspice 'A' devices   Doing analysis at TEMP = 27.000000 and TNOM = 27.000000   Using SPARSE 1.3 as Direct Linear Solver   Note: Starting dynamic
- `REF1635` (Analog Devices (Linear Technology)), raw/ltspice-yahoo-group/messages/LTC/LTC.lib:11243: broken: line bench: Reducing trtol to 1 for xspice 'A' devices   Doing analysis at TEMP = 27.000000 and TNOM = 27.000000   Using SPARSE 1.3 as Direct Linear Solver   Note: Starting dynamic
- `REF191` (Analog Devices), kicad/uncategorized/spice_complete/AD7.LIB:514: broken: line bench: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   warning, model type mismatch in line   r1 10 4 21.18e6 rmod   Ci
- `REF35102` (Texas Instruments), raw/ti-pspice/SNAM282/REF35102_PSPICE/ref35.lib:53: broken: ngspice (line bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   ERROR: A level depth greater 
- ... 28 more in `catalog/reference.json`

### regulator
- `ANDg` (ON Semiconductor), raw/onsemi-reg/onsemi_NCV48220.lib:1087: encrypted: Cadence-encrypted; fails in PSpice: ERROR(ORPSIM-15113): Model IO_HC used by XDUT.U1 is undefined
- `LM20143_TRANS` (Texas Instruments), raw/ti-pspice/SNVM517/LM20143_TRANS.lib:40: encrypted: Cadence-encrypted; fails in PSpice: PSpice returned no data.
- `LM20145_TRANS` (Texas Instruments), raw/ti-pspice/SNVM574/LM20145_TRANS.lib:40: encrypted: Cadence-encrypted; fails in PSpice: PSpice returned no data.
- `LM25011_TRANS` (Texas Instruments), raw/ti-regulators/LM25011/SNVM168_lm25011_trans.lib:38: encrypted: Cadence-encrypted; fails in PSpice: ERROR -- Convergence problem in DC sweep
- `LM25011A_TRANS` (Texas Instruments), raw/ti-regulators/LM25011/SLVMDB6_LM25011A_TRANS.LIB:56: encrypted: Cadence-encrypted; fails in PSpice: PSpice returned no data.
- `LM25011A_TRANS_S_4` (Texas Instruments), raw/ti-regulators/LM25011/SLVMDB6_LM25011A_TRANS.LIB:198: encrypted: Cadence-encrypted; fails in PSpice: PSpice returned no data.
- `LM25011A_TRANS_S_5` (Texas Instruments), raw/ti-regulators/LM25011/SLVMDB6_LM25011A_TRANS.LIB:188: encrypted: Cadence-encrypted; fails in PSpice: PSpice returned no data.
- `LM25017` (Texas Instruments), raw/ti-regulators/LM25017/SNVM209_lm25017_trans.lib:37: encrypted: Cadence-encrypted; fails in PSpice: PSpice returned no data.
- `LM25018` (Texas Instruments), raw/ti-regulators/LM25018/SNVM210_LM25018.lib:36: encrypted: Cadence-encrypted; fails in PSpice: PSpice returned no data.
- `LM25019` (Texas Instruments), raw/ti-regulators/LM25019/SNVM211_LM25019.lib:36: encrypted: Cadence-encrypted; fails in PSpice: PSpice returned no data.
- `LM25037_TRANS` (Texas Instruments), raw/ti-pspice/SNVM034/LM25037_PSPICE_TRANS/LM25037_TRANS.LIB:59: encrypted: Cadence-encrypted; fails in PSpice: PSpice returned no data.
- `LM25088AC` (Texas Instruments), raw/ti-pspice/SNVM388/LM25088_PSPICE_AVG/LM25088_AVG.LIB:40: encrypted: Cadence-encrypted; fails in PSpice: ERROR -- Convergence problem in DC sweep
- `LM25116_AVG` (Texas Instruments), raw/ti-regulators/LM25116/SNVM354_LM25116_AVG.LIB:41: encrypted: Cadence-encrypted; fails in PSpice: PSpice returned no data.
- `LM25117_TRANS` (Texas Instruments), raw/ti-regulators/LM25117/SNVM386_LM25117_TRANS.LIB:44: encrypted: Cadence-encrypted; fails in PSpice: PSpice did not finish this circuit within 60 s.
- `LM25117AC` (Texas Instruments), raw/ti-regulators/LM25117/SNVM385_LM25117_AVG.LIB:40: encrypted: Cadence-encrypted; fails in PSpice: PSpice did not finish this circuit within 60 s.
- ... 1217 more in `catalog/regulator.json`

### schottky
- `SS12,13,14` (unknown maker), raw/kraus-spice-model-cd/Vendor List/General_Semi/Rectifiers/Schottky/ss1214.lib:2: broken: fwd bench: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   warning, can't find model 'ss12,' from line   ddut bsk 0 ss12, ar
- `SS15,16` (unknown maker), raw/kraus-spice-model-cd/Vendor List/General_Semi/Rectifiers/Schottky/ss1516.lib:2: broken: fwd bench: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   warning, can't find model 'ss15,' from line   ddut bsk 0 ss15, ar

### timer
- `LMC555` (NEC), kicad/uncategorized/Bordodynovs Electronics Lib/sub/Sborka.lib:3111: broken:  {W/20u*M}  is used but defined nowhere in ./sources/models/KiCad-Spice-Library/Models/uncategorized/Bordodynovs Electronics Lib/sub/Sborka.lib or 
- `RELAY_DPDT_BHV` (unknown maker), raw/kraus-spice-model-cd/Vendor List/Spice-Models-collection/mix_misc.lib:740: broken: ngspice (op bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   WARNING estimate_typ units do n
- `RELAY_DPDT_BHV_BOUNCE` (unknown maker), raw/kraus-spice-model-cd/Vendor List/Spice-Models-collection/mix_misc.lib:611: broken: ngspice (op bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   warning, model type mismatch in

### zener
- `TPSM82864AA0HRDMR_TRANS_L1` (Texas Instruments), raw/ti-pspice/SLUM943/tpsm82864aa0hrdmr_pspice_trans/TPSM82864AA0HRDMR_TRANS.lib:614: encrypted: Cadence-encrypted; fails in PSpice: ERROR(ORPSIM-15167): Undefined parameter: STEADY_STATE.
- `TPSM82864AA0SRDJR_TRANS_L1` (Texas Instruments), raw/ti-pspice/SLUM939/tpsm82864aa0srdjr_pspice_trans/TPSM82864AA0SRDJR_TRANS.lib:614: encrypted: Cadence-encrypted; fails in PSpice: ERROR(ORPSIM-15167): Undefined parameter: STEADY_STATE.
- `TPSM82866AA0HRDMR_TRANS_L1` (Texas Instruments), raw/ti-pspice/SLUM942/tpsm82866aa0hrdmr_pspice_trans/tpsm82866aa0hrdmr_trans.lib:614: encrypted: Cadence-encrypted; fails in PSpice: ERROR(ORPSIM-15167): Undefined parameter: STEADY_STATE.
- `TPSM82866AA0SRDJR_TRANS_L1` (Texas Instruments), raw/ti-pspice/SLUM940/tpsm82866aa0srdjr_pspice_trans/TPSM82866AA0SRDJR_TRANS.lib:614: encrypted: Cadence-encrypted; fails in PSpice: ERROR(ORPSIM-15167): Undefined parameter: STEADY_STATE.
- `BYV42-150` (Philips), raw/kraus-spice-model-cd/Vendor List/Spice-Models-collection/ediode.lib:643: broken: op bench: Doing analysis at TEMP = 27.000000 and TNOM = 27.000000   Using SPARSE 1.3 as Direct Linear Solver   Warning: singular matrix:  check node d.xdut.d1a#internal   Note: Sta
- `CAK6-170C` (Central Semiconductor), raw/central-semi/CAK6-170C.LIB:23: broken: Runs (works), but does not behave like a zener with pins 1 2: as diode: no diode forward drop at 1-10 mA in 0-5 V and no reverse breakdown (vf None); as diode: no diode forward dro
- `CAK6-190C` (Central Semiconductor), raw/central-semi/CAK6-190C.LIB:23: broken: Runs (works), but does not behave like a zener with pins 1 2: as diode: no diode forward drop at 1-10 mA in 0-5 V and no reverse breakdown (vf None); as diode: no diode forward dro
- `CAK6-240C` (Central Semiconductor), raw/central-semi/CAK6-240C.LIB:23: broken: Runs (works), but does not behave like a zener with pins 1 2: as diode: no diode forward drop at 1-10 mA in 0-5 V and no reverse breakdown (vf None); as diode: no diode forward dro
- `GDT` (unknown maker), kicad/uncategorized/Bordodynovs Electronics Lib/sub/gdt.sub:7: broken: ngspice (fwd bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench 
- `IXBH28N170` (IXYS), raw/microcap-12/ixys.lib:74: broken: .model IXBH28N170 NIGBT: PSpice IGBT models have no ngspice device. (raw text also fails: op bench: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility mo
- `IXBH6N170` (IXYS), raw/microcap-12/ixys.lib:147: broken: .model IXBH6N170 NIGBT: PSpice IGBT models have no ngspice device. (raw text also fails: op bench: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility mod
- `LMZ23610_AVG` (Texas Instruments), raw/ti-pspice/SNVM054/LMZ23610_PSPICE_AVG/LMZ23610_AVG.LIB:34: broken: ngspice (op bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench l
- `SFH203FA` (NEC), kicad/uncategorized/Bordodynovs Electronics Lib/sub/Sborka.lib:2914: broken: ngspice (op bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench s
- `sfh2400` (NEC), kicad/uncategorized/Bordodynovs Electronics Lib/sub/Sborka.lib:2683: broken: ngspice (op bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench s
- `sfh2400_4` (NEC), kicad/uncategorized/Bordodynovs Electronics Lib/sub/Sborka.lib:2699: broken: ngspice (op bench, raw text) failed fatally: Note: gnd in a subcircuit is not set to 0 automatically   Note: Compatibility modes selected: ps lt a   Circuit: * bspice model bench s
- ... 3 more in `catalog/zener.json`
