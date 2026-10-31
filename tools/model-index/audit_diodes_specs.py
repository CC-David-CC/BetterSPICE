"""Spec tables and checks for the agent-A diode audit (tools/model-index/audit_diodes.py).

Everything a part's name promises: zener voltage (series tables and letter codes), rectifier / schottky reverse
voltage (VRRM) from the part number, LED colour -> forward voltage, and which kind a name belongs to. The datasheet
URLs per family are in FAMILY_DS; the per-part datasheet checks are in DATASHEETS (filled in by hand during the
audit, 2026-10-31).
"""
import json
import math
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
try:
    from index import norm_vendor  # noqa: E402
except Exception:  # pragma: no cover
    def norm_vendor(n):
        return n

TRIED = "looked for a running copy that matches the datasheet among all copies of the part number"

# ---------------------------------------------------------------- zener series tables
E_1N47 = [3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1, 10, 11, 12, 13, 15, 16, 18, 20, 22, 24, 27, 30, 33,
          36, 39, 43, 47, 51, 56, 62, 68, 75, 82, 91, 100]                                     # 1N4728..1N4764
E_1N52 = [2.4, 2.5, 2.7, 2.8, 3.0, 3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.0, 6.2, 6.8, 7.5, 8.2, 8.7, 9.1, 10, 11, 12, 13,
          14, 15, 16, 17, 18, 19, 20, 22, 24, 25, 27, 28, 30, 33, 36, 39, 43, 47, 51, 56, 60, 62, 68, 75, 82, 87, 91,
          100, 110, 120, 130, 140, 150, 160, 170, 180, 190, 200]                              # 1N5221..1N5281
E_1N53 = [3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.0, 6.2, 6.8, 7.5, 8.2, 8.7, 9.1, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19,
          20, 22, 24, 25, 27, 28, 30, 33, 36, 39, 43, 47, 51, 56, 60, 62, 68, 75, 82, 87, 91, 100, 110, 120, 130, 140,
          150, 160, 170, 180, 190, 200]                                                        # 1N5333..1N5388
E_1N46 = [1.8, 2.0, 2.2, 2.4, 2.7, 3.0, 3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 8.7, 9.1, 10, 11, 12, 13,
          14, 15, 16, 17, 18, 19, 20, 22, 24, 25, 27, 28, 30, 33, 36, 39, 43]                  # 1N4678..1N4717
E_1N59 = [3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1, 10, 11, 12, 13, 15, 16, 18, 20, 22, 24, 27, 30, 33,
          36, 39, 43, 47, 51, 56, 62, 68, 75, 82, 91, 100, 110, 120, 130, 150, 160, 180, 200]  # 1N5913..1N5956
E_1N7 = [3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1, 10, 12]                    # 1N746..1N759
E_1N9 = [6.8, 7.5, 8.2, 9.1, 10, 11, 12, 13, 15, 16, 18, 20, 22, 24, 27, 30, 33, 36, 39, 43, 47, 51, 56, 62, 68, 75, 82,
         91, 100, 110, 120, 130, 150, 160, 180, 200]                                          # 1N957..1N992
E_1N41 = [1.8, 2.0, 2.2, 2.4, 2.7, 3.0, 3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.0, 6.2, 6.8, 7.5, 8.2, 8.7, 9.1, 10, 11, 12,
          13, 14, 15, 16, 17, 18, 19, 20, 22, 24, 25, 27, 28, 30, 33, 36, 39, 43, 47, 51, 56, 60, 62, 68, 75, 82, 87,
          91, 100]                                                                             # 1N4614..1N4627 / 1N4099..1N4135 low-noise
SERIES = [(4728, E_1N47), (5221, E_1N52), (5333, E_1N53), (4678, E_1N46), (5913, E_1N59), (746, E_1N7), (957, E_1N9)]
FAM_OF = {4728: "1N47", 5221: "1N52", 5333: "1N53", 4678: "1N46", 5913: "1N59", 746: "1N7", 957: "1N9"}
# 1N4099..1N4135: 6.8 V at 4099 (low-noise 1N41xx series: 4099 6.8 ... 4135 100)
E_1N4099 = [6.8, 7.5, 8.2, 8.7, 9.1, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 22, 24, 25, 27, 28, 30, 33, 36, 39, 43,
            47, 51, 56, 60, 62, 68, 75, 82, 87, 91, 100]
SERIES.append((4099, E_1N4099))
SERIES.append((821, [6.2] * 9))  # 1N821..1N829 temperature-compensated 6.2 V references
FAM_OF[821] = "1N82x"
FAM_OF[4099] = "1N41"

LETTER_FAM = r"(BZX55|BZX79|BZX84|BZX85|BZV55|BZV85|BZT52|BZX384|BZX585|BZB84|BZD27|BZD17|BZG03|BZG05|BZM55|" \
             r"BZD23|BZV49|BZV90|BZX83|BZX97|BZY97|BZY88|TZMC|TZMB|TZM|ZMM|ZMD|ZPD|ZPY|ZMY|ZY|MM3Z|MM5Z|MMSZ|SZMMSZ|SMZ|" \
             r"DZ23|AZ23|BZT585|CZRU|CZRF|CZRA|CZRW|SZBZX84|SZBZT52|BZT55|BZW03|BZT03|NZX|NZH|PLVA|MZD)"
LETTER_RE = re.compile(r"^" + LETTER_FAM + r"[A-Z]?[-_ ]?[ABCDF]?(\d{1,3})(?:V(\d))?(?:[-_ A-Z][^0-9]*\d{0,4}[^0-9]*)?$")
DOT_RE = re.compile(r"^(PDZ|UDZ[VS]?|EDZ[VT]?|RLZ|KDZ[VT]?|GDZ|CDZ[VT]?|RZM|DZ2[JW]?|DZ|UMZ|TDZ|MTZJ|RD|HZ|HZS|HZM|"
                    r"BZD|ZTE|ZMV|SDZ)\s?(\d{1,3})(?:[.V](\d))?([A-Z]{0,3}\d?)?$")
GEN_RE = re.compile(r"(?<![0-9.])(\d{1,3})V(\d)(?![0-9])")


def zener_vz(mpn):
    """(nominal Vz, family) from the part number, or None."""
    u = mpn.upper().replace(" ", "").split("/")[0]
    if u.startswith(("DIODE_", "SKY130")):
        return None  # sky130 PDK junctions: 03v3 / 06v0 is the device voltage class
    if re.match(r"^1SM[ABC]\d{1,3}(?:[._]\d)?C?A", u) and not re.match(r"^1SM[ABC]\d{4}", u):
        return None  # 1SMA30AT3, 1SMB5.0A: TVS
    m = re.search(r"3EZ(\d{1,3})(?:P(\d))?", u)
    if m and int(m.group(1)) >= 2:
        return int(m.group(1)) + (int(m.group(2)) / 10 if m.group(2) else 0), "BZW03"
    m = re.match(r"^(?:1N|MMSZ|MMBZ|SZMMSZ|SZMMBZ|SMAZ|SMBZ|1SMA|1SMB|1SMC|SMBJ|SMAJ|MLL|DL|JAN(?:TX)?1N|BZX55|ZMY)"
                 r"(\d{3,4})(?:[A-D]|[A-Z]{1,3}\d?|-\d+)?(?:[-_].*)?$", u)
    if m:
        n = int(m.group(1))
        for start, tab in SERIES:
            if start <= n < start + len(tab):
                if start == 4728 and not re.match(r"^(1N|MMSZ|MLL|DL|JAN|MMBZ|SZMM)", u):
                    pass
                return tab[n - start], FAM_OF[start]
    u = re.sub(r"(?<=\d)[B_](?=\d$)", "V", u) if re.match(r"^(ZMM|ZPD|ZPY|ZY|ZMY|ZMD|BZX|BZV)", u) else u  # ZMM5B6, zmm3_9
    m = LETTER_RE.match(u)
    if m and m.group(1) in ("ZMM", "ZPD", "ZPY", "ZY", "ZMY", "ZMD", "TZM") and int(m.group(2)) <= 1 and not m.group(3):
        return None  # ZMM1 / ZY1 / ZPD1: stabistors, used forward
    if m:
        whole = int(m.group(2))
        if whole <= 200:
            v = whole + (int(m.group(3)) / 10 if m.group(3) else 0)
            if v >= 1.0:
                return v, m.group(1)
    m = DOT_RE.match(u)
    if m:
        whole = int(m.group(2))
        if m.group(3):
            v = whole + int(m.group(3)) / 10
        else:
            v = float(whole)
        if 1.0 <= v <= 300:
            return v, m.group(1)
    m = GEN_RE.search(u)
    if m and not re.search(r"PESD|ESD|TPD|SMF|TVS|CLAMP|PRTR|USBLC|SRV|LC0|SLVU|NUP|GBLC|SRDA|LXES", u):
        v = int(m.group(1)) + int(m.group(2)) / 10
        if 1.0 <= v <= 300:
            return v, "xVy"
    return None


TVS_VRWM_RE = re.compile(r"^(5\.0SMDJ|3\.0SMCJ|SMAJ|SMBJ|SMCJ|SMDJ|SMLJ|SMFJ|SMF|SA|3KP|5KP|15KP|SMPJ|TPSMAJ|SM6J|SMA6J|SMB8J|P4SMAJ|"
                         r"SM15T|SM6T|SMLG|1SMA|SMA5J|SMB10J|ESDA)(\d{1,3}(?:\.\d{1,2})?)(C?A)?(?:-.*)?$")
SA_RE = re.compile(r"^SA\d")  # Littelfuse SA5.0A..SA180CA: only with an A / CA suffix and VRWM <= 180
TVS_VBR_RE = re.compile(r"^(P4SMA|P6SMB|P6KE|1\.5KE|1\.5SMC|P4KE|1N6267|BZW04-?|BZW06-?|SM6T|SM15T|SMBJ?P6KE)"
                        r"(\d{1,3}(?:\.\d{1,2})?|V\d)(C?A)?(?:-.*)?$")


def tvs(mpn):
    u = mpn.upper().replace(" ", "").split("/")[0]
    m = re.match(r"^1SM[ABC](\d{1,3})(?:[._](\d))?C?A", u)
    if m and not re.match(r"^1SM[ABC]\d{4}", u):
        return int(m.group(1)) + (int(m.group(2)) / 10 if m.group(2) else 0), "vrwm", "1SMx"
    u = re.sub(r"^(SMAJ|SMBJ|SMCJ|SMDJ|P4SMAJ|SMF|P6KE|1\.5KE|P4KE|P6SMB|P4SMA|1\.5SMC)(\d{1,3})V(\d)", r"\1\2.\3", u)
    if re.match(r"^SMBJ5\d{3}", u) or re.match(r"^SMAJ4\d{3}", u):
        return None  # Microsemi zener series named SMBJ59xx / SMAJ47xx
    m = re.match(r"^(BZW04|BZW06|BZG04)-?(\d{1,3})(?:V(\d))?(B)?", u)
    if m:
        v = int(m.group(2)) + (int(m.group(3)) / 10 if m.group(3) else 0)
        return v, "vrwm", m.group(1)
    m = re.match(r"^(?:PH_|ON_|NXP_)?(PESD|ESD|TPD|ESDA|SMF|TVS|CDSOD|SP\d|SZESD|NUP|PRTR|USBLC|RCLAMP|SRV|LC0|SMS|"
                 r"SESD|D\d|GBLC|SLVU|SM\d{2}|PSD|SD\d{2}|ESD\d|UCLAMP|TCLAMP|SRDA|CM\d{4}|NSPM|NUF|AZ\d|"
                 r"ESDALC|ESDA\d|DF\d|TV\d|TESD|LXES|SMA\d|SMB\d|SZ1SMA)\D*?(\d{1,2})V(\d)", u)
    if m and re.search(r"PESD|ESD|TPD|SMF|TVS|CLAMP|PRTR|USBLC|SRV|LC0|SLVU|SZESD|NUP|GBLC|SRDA|LXES", u):
        return int(m.group(2)) + int(m.group(3)) / 10, "vrwm", m.group(1)
    m = re.match(r"^SD(03|05|08|12|15|24|36)(C|LC|LCC)?(_A)?$", u)
    if m:
        return float(m.group(1)), "vrwm", "SD (Semtech TVS)"
    m = TVS_VRWM_RE.match(u)
    if m and m.group(1) == "SA" and (not m.group(3) or float(m.group(2)) > 180):
        m = None
    if m and m.group(1) not in ("SM6T", "SM15T"):
        return float(m.group(2)), "vrwm", m.group(1)
    m = TVS_VBR_RE.match(u)
    if m and not m.group(2).startswith("V"):
        return float(m.group(2)), "vbr", m.group(1)
    return None


# ---------------------------------------------------------------- reverse voltage of rectifiers / schottkys
SEQ7 = [50, 100, 200, 400, 600, 800, 1000]
LETTER_V = {"A": 50, "B": 100, "C": 150, "D": 200, "E": 300, "F": 300, "G": 400, "H": 500, "J": 600, "K": 800,
            "M": 1000}
SIGNAL = {  # part: (VR continuous, VRRM)
    "1N4148": (75, 100), "1N914": (75, 100), "1N4448": (75, 100), "1N4446": (75, 100), "1N4447": (75, 100),
    "1N4449": (75, 100), "1N914B": (75, 100), "1N4150": (50, 50), "1N4151": (50, 75), "1N4152": (30, 40),
    "1N4153": (50, 75), "1N4154": (25, 35), "1N3064": (75, 75), "1N3600": (50, 75), "1N4531": (75, 75),
    "1N4454": (50, 75), "1N916": (75, 100), "1N917": (30, 30), "BAV99": (70, 100), "BAV70": (70, 100),
    "BAW56": (70, 100), "BAS16": (75, 100), "BAS21": (200, 250), "BAS20": (150, 200), "BAS19": (100, 120),
    "BAV19": (100, 120), "BAV20": (150, 200), "BAV21": (200, 250), "BAL99": (70, 100), "BAS28": (75, 85),
    "BAS316": (75, 100), "BAS116": (75, 85), "LL4148": (75, 100), "MMBD4148": (75, 100), "MMSD4148": (75, 100),
    "1N4148W": (75, 100), "1N4148WS": (75, 100), "BAV16": (75, 100), "BAV74": (50, 50), "BAV10": (60, 60),
    "BAV199": (75, 85), "BAV170": (70, 85), "BAW62": (75, 75), "BAX12": (90, 100), "BAY73": (100, 125),
    "BA157": (400, 400), "BA158": (600, 600), "BA159": (1000, 1000), "1N4934": (100, 100), "1N4935": (200, 200),
    "1N4936": (400, 400), "1N4933": (50, 50), "1N4937": (600, 600), "BYV26A": (200, 200), "BYV26B": (400, 400),
    "BYV26C": (600, 600), "BYV26D": (800, 800), "BYV26E": (1000, 1000), "BYV27100": (100, 100),
    "BYV27150": (150, 150), "BYV27200": (200, 200),
}
SCHOTTKY_V = {
    "1N5817": 20, "1N5818": 30, "1N5819": 40, "1N5820": 20, "1N5821": 30, "1N5822": 40, "1N5711": 70, "1N5712": 20,
    "1N6263": 60, "1N5823": 20, "1N5824": 30, "1N5825": 40, "1N6858": 70, "1N6857": 20,
    "BAT54": 30, "BAT54A": 30, "BAT54C": 30, "BAT54S": 30, "BAT54W": 30, "BAT54SW": 30, "BAT54CW": 30, "BAT54AW": 30,
    "BAT85": 30, "BAT43": 30, "BAT42": 30, "BAT46": 100, "BAT41": 100, "BAT48": 40, "BAT81": 40, "BAT82": 50,
    "BAT83": 60, "BAT86": 50, "BAT60A": 10, "BAT60B": 10, "BAT17": 4, "BAT15": 4, "BAT1504": 4, "BAT62": 40,
    "BAT64": 40, "BAT165": 40, "BAT720": 40, "BAT721": 40, "BAT760": 20, "BAS40": 40, "BAS4004": 40, "BAS4005": 40,
    "BAS4006": 40, "BAS70": 70, "BAS7004": 70, "BAS7005": 70, "BAS7006": 70, "BAS85": 30, "BAS125": 25,
    "BAT30": 30, "BAT20J": 23, "BAR43": 30, "BAR42": 30, "BAT400D": 40, "SD103A": 40, "SD103B": 30, "SD103C": 20,
    "SD101A": 60, "SD101B": 50, "SD101C": 40, "HSMS2800": 70, "HSMS2810": 20, "HSMS2820": 15, "HSMS2850": 2,
    "HSMS2860": 4, "SMS7630": 2, "11DQ04": 40, "11DQ06": 60, "11DQ10": 100, "10BQ040": 40, "10BQ100": 100,
}


def digits_v(d):
    """V from the digits after a family prefix where the current comes first: '140' -> 40, '1100' -> 100,
    '1045' -> 45, '20100' -> 100, '0520' -> 20."""
    for tail in ("100", "120", "150", "200", "250"):
        if d.endswith(tail) and len(d) > 3:
            return int(tail)
    if len(d) >= 5 and 100 <= int(d[-3:]) <= 250:
        return int(d[-3:])  # MBR20135: 135 V
    if len(d) >= 3:
        return int(d[-2:])
    return None


def vrrm(mpn):
    """(VR, VRRM, family) from the part number, or None. VR is the lowest acceptable breakdown."""
    u = re.sub(r"[^A-Z0-9.\-]", "", mpn.upper())
    k = re.sub(r"[^A-Z0-9]", "", u)
    base = re.sub(r"(-?TR|-?T[1-9]G?|G|-E3|-13|-7|RL|TA|TAP|TR)$", "", k)
    for cand in (k, base, re.sub(r"[A-Z]+$", "", k)):
        if cand in SIGNAL:
            vr, vrr = SIGNAL[cand]
            return vr, vrr, "signal"
        if cand in SCHOTTKY_V:
            return SCHOTTKY_V[cand], SCHOTTKY_V[cand], "schottky"
    m = re.match(r"^(?:1N|UF|RL|JAN1N|JANTX1N)400([1-7])(?:[A-Z]{0,4}\d?)?$", k)
    if m:
        v = SEQ7[int(m.group(1)) - 1]
        return v, v, "1N400x"
    m = re.match(r"^(?:1N|UF|1N54)540([0-8])(?:[A-Z]{0,4}\d?)?$", k)
    if m:
        v = [50, 100, 200, 300, 400, 500, 600, 800, 1000][int(m.group(1))]
        return v, v, "1N540x"
    m = re.match(r"^(?:FR|RGP|SF|PR|BA)(1[05]|20|30|60|1)([1-7])(?:[A-Z]{0,3})?$", k)
    if m and k.startswith(("FR", "PR")):
        v = SEQ7[int(m.group(2)) - 1]
        return v, v, "FRxx"
    m = re.match(r"^HER(10|15|20|30|50|60|80)([1-8])(?:[A-Z]{0,3})?$", k)
    if m:
        v = [50, 100, 200, 300, 400, 600, 800, 1000][int(m.group(2)) - 1]
        return v, v, "HER"
    m = re.match(r"^MUR[A-Z]?(\d{3,5})(?:[A-Z]{0,4}\d?G?)?$", k)
    if m:
        d = m.group(1)
        if d[-3:] in ("100", "110", "115", "120", "130", "140", "150", "160") and len(d) >= 4:
            v = int(d[-3:]) * 10
        else:
            v = int(d[-2:]) * 10
        if 50 <= v <= 1200:
            return v, v, "MUR"
    m = re.match(r"^(S|ES|US|RS|GS|ER|SE|RGP|EGP|GP|BYG|HS|UG)(\d{1,2})([ABCDEFGHJKM])([A-Z]{0,3})(?:-?\d{0,2})?$", k)
    if m:
        letter = m.group(3)
        if letter == "F" and m.group(4)[:1] in LETTER_V:
            letter = m.group(4)[0]  # RS1FK: F is the SMAF package, K the voltage
        elif m.group(4)[-1:] in ("D", "G", "J", "K", "M"):
            letter = m.group(4)[-1]  # SE10DJ, S8CM, SE30AFJ: the last letter is the voltage, the first the package
        v = LETTER_V[letter]
        return v, v, m.group(1) + "x"
    m = re.match(r"^SF[1-6]([1-8])G?$", k)
    if m:
        v = [50, 100, 150, 200, 300, 400, 500, 600][int(m.group(1)) - 1]
        return v, v, "SFxy"
    m = re.match(r"^M([1-7])$", k)
    if m:
        v = SEQ7[int(m.group(1)) - 1]
        return v, v, "Mx"
    m = re.match(r"^(BYV27|BYV28|BYV29|BYV32|BYW29|BYV79|BYW80|BYQ28|BYV42|BYV72|BYR29|BYC10|BYC8|BYT28)-?(\d{3,4})", u)
    if m:
        v = int(m.group(2))
        return v, v, m.group(1)
    # schottky families
    m = re.match(r"^SS0(\d)(\d{2,3})[A-Z]{0,3}$", k)  # SS0140: 0.1 A, 40 V
    if m:
        return int(m.group(2)), int(m.group(2)), "SS0xy"
    m = re.match(r"^(SS|SK|SSA|SSB|SSC|SL)(\d)(\d{1,3})(?:[A-Z]{0,4}\d?)?$", k)
    if m:
        rest = m.group(3)
        v = int(rest) * 10 if len(rest) <= 2 else int(rest)
        if 10 <= v <= 300:
            return v, v, m.group(1) + "xy"
    m = re.match(r"^(MBR[A-Z]{0,2}|STPS|SR|SB|DFLS|PDS|B)(\d{3,5})(?:[A-Z]{0,4}\d{0,2}G?)?$", k)
    if m:
        d = m.group(2)
        fam = m.group(1)
        if fam in ("SB", "SR", "DFLS", "B", "PDS"):
            v = int(d[1:]) if fam != "PDS" else digits_v(d)
            if fam != "PDS" and (d[0] == "0" or v > 200):
                v = None  # SB3220 / SB02-03: not this code (ambiguous)
            if fam == "B" and len(d) > 4:
                v = None
        else:
            v = digits_v(d)
        if v and 10 <= v <= 300:
            return v, v, fam
    m = re.match(r"^STPS(\d{1,2})([LHM])(\d{2,3})", k)
    if m:
        v = int(m.group(3))
        return v, v, "STPS"
    m = re.match(r"^SBR(\d{1,2})(?:U|A|M|V)(\d{2,3})", k)
    if m:
        v = int(m.group(2))
        return v, v, "SBR"
    m = re.match(r"^PMEG(\d{2})(\d{2})", k)
    if m:
        v = int(m.group(1))
        if k.startswith("PMEG10") and len(re.match(r"^PMEG(\d+)", k).group(1)) >= 5:
            v = 100
        return v, v, "PMEG"
    m = re.match(r"^C\dD(\d{2})(\d{3})", k)
    if m:
        v = int(m.group(2)) * 10
        return v, v, "SiC"
    m = re.match(r"^ID[HWDK]\d{2}[SG](\d{2,3})", k)
    if m:
        v = int(m.group(1)) * 10
        return v, v, "SiC"
    return None


SIC_RE = re.compile(r"^(C\dD\d{5}|ID[HWDKM]\d+[SG]\d|STPSC|SCS\d|GB\d+MPS|GC\d+MPS|FFSP|FFSH|FFSB|FFSD|"
                    r"UJ\d|UPSC\d|DSA\d+C|GAP\d|GB\d{2}SLT|GD\d+MPS|CSD\d+|CPW\d|E\dD\d|SDT\d+S|SCS2|LSIC|SIC)")

# ---------------------------------------------------------------- kind from the name
SCHOTTKY_NAME = re.compile(r"^(V\d{1,2}PW?\d{2,3}C?$|BAT(?!18)\d|BAS40|BAS70|BAS85|BAS125|1N58[12]\d|1N5711|1N5712|1N6263|SS\d|SK\d|SB\d{3}|"
                           r"SR\d{3}|MBR|STPS(?!C)|PMEG|SBR\d|DFLS|B[1-5](?:[2-9]0|45|100)[A-Z]{0,3}$|RB\d{3}|HSMS-?28|SMS76|SD10[13]|"
                           r"\d{1,3}(?:BQ|DQ|CQ|TQ|SQ|HQ|KQ|CTQ|CPQ|CGQ|MQ|YQ)\d|CUS\d|NSR\d|RSX\d|CDBA|SL\d{2}|PDS\d|CMSH|SBG\d|SBL\d|"
                           r"1PS7\dSB|B0[1-5][2-9]0|ZLLS|SBR\d|MBRA|NRVB|SS[1-9]P|SB\d{3,4}|RBQ|RBR|RB0\d|SCS\d|SMS\d{4}|"
                           r"SR\d{3}|DSS\d|VS-\d+[A-Z]*Q)")
ZENER_NAME = re.compile(r"^(BZX|BZT|BZV|BZD|BZG|BZM|BZY|1N47[2-6]\d|1N52[2-8]\d|1N53[3-8]\d|1N59[1-5]\d|1N46[7-9]\d|"
                        r"1N47[01]\d|1N7[45]\d[AB]?$|1N9[5-9]\d[AB]?$|MMSZ|MMBZ|ZMM|ZPD|ZPY|TZM|MM3Z|MM5Z|UDZ|EDZ|PDZ|"
                        r"SMAJ|SMBJ|SMCJ|P6KE|1\.5KE|P4SMA|P6SMB|1\.5SMC|5KP|15KP)")
DIODE_NAME = re.compile(r"^(1N400[1-7]|1N540[0-8]|1N493[3-7]|1N4148|1N914|1N4448|1N4150|1N4151|UF400|UF540|FR[1-6]0[1-7]|"
                        r"HER[1-6]0[1-8]|MUR\d|MURS|BYV2[67]|BYW29|RS1[A-M]|S1[A-M]$|ES1[A-J]|US1[A-M]|BAV99|BAV70|"
                        r"BAW56|BAS16|BAS21|BAS19|BAS20|BAV19|BAV20|BAV21|BA15[789]|BAT18|BAS116|BAS316)")
LED_NAME = re.compile(r"(^LED|LED$|^HLMP|^LTST|^LTL-?\d|^TLH[RGYBW]|^TLU[RGYBW]|^NSPW|^NSSM|^NSCW|^XPE|^XP-?[EGL]|"
                      r"^XM-?L|^XHP|^XB-?D|^LXML|^LXHL|^LUXEON|^SFH4\d{3}|^TSAL|^TSHG|^TSHF|^TSFF|^TSUS|^VSLB|^WP7\d|"
                      r"^SML-|^L[RGYBW]_?[TLQ]\d|^LCW|^WL-|^OVL|^OVS|^APT\d{4}|^KP-\d|^KA-\d|^QTLP|^IRLED|REDLED|"
                      r"GRNLED|BLULED|^\d{4}_15\d{4}|^(THT_)?\d{1,2}MM_15\d{6}|^SISW_|^SI[A-Z]{2}_\d{4}_15|"
                      r"^L[A-Z]{1,3}_[A-Z0-9]{3,6}(-(TYP|MIN|MAX))?$)", re.I)


PREFIX = re.compile(r"^(DI_|D_|M_|PH_|ON_|NXP_|IN_|ST_|VS-|ZE_|DZ_|DS_|D)(?=[0-9A-Z])")


def name_kind(mpn):
    k = _name_kind(mpn.upper())
    if k:
        return k
    u = PREFIX.sub("", mpn.upper(), count=1)
    if u != mpn.upper() and len(u) >= 4:
        return _name_kind(u)
    return None


def _name_kind(u):
    if re.match(r"^SD\d{4,5}(LCC?|C)?([-_]?A)?$", u) or re.match(r"^SD(03|05|08|12|15|24|36)(C|LC|LCC)?(_A)?$", u):
        return "zener"  # SMC / Semtech SDxxxx ESD-TVS
    if LED_NAME.search(u) and not re.search(r"DRIVER|DRV", u):
        return "led"
    z = zener_vz(u)
    if ZENER_NAME.match(u) or tvs(u) or (z and z[1] != "xVy"):
        return "zener"
    if SCHOTTKY_NAME.match(u) or SIC_RE.match(u):
        return "schottky"
    if DIODE_NAME.match(u):
        return "diode"
    return None


# ---------------------------------------------------------------- LED colour
COLOURS = [  # (regex on name+description, colour, vf20 min, vf20 max)
    (r"INFRA|\bIR\b|^IR|IRLED|_IR|IR_|^SFH4[0-9]|^TSAL|^TSHG|^TSHF|^TSFF|^TSUS|^VSLB|(9[45]|8[5-9])0\s?NM|"
     r"^OP\d{3}|^QED|^LD27|^SE\d{4}", "ir", 0.95, 3.7),  # Osram Nanostack (SFH 4258S: 3.1 V at 100 mA)
    (r"\bUV\b|ULTRA ?VIOLET|^UV|[34]\d\d\s?NM|_UV", "uv", 2.6, 4.6),
    (r"WHITE|WHT|\bW\b|_W$|^NSPW|^NSSW|^NSCW|COOL|WARM|NEUTRAL|^XHP|^XM-?L|^LXML-PW|^LCW|^LW", "white", 2.4, 4.3),
    (r"BLUE|BLU|ROYAL|\bB\b|^NSPB|^LB|^TLHB|^TLUB|^LXML-PB|^LXML-PR", "blue", 2.4, 4.3),
    (r"GREEN|GRN|\bG\b|^TLHG|^TLUG|^LG|^LT|^LXML-PM", "green", 1.7, 4.0),
    (r"YELLOW|YEL|AMBER|ORANGE|\bY\b|^TLHY|^TLUY|^LY|^LA|^LO|^LXML-PL", "yellow", 1.6, 2.8),
    (r"RED|\bR\b|^TLHR|^TLUR|^LR|^LS|^LXML-PD|^LXM2-PD|^HLMP-(1700|D150|K150|1790)", "red", 1.5, 2.7),
]


WORDS = [(r"INFRA|\bIR\b|IRLED|(9[45]|8[5-9])0\s?NM", 0), (r"ULTRA ?VIOLET|\bUV\b", 1), (r"WHITE|WHT", 2),
         (r"BLUE|BLU\b|ROYAL", 3), (r"GREEN|GRN", 4), (r"YELLOW|YEL\b|AMBER|ORANGE", 5), (r"RED(?!UC)", 6)]


def led_colour(e):
    t = (e["mpn"] + " " + (e.get("description") or "")).upper()
    for rx, i in WORDS:  # an explicit colour word wins over the series prefixes
        if re.search(rx, e["mpn"].upper()):
            return COLOURS[i][1:]
    for rx, col, lo, hi in COLOURS:
        if re.search(rx, t):
            return col, lo, hi
    return None


def vf20(m):
    a, b = m.get("vf_10m"), m.get("vf_100m")
    if a is None:
        return None
    if b is None:
        return a
    return a + (b - a) * math.log10(2)


def hv_led(mpn):
    return bool(re.search(r"(\d{1,2})V|HV|12V|6V|_HVW|LUXSTAR|XHP|SAW8|L1[25]\d-|COB|CXA|CXB|CLU", mpn.upper()))


# ---------------------------------------------------------------- the per-entry check
def check(kind, e, st, info, as_kind=None):
    """level 2 = runs and matches every spec the name gives; 1 = runs, spec not verifiable; 0 = runs but wrong;
    -1 = does not run (broken / encrypted / file missing)."""
    k = as_kind or kind
    s = st.get("s")
    if info.get("missing"):
        return {"level": -1, "why": "model file not found"}
    if s in ("broken", "encrypted"):
        r = (st.get("reason") or s)
        return {"level": -1, "why": f"{s} in ngspice: {r[:160]}"}
    m = st.get("m") or {}
    if len(e.get("pins") or []) > 2:
        m = {}  # arrays / 3-4 pin packages: the 2-pin bench does not measure one junction
    mpn = e["mpn"]
    notes = []
    bad = []
    vf10 = m.get("vf_10m")
    vbr = m.get("vbr_1m")
    if k == "led":
        v = vf20(m)
        col = led_colour(e)
        lo, hi, name = (col[1], col[2], col[0] + " LED") if col else (0.95, 4.6, "LED")
        # power LEDs are often fitted only over their rated range (Osram: 150 mA - 1 A), so the 100 mA and 1 A
        # points count too (+0.3 / +0.9 V of series drop allowed); wrong only when no point fits
        pts = [("20mA", v, lo, hi), ("100mA", m.get("vf_100m"), lo, hi + 0.3), ("1A", m.get("vf_1"), lo, hi + 0.9)]
        pts = [p for p in pts if p[1] is not None]
        if pts and not hv_led(mpn):
            fit = [p for p in pts if p[2] <= p[1] <= p[3]]
            if fit:
                notes.append(f"Vf({fit[0][0]}) {fit[0][1]:.2f} V fits a {name}")
            else:
                bad.append("Vf " + ", ".join(f"{p[1]:.2f} V at {p[0]}" for p in pts) +
                           f" is outside {lo}-{hi} V for a {name}")
    elif k == "zener":
        z = zener_vz(mpn)
        t = tvs(mpn)
        if t:
            v0, how, fam = t
            lo, hi = (1.0 * v0, max(1.45 * v0 + 0.5, v0 + 5)) if how == "vrwm" else (0.85 * v0, 1.2 * v0)
            bb = BENCH.get(e["id"])
            if bb and "vz" in bb:
                vbr = bb["vz"] if bb["vz"] < 10 * v0 + 50 else None
                m = m or {"bench": 1}
            if vbr is None:
                if m:
                    bad.append(f"no reverse breakdown modelled (TVS {how.upper()} {v0} V)")
            elif lo <= vbr <= hi:
                notes.append(f"V(1mA) {vbr:.2f} V fits {how.upper()} {v0} V")
            else:
                bad.append(f"V(1mA) {vbr:.2f} V does not fit {how.upper()} {v0} V ({lo:.1f}-{hi:.1f})")
        elif z and e["id"] in BENCH and "vz" in BENCH[e["id"]]:
            vz, fam = z
            b = BENCH[e["id"]]
            lo, hi = 0.92 * vz - 0.1, 1.08 * vz + 0.1
            if b["vz"] > 10 * vz + 50:
                bad.append(f"no reverse breakdown modelled (Vz {vz} V)")
            elif lo <= b["vz"] <= hi:
                notes.append(f"V(IZT {b['izt'] * 1e3:.3g} mA) {b['vz']:.2f} V fits Vz {vz} V")
            else:
                bad.append(f"V(IZT {b['izt'] * 1e3:.3g} mA) {b['vz']:.2f} V does not fit Vz {vz} V "
                           f"({lo:.2f}-{hi:.2f})")
        elif z:
            vz, fam = z
            if vz < 4.7:
                lo, hi = 0.6 * vz, 1.15 * vz
            elif vz < 7:
                lo, hi = 0.8 * vz, 1.12 * vz
            else:
                lo, hi = 0.88 * vz, 1.12 * vz
            if vbr is None:
                if m:
                    bad.append(f"no reverse breakdown modelled (Vz {vz} V)")
            elif lo <= vbr <= hi:
                notes.append(f"V(1mA) {vbr:.2f} V fits Vz {vz} V")
            else:
                bad.append(f"V(1mA) {vbr:.2f} V does not fit Vz {vz} V ({lo:.2f}-{hi:.2f})")
        bf = BENCH.get(e["id"], {}).get("vf")
        if BENCH.get(e["id"], {}).get("izt", 1) < 1e-3:
            bf = None  # 1N46xx / MMSZ46xx (IZT 50 uA): the datasheet gives VF at 10 mA only
        if z and not t and bf is not None:
            # own bench, both pin orders (the catalog bench can read a 2-pin macro the wrong way round)
            if not (0.3 <= bf <= 1.6):
                bad.append(f"forward drop at IZT {bf:.2f} V is not a silicon junction")
        elif z and not t and vf10 is not None and not (0.3 <= vf10 <= 1.6):
            bad.append(f"forward Vf(10mA) {vf10:.2f} V is not a silicon junction")
    elif k in ("diode", "schottky"):
        r = vrrm(mpn)
        sic = bool(SIC_RE.match(mpn.upper()))
        if r:
            vr, vrr, fam = r
            lo, hi = 0.85 * vr, 2.5 * vrr + 30
            if sic:
                lo, hi = 0.9 * vr, 2.5 * vrr
            if (m.get("ir_5v") or 0) > 1e-4:
                vbr = None  # leakage above 100 uA at 5 V: V(1 mA) is not a breakdown reading
            if vbr is None:
                if m:
                    notes.append(f"no breakdown modelled (VRRM {vrr} V)")
                    notes.append("unverified")
            elif lo <= vbr <= hi:
                notes.append(f"V(1mA) {vbr:.0f} V fits VRRM {vrr} V")
            else:
                bad.append(f"reverse V(1mA) {vbr:.1f} V does not fit VR/VRRM {vr}/{vrr} V ({lo:.0f}-{hi:.0f})")
        if vf10 is not None:
            vf1 = m.get("vf_1m", vf10)
            if k == "schottky" and not sic:
                hv = r and r[1] >= 150
                lim = 0.75 if hv else 0.65
                big = (m.get("ir_5v") or 0) > 1e-4  # 20-300 A dice: mA leakage, tiny drop at 1-10 mA
                short = (m.get("vf_1") is not None and m["vf_1"] < 0.1) or vf10 < 0.005
                if (vf1 > lim and not big) or short:
                    bad.append(f"Vf(1mA) {vf1:.2f} V / Vf(10mA) {vf10:.2f} V is not a schottky forward voltage "
                               f"(Vf(1mA) <= {lim} V, Vf(1A) >= 0.1 V)")
                else:
                    notes.append(f"Vf(1mA) {vf1:.2f} V")
            elif k == "schottky" and sic:
                if not (0.3 <= vf10 <= 1.6):
                    bad.append(f"Vf(10mA) {vf10:.2f} V is not a SiC schottky forward voltage (0.3-1.6 V)")
            elif r and r[2] not in ("schottky",) and not sic:
                if not (0.3 <= vf10 <= 1.3):
                    bad.append(f"Vf(10mA) {vf10:.2f} V is not a silicon rectifier/signal diode (0.3-1.3 V)")
                else:
                    notes.append(f"Vf(10mA) {vf10:.2f} V")
    if bad:
        return {"level": 0, "why": "; ".join(bad)}
    checked = [n for n in notes if n != "unverified"]
    if checked and "unverified" not in notes:
        return {"level": 2, "why": "; ".join(checked)}
    return {"level": 1, "why": "; ".join(checked) or "runs; no spec from the name to check"}


def retire_wrong(kind, e, v):
    """Retire a part whose every copy runs but is wrong, when the error is gross (no fix was written for it)."""
    w = v["why"]
    u = e["mpn"].upper()
    if u.startswith((".", "WB_")) or u in ("DSSCLAMP", "SIMPLED", "LR5821", "BZX84C17V5"):
        return True  # IC-vendor helper stand-ins / names that are no part (no datasheet to fix them from)
    if "no reverse breakdown modelled" in w:
        return True
    if " LED" in w and "is outside" in w:
        return True
    m = re.search(r"V\((?:1mA|IZT [\d.]+ mA)\) ([\d.]+) V does not fit (?:Vz|VR/VRRM|VRWM|VBR) ([\d.]+)", w)
    if m:
        a, b = float(m.group(1)), float(m.group(2))
        if "VR/VRRM" in w:
            return False  # VRRM from the part number is a heuristic: flagged, not retired
        return a < 0.5 * b or a > 3 * b
    return False


# ---------------------------------------------------------------- not a diode at all
TUBE_PATH = re.compile(r"tube|valve|r[oö]hre|triode|pentode", re.I)


def rekind(kind, e, info, st):
    """(to, why) when the entry is not a diode of any kind."""
    p = e["file"]
    n = len(e.get("pins") or [])
    u = e["mpn"].upper()
    if e["type"] == "subckt":
        if n >= 3 and TUBE_PATH.search(p) and not re.search(r"diode|rect", p, re.I):
            return "other", f"vacuum tube model ({n} pins, file {p}) filed as a diode"
        if re.search(r"batt|18650|li-?ion|lipo|cell", p + " " + u, re.I) and n >= 2 and not re.search(r"diode", p, re.I):
            return "other", "battery model filed as a diode"
        if kind == "led" and n >= 3 and re.search(r"^H11|^4N\d|^MOC|^PC8|^TLP|^CNY|^VTL|^NSL|LDR|OPTO|^IL\d|^6N1|^HCPL",
                                                    u):
            return "other", f"optocoupler / LED-photocell module ({n} pins) filed as an LED"
        if re.search(r"(^|/)RF\.LIB$", p, re.I) and re.match(r"^B\d{4}$", u):
            return "other", "Motorola RF.LIB macro (controlled sources and a clamp, no junction) filed as a diode"
        f = info.get("foreign") or []
        el = info.get("elements") or {}
        if f and not el.get("d"):
            return "other", f"subcircuit with {', '.join(f).upper()} devices and no diode, filed as a {kind}"
    return None


JUNK = re.compile(r"^(D|DI|DIO|DIODE|DIODES|DMOD|DMODEL|DX|DY|DZ|DFOR|DFWD|DREV|DBV|DLIM|DIDEAL|IDEAL|IDEALD|IDEALDIODE|"
                  r"ZENER|DZENER|ZEN|SCHOTTKY|DSCH|DSCHOTTKY|LED|DLED|MODEL|DEFAULT|DUMMY|TEST|DSUB|DBODY|DBDY|DESD|"
                  r"DCLAMP|DSW|DSWITCH|DN|DP|DS|DB|DC|DE|DG|DL|DO|DQ|DT|DIN|DOUT|DMAIN|D\d{1,3}|DMOD\d+|DZ\d?|DD|DDD|"
                  r"DA|DK|DR|DF|DSIL|DSI|DGEN|DGENERIC|DSTD|DSTANDARD|DNOM|X|XX|XD|MOD|MOD\d|M\d{0,2}|\d{1,3}|"
                  r"DIODE\d{1,2}|DIDEAL\d|DIODEMOD|DIODEMODEL|DMODE|DBREAK|DBREAKZ|DBRK|DCH|DCHAN|DRECT|DREC|RECT|"
                  r"RECTIFIER)$")


def junk_name(key):
    if re.match(r"^M[1-7]$", key):
        return False  # SMA rectifiers M1..M7
    return bool(JUNK.match(key)) or len(key) == 0


def junk_rename(e):
    stem = os.path.splitext(e["file"].split("/")[-1])[0]
    stem = re.sub(r"[^A-Za-z0-9]+", "_", stem).strip("_")[:40]
    return f"{e['mpn']}_{stem}" if stem else f"{e['mpn']}_{e['id'][:6]}"


# ---------------------------------------------------------------- metadata
DISCRETE_WRONG_MAKERS = {"Analog Devices", "Analog Devices (Linear Technology)", "Linear Technology", "Maxim Integrated",
                         "Texas Instruments", "Texas Instruments (National)"}
BOILER = re.compile(r"@|CDNENC|contact|source:|engelhardt|bordodynov|author|written by|disclaim|copyright|all rights|warrant|\(c\)|licen[cs]e|confidential|^\+|^\.|^\*|^-+$|^=+$|"
                    r"model generated|created by|^rev|version|^date|^\d+/\d+/\d+", re.I)


def good_description(d, ke):
    return len(d) >= 4 and re.search(r"[A-Za-z]{3}", d) and not BOILER.search(d)


def card_mfg(e, info):
    p = info.get("params") or {}
    v = p.get("mfg")
    return norm_vendor(v.strip('"')) if v else None


def maker_vote(ke, copies, infos=None):
    """(manufacturer, why) to correct the keeper's maker, or None."""
    cur = ke.get("manufacturer")
    votes = {}
    for e in copies:
        mf = (infos or {}).get(e["id"])
        if mf:
            votes[mf] = votes.get(mf, 0) + 1
    if votes:
        best = max(sorted(votes), key=lambda k: votes[k])
        if best != cur and votes[best] >= 1:
            if cur and cur.split(" (")[0] == best.split(" (")[0]:
                return None
            return best, f"mfg= in {votes[best]} of {len(copies)} copies' model cards says {best} (catalog had {cur})"
        return None
    if cur in DISCRETE_WRONG_MAKERS and not re.match(r"^(ti|adi|lt|maxim)", ke["file"].split("/")[0], re.I):
        others = {}
        for e in copies:
            m = e.get("manufacturer")
            if m and m not in DISCRETE_WRONG_MAKERS:
                others[m] = others.get(m, 0) + 1
        if others:
            best = max(sorted(others), key=lambda k: others[k])
            return best, f"{cur} makes no discrete diodes; {others[best]} other copies name {best}"
        return None, (f"{cur} was guessed from the file header (LTspice / community file); it makes no discrete "
                      f"diodes and no copy names a maker")
    return None


# ---------------------------------------------------------------- fixes and datasheet checks
def load_fixes(kind, repo):
    p = os.path.join(repo, "library", "raw-fix", "audit", kind, "fixes.json")
    if not os.path.exists(p):
        return {}
    with open(p, encoding="utf-8") as f:
        return {canon(x["mpn"]): x for x in json.load(f)}


BENCH = {}       # id -> zener bench at IZT (audit_diodes_bench.json)
FIX_DS = []      # [{rx, datasheet, spec, read}] for the corrected models
FAMILY_DS = {}   # family -> datasheet URL (filled in audit_diodes_ds.json)
DATASHEETS = {}  # normalised MPN -> {"datasheet": url, "spec": "..."}


def load_ds(repo):
    b = os.path.join(HERE, "audit_diodes_bench.json")
    if os.path.exists(b):
        with open(b, encoding="utf-8") as f:
            BENCH.update(json.load(f))
    p = os.path.join(HERE, "audit_diodes_ds.json")
    if os.path.exists(p):
        with open(p, encoding="utf-8") as f:
            d = json.load(f)
        FIX_DS[:] = d.get("fix", [])
        DATASHEETS.update({canon(k): dict(v, name=k) for k, v in d.get("parts", {}).items()})


def datasheet_check(kind, key, ke, kst, kv, fx, retired=False):
    d = DATASHEETS.get(key)
    if not d or d.get("kind", kind) != kind:
        return None
    bench_txt = kv["why"]
    if fx:
        res = "fixed"
    elif retired:
        res = "retired"
    elif d.get("metric"):  # a datasheet number checked against the catalog bench
        m = kst.get("m") or {}
        v = vf20(m) if d["metric"] == "vf20" else m.get(d["metric"])
        if v is None:
            res = "ok (no bench value)"
        else:
            bench_txt = f"{d['metric']} = {v:.3g} V (datasheet {d['lo']}-{d['hi']} V)"
            res = "ok" if d["lo"] <= v <= d["hi"] else "wrong: " + bench_txt
    elif kv["level"] == 2:
        res = "ok"
    elif kv["level"] == 1:
        res = "ok (unverified by bench)"
    else:
        res = "wrong: " + kv["why"]
    return {"mpn": ke["mpn"], "part": d.get("name"), "keep": ke["id"], "datasheet": d["datasheet"],
            "spec": d.get("spec", ""), "read": d.get("read", ""), "bench": bench_txt, "result": res}


def fix_datasheet(kind, mpn):
    key = canon(mpn)
    for x in FIX_DS:
        if re.match(x["rx"], key):
            return x
    url = family_url(kind, mpn)
    return {"datasheet": url, "spec": "", "read": "re-read" if url.startswith("http") else "remembered"}


# ---------------------------------------------------------------- zener test current (datasheet IZT per family)
ONE_WATT = ("BZX85", "BZV85", "BZG05", "BZG03", "BZD27", "BZD17", "BZT03", "ZPY", "ZY", "BZW03", "ZMY")


def izt(mpn, vz, fam):
    """The datasheet test current IZT (A) of a zener family at voltage vz."""
    if fam == "1N47":
        return 0.25 / vz                       # 1 W: 1N4733A 5.1 V 49 mA, 1N4742A 12 V 21 mA, 1N4764A 100 V 2.5 mA
    if fam in ("1N52", "1N7"):
        return 0.020 if vz <= 12.5 else 0.125 / vz  # 1N5221..42 20 mA; 1N5245B 15 V 8.5 mA; 1N5256B 30 V 4.2 mA
    if fam == "1N53":
        return 1.25 / vz                       # 5 W: 1N5338B 5.1 V 240 mA, 1N5347B 10 V 125 mA
    if fam == "1N46":
        return 50e-6                           # 1N4678..1N4717 / MMSZ4678..: IZT 50 uA
    if fam == "1N59":
        return 0.375 / vz                      # 1.5 W: 1N5913B 3.3 V 113 mA, 1N5925B 10 V 37.5 mA
    if fam == "1N9":
        return 0.125 / vz                      # 1N957B 6.8 V 18.5 mA
    if fam == "1N41":
        return 250e-6                          # 1N4099..1N4135 low-noise: 250 uA
    if fam == "1N82x":
        return 7.5e-3
    if fam == "BZD23":
        return 0.100 if vz <= 4.0 else (0.050 if vz <= 4.2 else 0.025)  # Philips BZD23: C3V6 100 mA, C3V9 50, C4V3 25
    if fam in ("NZH", "NZX") and fam == "NZH":
        return 0.020 if vz <= 5.6 else (0.010 if vz <= 12 else 0.005)  # Nexperia NZH: 3V6B / 4V7B at 20 mA
    if fam in ONE_WATT:
        return 0.25 / vz
    return 5e-3 if vz < 27 else 2e-3           # BZX84 / BZX55 / BZX79 / BZT52 / MMSZ-letter / ZMM / ZPD / PDZ / UDZ


# ---------------------------------------------------------------- the part a name stands for
TAG_SUFFIX = re.compile(r"([-_](7|13)[-_]F|[-_]13|_ON|_PH|_IN|_SIE|_NXP|_ST|_TI|_VS|_DI|_ZTX|_GN|_TOS|_ROHM|_MOT|_FSC|_\d)$", re.I)


def canon(mpn):
    """Part key: the normalised MPN without library tags (`DI_BAS70`, `D1N4148`, `BAT18/SIE`, `BAT62_IN`,
    `D_1N5817_1` stand for BAS70, 1N4148, BAT18, BAT62, 1N5817). A prefix is only stripped when what is left is a
    part number the name rules recognise."""
    u = mpn.upper().split("/")[0].strip()
    u = TAG_SUFFIX.sub("", u)
    v = PREFIX.sub("", u, count=1)
    if v != u and len(v) >= 4 and _name_kind(v):
        u = v
    return re.sub(r"[^A-Z0-9]", "", u)


# ---------------------------------------------------------------- family datasheets fetched during the audit
FAMILY_URLS = [  # (kind, regex on the part key, URL, what the table gives)
    ("zener", r"^1N47[2-6]\d", "https://www.vishay.com/docs/85816/1n4728a.pdf", "VZ at IZT per part (1N4733A 5.1 V at 49 mA)"),
    ("zener", r"^MMSZ52\d\d", "https://www.onsemi.com/pdf/datasheet/mmsz5221bt1-d.pdf", "VZ min/nom/max at IZT 20 mA"),
    ("zener", r"^(1N|MMBZ)52\d\d", "https://www.onsemi.com/pdf/datasheet/1n5221b-d.pdf", "VZ at IZT (20 mA to 12 V, 1N5245B 8.5 mA)"),
    ("zener", r"^1N53[3-8]\d", "https://www.onsemi.com/pdf/datasheet/1n5333b-d.pdf", "VZ at IZT (1N5338B 5.1 V at 240 mA)"),
    ("zener", r"^BZX84", "https://www.onsemi.com/pdf/datasheet/bzx84c2v4lt1-d.pdf", "VZ min/nom/max at IZT 5 mA"),
    ("zener", r"^BZX55", "https://www.vishay.com/docs/85604/bzx55.pdf", "VZ min/max at IZT 5 mA"),
    ("zener", r"^MM3Z", "https://www.onsemi.com/pdf/datasheet/mm3z2v4t1-d.pdf", "VZ min/nom/max at IZT 5 mA"),
    ("diode", r"^1N400[1-7]", "https://www.vishay.com/docs/88503/1n4001.pdf", "VRRM 50..1000 V, VF 1.1 V at 1 A"),
    ("diode", r"^UF400[1-7]", "https://www.vishay.com/docs/88755/uf4001.pdf", "VRRM 50..1000 V, VF 1.0 / 1.7 V at 1 A, trr 50 / 75 ns"),
    ("diode", r"^(1N914|1N4148|1N4448)", "https://www.onsemi.com/pdf/datasheet/1n914-d.pdf", "VRRM 100 V, V(BR) 75 V at 5 uA, VF <= 1.0 V at 10 mA"),
    ("diode", r"^BAV99", "https://www.onsemi.com/pdf/datasheet/bav99lt1-d.pdf", "VR 100 V, VRRM 100 V"),
    ("diode", r"^MUR1\d{2,3}$", "https://www.onsemi.com/pdf/datasheet/mur120-d.pdf", "MUR105..MUR160 series, VRRM from the number"),
    ("schottky", r"^1N581[789]", "https://www.onsemi.com/pdf/datasheet/1n5817-d.pdf", "VRRM 20/30/40 V; VF <= 0.32-0.34 V at 0.1 A, 0.45-0.60 V at 1 A"),
    ("schottky", r"^SS1[2-6]", "https://www.vishay.com/docs/88746/ss12.pdf", "VRRM 20..60 V, VF 0.50 / 0.75 V at 1 A"),
    ("schottky", r"^BAT54", "https://www.onsemi.com/pdf/datasheet/bat54t1-d.pdf", "V(BR) >= 30 V; VF 0.29 typ / 0.32 max at 1 mA, 0.41 / 0.50 at 30 mA"),
    ("schottky", r"^BAS70", "https://www.diodes.com/assets/Datasheets/ds11007.pdf", "V(BR) >= 70 V; VF <= 0.41 V at 1 mA, <= 1.0 V at 15 mA"),
    ("schottky", r"^MBR05[234]0", "https://www.onsemi.com/download/data-sheet/pdf/mbr0530t1-d.pdf", "MBR0520/0530/0540: VRRM 20/30/40 V"),
    ("schottky", r"^SS3[2-6]", "https://datasheetspdf.com/pdf/1229556/Vishay/SS32/1", "SS32..SS36: VRRM 20..60 V, 3 A"),
    ("schottky", r"^B3[34]0", "https://dtsheet.com/doc/41414/vishay-b340a", "B330LA / B340A: VR 30 / 40 V"),
    ("schottky", r"^MBRS340", "https://www.vishay.com/en/product/94398/", "VS-MBRS340: VR 40 V"),
    ("schottky", r"^(BAT85|BAT4[23])", "https://www.alldatasheetit.com/html-pdf/58905/DIODES/BAT43/179/1/BAT43.html", "BAT42 / BAT43 / BAT85: VRRM 30 V"),
    ("schottky", r"^BAT46", "https://datasheetspdf.com/pdf/1393060/nexperia/BAT46WH/1", "BAT46: VR 100 V"),
    ("diode", r"^1N540[0-8]", "https://www.rcscomponents.kiev.ua/datasheets/1n5400.pdf", "1N5400..1N5408: VRRM 50..1000 V, VF 1.2 V at 3 A"),
    ("diode", r"^S1[ABDGJKM]$", "https://storage.sea.com.ua/tech_info/vishay/s1.pdf", "S1A..S1M: VRRM 50..1000 V (Vishay 88711)"),
    ("diode", r"^ES1[A-D]", "https://storage.sea.com.ua/tech_info/vishay/ES1AthruES1D.pdf", "ES1A..ES1D: VRRM 50..200 V, trr 15 ns"),
    ("diode", r"^FR10[1-7]", "https://ro.maritex.com.pl/product/attachment/68851/FR107.pdf", "FR101..FR107: VRRM 50..1000 V"),
    ("diode", r"^MUR160", "https://wmsc.lcsc.com/wmsc/upload/file/pdf/v2/lcsc/2109070930_FUXINSEMI-MUR160_C2894303.pdf", "MUR160: VRRM 600 V"),
    ("diode", r"^BYV26", "https://pdf.jiepei.com/byv26c-22351306.html", "BYV26A..E: 200..1000 V (BYV26C 600 V)"),
]


def family_url(kind, mpn):
    key = canon(mpn)
    for k, rx, url, what in FAMILY_URLS:
        if k == kind and re.match(rx, key):
            return url
    return "no datasheet fetched; values from the part-number series table / the vendor model's own header"


def family_spec(kind, mpn):
    key = canon(mpn)
    for k, rx, url, what in FAMILY_URLS:
        if k == kind and re.match(rx, key):
            return url, what
    return None


def bidirectional(e):
    """Bidirectional TVS / ESD part (no forward drop: breakdown both ways)."""
    u = e["mpn"].upper()
    pins = [p.upper() for p in (e.get("pins") or [])]
    if pins[:2] == ["A1", "A2"] or pins[:2] == ["ANODE1", "ANODE2"]:
        return True
    t = tvs(u)
    return bool(t and re.search(r"\d(C|CA|B)(-[A-Z0-9]+)?$", u.split("/")[0]))


def tvs_it(v0, how):
    """TVS breakdown test current IT: 10 mA up to about 10 V of breakdown, 1 mA above (SMAJ / SMBJ / SMCJ / P6KE tables)."""
    vbr = v0 * 1.17 if how == "vrwm" else v0
    return 10e-3 if vbr < 10.5 else 1e-3
