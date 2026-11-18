from core import *
from cases1 import *
# ---- logic gates truth tables: 4 gate copies per type with inputs 00,01,10,11
TT={'and2':[0,0,0,1],'nand2':[1,1,1,0],'or2':[0,1,1,1],'nor2':[1,0,0,0],'xor2':[0,1,1,0],'xnor2':[1,0,0,1]}
for g,tt in TT.items():
    parts=[]; chk_=[]
    for k,(a,b) in enumerate([(0,0),(0,1),(1,0),(1,1)]):
        parts+=[vdc(f"VA{k}",f"a{k}",0,5*a),vdc(f"VB{k}",f"b{k}",0,5*b),(f"G{k}","gate",[f"a{k}",f"b{k}",f"y{k}"],{},{"variant":g}),R(f"RL{k}",f"y{k}",0,100000)]
        chk_.append(V(f"Y{k}",5.0*tt[k],0.03,0.15))
    case("gate_"+g,parts,1e-5,1e-8,chk_)
for g,tt in {'buf':[0,1],'inv':[1,0],'buf_st':[0,1],'inv_st':[1,0]}.items():
    parts=[];chk_=[]
    for k in range(2):
        parts+=[vdc(f"VA{k}",f"a{k}",0,5*k),(f"G{k}","gate",[f"a{k}",f"y{k}"],{},{"variant":g}),R(f"RL{k}",f"y{k}",0,100000)]
        chk_.append(V(f"Y{k}",5.0*tt[k],0.03,0.15))
    case("gate_"+g,parts,1e-5,1e-8,chk_)
case("gate_tri_buf",[vdc("VA","a",0,5),vdc("OE1","oe1",0,5),vdc("OE0","oe0",0,0),("G1","gate",["a","oe1","y1"],{},{"variant":"tri_buf"}),("G2","gate",["a","oe0","y2"],{},{"variant":"tri_buf"}),R("RP1","y1",0,10000),R("RP2","y2",0,10000)],1e-5,1e-8,[V("Y1",0,0,0.3),V("Y2",4.975,0.02,0.05)],note="docs: tri_buf oe is active low. oe=5 high-Z (pull-down to 0), oe=0 drives 5 V through rout 50 ohm into 10k = 4.975")
case("not_dev",[vdc("V1","a",0,0),("N1","not",["a","y"],{}),R("RL","y",0,100000)],1e-5,1e-8,[V("Y",5,0.03,0.15)])
# ---- sequential
clk=("VC","vpulse",["clk","0"],{"v1":0,"v2":5,"width":4.9e-4,"period":1e-3,"rise":1e-8,"fall":1e-8,"delay":2.5e-4})
case("dff",[clk,("VD","vpwl",["d","0"],{"points":[[0,0],[1.6e-3,0],[1.6001e-3,5],[10,5]]}),("U1","dff",["d","clk","q","qn"],{}),R("R1","q",0,100000),R("R2","qn",0,100000)],5e-3,1e-6,[VAT("Q",1.2e-3,0,0,0.3),VAT("Q",2.5e-3,5,0.03,0.2),VAT("QN",2.5e-3,0,0,0.3)],note="rising clock edges at 0.25,1.25,2.25 ms; D goes high at 1.6 ms")
case("tff",[clk,vdc("T","t",0,5),vdc("S","set",0,0),vdc("RS","rst",0,0),("U1","tff",["t","clk","set","rst","q","qn"],{}),R("R1","q",0,100000)],8e-3,1e-6,[F("Q",2.5,500,0.05,2e-3)],note="toggle at 1 kHz clock gives 500 Hz")
case("jkff",[clk,vdc("J","j",0,5),vdc("K","k",0,5),vdc("S","set",0,0),vdc("RS","rst",0,0),("U1","jkff",["j","clk","k","set","rst","q","qn"],{}),R("R1","q",0,100000)],8e-3,1e-6,[F("Q",2.5,500,0.05,2e-3)])
case("dlatch",[("VD","vpwl",["d","0"],{"points":[[0,0],[1e-3,0],[1.001e-3,5],[3e-3,5],[3.001e-3,0],[10,0]]}),("VE","vpwl",["en","0"],{"points":[[0,5],[2e-3,5],[2.001e-3,0],[10,0]]}),("U1","dlatch",["d","en","q","qn"],{}),R("R1","q",0,100000)],5e-3,1e-6,[VAT("Q",0.5e-3,0,0,0.3),VAT("Q",1.8e-3,5,0.03,0.2),VAT("Q",4e-3,5,0.03,0.2)],note="transparent while en high until 2 ms; holds 5 V after D falls at 3 ms")
case("counter4",[clk,("U1","counter4",["clk","q0","q1","q2","q3"],{}),R("R0","q0",0,1e5),R("R1","q1",0,1e5),R("R2","q2",0,1e5),R("R3","q3",0,1e5)],6.7e-3,1e-6,[("count after 7 rising edges = 7 (q0..q3 = 1,1,1,0)",lambda s:((lambda b:(b==[1,1,1,0],f"bits q0..q3 = {b}"))([1 if interp(s,'Q%d'%i,6.6e-3)>2.5 else 0 for i in range(4)])))],note="rising edges at .25 ... 6.25 ms = 7 edges")
case("srlatch",[("VS","vpwl",["s","0"],{"points":[[0,0],[1e-3,0],[1.001e-3,5],[2e-3,5],[2.001e-3,0],[10,0]]}),("VR","vpwl",["r","0"],{"points":[[0,0],[3e-3,0],[3.001e-3,5],[4e-3,5],[4.001e-3,0],[10,0]]}),("U1","srlatch",["s","r","q","qn"],{}),R("R1","q",0,1e5)],6e-3,1e-6,[VAT("Q",0.5e-3,0,0,0.3),VAT("Q",2.5e-3,5,0.03,0.2),VAT("Q",3.5e-3,0,0,0.3)])
# ---- analog blocks
case("opamp_inv",[vdc("V1","a",0,0.5),R("R1","a","n",1000),R("R2","n","o",10000),("U1","opamp",["0","n","o"],{})],1e-3,1e-5,[V("O",-5.0,0.005,0.01)],note="3-pin: gain -10")
case("opamp_clip",[vdc("V1","a",0,2.0),R("R1","a","n",1000),R("R2","n","o",10000),("U1","opamp",["0","n","o"],{})],1e-3,1e-5,[("clips at about -15 V (3-pin ideal rails +-15)",lambda s:(-15.5<=fin(s,'O')<=-12,f"Vo={fin(s,'O'):.3f}"))],note="ideal output would be -20 V; rails +-15")
case("opamp_follow_5pin",[vdc("VP","vp",0,5),vdc("V1","a",0,2.5),("U1","opamp",["a","o","o","vp","0"],{},{"variant":"5pin"}),R("RL","o",0,10000)],1e-3,1e-5,[V("O",2.5,0.005,0.01)])
case("opamp_5pin_clip",[vdc("VP","vp",0,5),vdc("V1","a",0,6.0),R("R1","a","n",1000),R("R2","n","o",10000),("U1","opamp",["0","n","o","vp","0"],{},{"variant":"5pin"}),R("RL","o",0,10000)],1e-3,1e-5,[("single-supply output cannot go below 0 V",lambda s:(-0.3<=fin(s,'O')<=0.6,f"Vo={fin(s,'O'):.3f}"))])
case("opamp_rail_hi",[vdc("VP","vp",0,5),vdc("V1","a",0,-1.0),R("R1","a","n",1000),R("R2","n","o",10000),("U1","opamp",["0","n","o","vp","0"],{},{"variant":"5pin"}),R("RL","o",0,10000)],1e-3,1e-5,[("output goes to the +5 V rail",lambda s:(4.0<=fin(s,'O')<=5.05,f"Vo={fin(s,'O'):.3f}"))])
case("comparator_thr",[("V1","vpwl",["p","0"],{"points":[[0,0],[1e-3,4]]}),vdc("VR","n",0,2.0),vdc("VP","vp",0,5),("U1","comparator",["p","n","o","vp","0"],{}),R("RL","o",0,10000)],1e-3,1e-6,[("switches at in+ = 2.0 V (t=0.5 ms)",lambda s:((lambda c:(len(c)==1 and abs(c[0]-0.5e-3)<2e-5,f"crossings {c}"))(crossings(s,'O',2.5))))])
case("comparator_hyst",[("V1","vpwl",["p","0"],{"points":[[0,0],[1e-3,4],[2e-3,0]]}),vdc("VR","n",0,2.0),vdc("VP","vp",0,5),("U1","comparator",["p","n","o","vp","0"],{"hyst":0.4}),R("RL","o",0,10000)],2e-3,1e-6,[("rises at 2.2 V and falls at 1.8 V",lambda s:((lambda a,b:(len(a)==1 and len(b)==1 and abs(a[0]-0.55e-3)<3e-5 and abs(b[0]-(1e-3+(4-1.8)/4*1e-3))<3e-5,f"up {a} down {b}"))(crossings(s,'O',2.5),crossings(s,'O',2.5,False))))],note="hyst 0.4 read as total window +-0.2")
case("inamp_gain",[vdc("VP","vp",0,15),vdc("VN","vn",0,-15),vdc("V1","a",0,0.01),("U1","inamp",["a","0","g1","g2","0","o","vp","vn"],{"rf":24700},{"variant":"rg"}),R("RG","g1","g2",494),R("RL","o",0,10000)],1e-3,1e-5,[V("O",1.01,0.02,0.01)],note="gain 1+2*24.7k/494=101")
case("mult",[vdc("VP","vp",0,15),vdc("VN","vn",0,-15),vdc("X","x",0,2),vdc("Y","y",0,3),("U1","mult",["x","0","y","0","0","w","vp","vn"],{}),R("RL","w",0,10000)],1e-3,1e-5,[V("W",0.6,0.01,0.01)])
case("vref",[("U1","vref",["o","0"],{"v":2.5,"rout":0.1}),R("RL","o",0,1000)],1e-3,1e-5,[V("O",2.5*1000/1000.1,1e-3,1e-3)])
case("ldo_reg",[vdc("V1","i",0,5),("U1","ldo",["i","0","o"],{"vset":3.3,"vdo":0.3},{"variant":"fixed3"}),R("RL","o",0,33)],2e-3,1e-5,[V("O",3.3,0.02,0.05)])
case("ldo_dropout",[vdc("V1","i",0,3.0),("U1","ldo",["i","0","o"],{"vset":3.3,"vdo":0.5},{"variant":"fixed3"}),R("RL","o",0,33)],2e-3,1e-5,[("Vin 3.0 vdo 0.5: output about 2.5 V",lambda s:(2.3<=fin(s,'O')<=3.0,f"Vo={fin(s,'O'):.3f} (dropout scales with load current)"))])
case("buck_avg",[vdc("V1","i",0,12),("U1","reg",["i","o","0"],{"kind":"buck","vset":5},{"variant":"buck"}),R("RL","o",0,10),("C1","cap",["o","0"],{"c":1e-5})],3e-3,1e-6,[V("O",5.0,0.03,0.1)])
case("timer555_astable",[vdc("V1","vcc",0,5),R("RA","vcc","dis",1000),R("RB","dis","thr",10000),("C1","cap",["thr","0"],{"c":1e-8}),R("RT","thr","trig",0.001),("U1","timer555",["0","trig","out","vcc","ctl","thr","dis","vcc"],{}),("C2","cap",["ctl","0"],{"c":1e-8})],8e-3,2e-7,[F("OUT",2.5,6857,0.03,1e-3),("duty 52.4 %",lambda s:((lambda d:(near(d,0.524,0.05,0.03),f"duty {d:.3f}"))(duty(s,'OUT',2.5,2e-3))))],note="f=1/(ln2*(R1+2R2)*C)=6.87 kHz, duty (R1+R2)/(R1+2R2)")
case("sh",[("VI","vpwl",["i","0"],{"points":[[0,0],[2e-3,4]]}),("VC","vpwl",["c","0"],{"points":[[0,0],[0.9e-3,0],[0.901e-3,5],[1e-3,5],[1.001e-3,0],[10,0]]}),("U1","sh",["i","c","o","0"],{}),R("RL","o",0,1e6)],2e-3,1e-6,[VAT("O",1.9e-3,2.0,0.05,0.1)],note="holds input at end of sample (2.0 V)")
case("dac_code10",[vdc("D0","d0",0,0),vdc("D1","d1",0,5),vdc("D2","d2",0,0),vdc("D3","d3",0,5),("U1","dac",["d0","d1","d2","d3","o","0"],{"bits":4,"vref":5}),R("RL","o",0,1e5)],1e-3,1e-6,[("code 10 of 4 bits vref 5: 3.125 (n/16) or 3.333 (n/15)",lambda s:(near(fin(s,'O'),3.125,0.02,0.05) or near(fin(s,'O'),3.3333,0.02,0.05),f"Vo={fin(s,'O'):.4f}"))])
case("lut",[("VI","vpwl",["i","0"],{"points":[[0,0],[1e-3,2]]}),("U1","lut",["i","o","0"],{"table":[[0,0],[1,2],[2,3]],"interp":"linear"}),R("RL","o",0,1e5)],1e-3,1e-6,[VAT("O",0.75e-3,2.5,0.03,0.1)],note="in=1.5 V between (1,2) and (2,3): 2.5")
case("vco",[vdc("V1","c",0,2.0),("U1","vco",["c","o","0"],{"f0":1000,"kvco":1000}),R("RL","o",0,1e5)],8e-3,2e-6,[F("O",2.5,3000,0.03,1e-3)],note="f=f0+kvco*V = 3 kHz")
# ---- electromechanical / switching
case("relay_spst",[("VC","vpwl",["cp","0"],{"points":[[0,0],[1e-3,0],[1.0001e-3,5],[10,5]]}),vdc("V1","a",0,10),("K1","relay",["cp","0","a","b"],{},{"variant":"spst_no"}),R("RL","b",0,1000)],12e-3,1e-5,[VAT("B",3e-3,0,0,0.05),VAT("B",10e-3,10*1000/1000.05,0.01,0.05)],note="coil on at 1 ms; t_op 5 ms: contact closed by 6 ms")
case("ssr_dc",[vdc("V1","a",0,5),R("RI","a","i",680),vdc("V2","h",0,10),("U1","ssr",["i","0","h","b"],{},{"variant":"dc"}),R("RL","b",0,1000)],2e-3,1e-6,[V("B",10*1000/1000.1,0.02,0.1)],note="if ~5.6 mA > if_on 5 mA: on, ron 0.1")
case("opto_ctr",[vdc("V1","a",0,5),R("RI","a","an",1900),vdc("V2","h",0,10),R("RC","h","c",1000),("U1","opto",["an","0","c","0"],{"ctr":1.0},{"variant":"transistor"})],2e-3,1e-6,[V("C",8.0,0.05,0.15)],note="IF=(5-1.2)/1.9k=2 mA, CTR 1: Ic 2 mA, Vc 8 V")
case("dcmotor_noload",[vdc("V1","a",0,12),R("RS","a","b",1.0),("M1","dcmotor",["b","0"],{"v_rated":12,"rpm_noload":3000,"i_stall":1.0,"i_noload":0.05})],3.0,1e-3,[V("B",12-0.05*1.0,0.01,0.05,0.05)],note="steady no-load current 50 mA: 11.95 V")
case("loadsw",[vdc("V1","i",0,5),vdc("ON","on",0,5),("U1","loadsw",["i","o","on","0"],{"ron":0.03},{"variant":"loadsw"}),R("RL","o",0,1.0)],5e-3,1e-5,[V("O",5/1.03,0.02,0.05)])
# ---- MCU
case("mcu_pwm",[vdc("V1","vdd",0,3.3),("U1","mcu",["vdd","0","out"],{"code":"pin OUT pwm 10kHz\nOUT = 0.25\n"}),R("R1","out",0,10000)],1e-3,1e-6,[F("OUT",1.65,10000,0.02,2e-4),("duty 25 %",lambda s:((lambda d:(near(d,0.25,0.05,0.02),f"duty {d:.3f}"))(duty(s,'OUT',1.65,3e-4))))])
case("mcu_adc_dac",[vdc("V1","vdd",0,3.3),vdc("V2","in",0,1.234),("U1","mcu",["vdd","0","in","out"],{"code":"pin IN analog 12bit\npin OUT dac 12bit\nevery(100us) {\n  dac(OUT, volts(IN))\n}\n"}),R("R1","out",0,10000)],2e-3,1e-6,[V("OUT",1.234*10000/10100,0.01,0.01)],note="12-bit ADC then DAC behind 100 ohm")
case("mcu_blink",[vdc("V1","vdd",0,3.3),("U1","mcu",["vdd","0","led"],{"code":"pin LED out\nloop\nLED toggle\nwait 500us\nend\n"}),R("R1","led",0,10000)],6e-3,1e-6,[F("LED",1.65,1000,0.03,1e-3)])
case("mcu_uart_0x41",[vdc("V1","vdd",0,3.3),("U1","mcu",["vdd","0","rx","tx"],{"code":"bus U uart TX RX 9600\nwait 100us\nsend U 0x41\n"}),R("R1","tx","rx",100),R("R2","rx","vdd",1e5)],1.5e-3,2e-6,[("start at 100 us, bits 1,0,0,0,0,0,1,0, stop",lambda s:((lambda bits:(bits==[0,1,0,0,0,0,0,1,0,1],f"{bits}"))([1 if interp(s,'TX',100e-6+(k+0.5)*104.1667e-6)>1.65 else 0 for k in range(10)])))])
