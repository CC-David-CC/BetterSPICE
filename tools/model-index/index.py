"""BetterSPICE model catalog indexer.

Scans SPICE model folders, finds every .model and .subckt definition and writes a metadata-only catalog
(paths and metadata, never model text) for the UI library panel:

    ui/public/catalog/models-<kind>[-<n>].json   arrays of entries, each file < 8 MB
    ui/public/catalog/categories.json            counts per kind / dialect / source / manufacturer + file list
    ui/public/catalog/fragments.json             building blocks left out of the shards (is_fragment)

Entry: {id, mpn, kind, manufacturer, dialect, encrypted, pins, file, line, description, source, type}
  kind     diode/zener/schottky/led/npn/pnp/nmos/pmos/jfet/opamp/comparator/regulator/reference/timer/logic/other
  dialect  pspice / ltspice / hspice / generic
  file     path relative to the source root (see "sources" in categories.json); line is 1-based
  type     the SPICE card: "model:<TYPE>" (D, NPN, VDMOS, ...) or "subckt"

Usage (run with -I because it reads third-party files):
    python -I tools/model-index/index.py [--out ui/public/catalog] [--source NAME=PATH ...]
Default sources: the KiCad-Spice-Library and VA-Models clones, library/raw, and the local LTspice library.
"""
import argparse
import hashlib
import json
import multiprocessing
import os
import re
import sys
import time
from collections import Counter, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, "..", ".."))
MAIN = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))  # the repo
DEFAULT_SOURCES = [
    ("kicad", os.path.join(MAIN, "sources", "models", "KiCad-Spice-Library", "Models")),
    ("va-models", os.path.join(MAIN, "sources", "models", "VA-Models")),
    ("raw", os.path.join(MAIN, "library", "raw")),
    # replacement downloads from vendor sites (tools/model-index/fetch_vendor.py: library/raw-fix/<agent>/<vendor>/,
    # SOURCES.txt per vendor); skipped when the folder does not exist
    ("rawfix", os.path.join(MAIN, "library", "raw-fix")),
    ("ltspice", os.path.join(os.environ.get("LOCALAPPDATA", ""), "LTspice", "lib")),
]

SPICE_EXT = {".lib", ".mod", ".sub", ".spi", ".cir", ".txt", ".fam", ".model", ".ckt", ".inc", ".sp", ".dio", ".bjt",
             ".mos", ".jft", ".lb", ".mdl", ".pspice", ".spice", ".ltspice", ".net", ".subckt", ".l", ".m", ".s", ".bead",
             ".cap", ".ind", ".res", ".sbckt", ".models", ".plb", ".olb_spice", ".prm", ".cmp", ".spx", ".ibs_spice"}
SKIP_EXT = {".asc", ".asy", ".pdf", ".png", ".jpg", ".jpeg", ".gif", ".bmp", ".ico", ".svg", ".zip", ".7z", ".rar", ".gz", ".tar",
            ".exe", ".dll", ".msi", ".olb", ".dsn", ".kicad_sym", ".lib_sym", ".pdsprj", ".raw", ".html", ".htm", ".md",
            ".py", ".js", ".json", ".xml", ".csv", ".va", ".vams", ".osdi", ".c", ".h", ".cpp", ".o", ".so", ".log",
            ".gitignore", ".yml", ".yaml", ".toml", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".sym", ".bsy",
            ".sch", ".schdoc", ".pcbdoc", ".brd", ".gbr", ".step", ".stp", ".dxf", ".sxsch", ".sxslb", ".tsc", ".tsm",
            ".cdr", ".mp3", ".wav", ".mp4", ".avi", ".ttf", ".otf", ".woff", ".pyc", ".class", ".jar", ".db", ".sqlite",
            ".mdb", ".bak", ".tmp", ".lnk", ".url", ".rtf", ".odt", ".ods", ".tex", ".bib", ".ps", ".eps"}
SNIFF_MAX = 20 * 1024 * 1024  # files with an unknown extension are read only below this size
MAX_BYTES = 60 * 1024 * 1024
MAX_FILE_JSON = 7_500_000

VENDORS = [
    "Texas Instruments", "Analog Devices", "Linear Technology", "Maxim", "Microchip", "ON Semiconductor", "onsemi",
    "Fairchild", "Infineon", "International Rectifier", "STMicroelectronics", "NXP", "Philips", "Nexperia", "Vishay",
    "Diodes Incorporated", "Diodes Inc", "Zetex", "Rohm", "Toshiba", "Renesas", "Intersil", "National Semiconductor",
    "Burr-Brown", "Motorola", "Siliconix", "Central Semiconductor", "Alpha & Omega", "Alpha and Omega", "Wolfspeed",
    "Cree", "GaN Systems", "EPC", "Efficient Power Conversion", "Panasonic", "Murata", "TDK", "Wurth", "Würth",
    "Coilcraft", "Bourns", "Littelfuse", "Microsemi", "IXYS", "Semikron", "Mitsubishi", "Sanken", "Allegro",
    "Power Integrations", "Monolithic Power", "Richtek", "Torex", "Nichicon", "Kemet", "AVX", "Comchip",
    "Taiwan Semiconductor", "Micro Commercial", "MCC", "Panjit", "Sharp", "Avago", "Broadcom", "Lite-On", "Everlight",
    "Osram", "Cypress", "Harris", "RCA", "Signetics", "Raytheon", "Exar", "Elantec", "Semtech", "Apex", "Supertex",
    "Advanced Linear Devices", "Unitrode", "Siemens", "Hitachi", "NEC", "Sanyo", "Fuji", "Ixys", "Qorvo", "Navitas",
    "Transphorm", "UnitedSiC", "Genesic", "SemiQ", "Toshiba", "Micrel", "Holtek", "Skyworks", "Silicon Labs",
]
VENDOR_ALIASES = {"onsemi": "ON Semiconductor", "Diodes Inc": "Diodes Incorporated", "Würth": "Wurth Elektronik",
                  "Wurth": "Wurth Elektronik", "Alpha and Omega": "Alpha & Omega", "Ixys": "IXYS",
                  "Efficient Power Conversion": "EPC", "Burr-Brown": "Texas Instruments (Burr-Brown)",
                  "National Semiconductor": "Texas Instruments (National)", "Linear Technology": "Analog Devices (Linear Technology)"}
PATH_VENDORS = {"ti": "Texas Instruments", "wurth-ltspice": "Wurth Elektronik", "wurth-pspice": "Wurth Elektronik",
                "wurth-qspice": "Wurth Elektronik", "wurth-web-zips": "Wurth Elektronik", "nichicon": "Nichicon",
                "coilcraft": "Coilcraft", "gh-metacollin-LTspiceInfineonNMOSLibrary": "Infineon",
                "ti-regulators": "Texas Instruments", "infineon": "Infineon", "wolfspeed": "Wolfspeed", "murata": "Murata",
                "murata-lib": "Murata", "adi-web": "Analog Devices", "apex-analog": "Apex Microtechnology",
                "onsemi-reg": "ON Semiconductor", "kyocera-avx": "Kyocera AVX", "panjit": "Panjit",
                "that-corp": "THAT Corporation", "ti-pspice": "Texas Instruments", "vishay": "Vishay",
                "smc-diodes": "SMC Diode Solutions", "diotec": "Diotec", "central-semi": "Central Semiconductor",
                "torex": "Torex", "adi": "Analog Devices", "onsemi": "ON Semiconductor", "microchip": "Microchip",
                "diodes": "Diodes Incorporated", "nxp": "NXP", "nexperia": "Nexperia", "stmicro": "STMicroelectronics", "ihp": "IHP"}

MODEL_KIND = {"D": "diode", "NPN": "npn", "PNP": "pnp", "LPNP": "pnp", "NMOS": "nmos", "PMOS": "pmos",
              "NJF": "jfet", "PJF": "jfet", "NMF": "jfet", "PMF": "jfet"}
CARD_RE = re.compile(r"^\s*\.(model|subckt|subcircuit)\s+(\S+)(.*)$", re.I)
ENDS_RE = re.compile(r"^\s*\.ends\b", re.I)


# ---------------------------------------------------------------- reading
def decode(raw):
    """bytes -> str, handling UTF-16 (BOM or NUL pattern), UTF-8 (BOM), Latin-1. Returns (text, encoding) or (None, why)."""
    if raw.startswith(b"\xff\xfe") or raw.startswith(b"\xfe\xff"):
        return raw.decode("utf-16", errors="replace"), "utf-16"
    sample = raw[:4096]
    if sample:
        nul = sample.count(b"\x00")
        if nul > len(sample) * 0.3:
            even = sample[0::2].count(b"\x00")
            odd = sample[1::2].count(b"\x00")
            if odd > even * 4:
                return raw.decode("utf-16-le", errors="replace"), "utf-16-le"
            if even > odd * 4:
                return raw.decode("utf-16-be", errors="replace"), "utf-16-be"
            return None, "binary"
        if nul > 0:
            return None, "binary"
    if raw.startswith(b"\xef\xbb\xbf"):
        return raw[3:].decode("utf-8", errors="replace"), "utf-8-sig"
    try:
        return raw.decode("utf-8"), "utf-8"
    except UnicodeDecodeError:
        return raw.decode("latin-1"), "latin-1"


def logical_lines(text):
    """Yields (line_no, text) with '+' continuations joined, CR / CRLF normalised."""
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    cur, start = None, 0
    for i, ln in enumerate(text.split("\n"), 1):
        s = ln.lstrip()
        if s.startswith("+") and cur is not None:
            cur += " " + s[1:]
            continue
        if cur is not None:
            yield start, cur
        cur, start = ln, i
    if cur is not None:
        yield start, cur


def norm_text(parts):
    """Canonical text of a definition for duplicate detection: comments, blank lines and spacing do not matter."""
    out = []
    for p in parts:
        t = strip_inline_comment(p).strip()
        if not t or t[0] in "*$;" or t.startswith("//"):
            continue
        out.append(re.sub(r"\s+", " ", t).upper())
    return "\n".join(out)


def text_hash(parts):
    return hashlib.sha1(norm_text(parts).encode("utf-8", "replace")).hexdigest()[:20]


def strip_inline_comment(s):
    for mark in (";", " $ ", "\t$ "):
        k = s.find(mark)
        if k >= 0:
            s = s[:k]
    return s


# ---------------------------------------------------------------- classification
def detect_dialect(text, path):
    low = path.lower().replace("\\", "/")
    t = text[:200000]
    score = Counter()
    if "/ltspice/" in low or "ltspice" in low:
        score["ltspice"] += 2
    if "pspice" in low or low.endswith(".fam") or low.endswith(".olb_spice"):
        score["pspice"] += 2
    if "hspice" in low:
        score["hspice"] += 2
    if re.search(r"\b(Rser|Rpar|Cpar|Lser)\s*=", t, re.I):
        score["ltspice"] += 3
    if re.search(r"LTspice", t):
        score["ltspice"] += 2
    if re.search(r"\bVDMOS\b", t, re.I):
        score["ltspice"] += 2
    if re.search(r"^\s*A\w*\s+(\S+\s+){7}\S*(AND|OR|BUF|INV|XOR|SCHMITT|DFLOP|SRFLOP|VARISTOR|OTA)\b", t, re.I | re.M):
        score["ltspice"] += 3
    if re.search(r"\bmfg\s*=", t, re.I):
        score["ltspice"] += 1
    if re.search(r"\bPARAMS\s*:", t, re.I):
        score["pspice"] += 3
    if re.search(r"\b[EG]\w*\s+.*\bVALUE\s*=", t, re.I):
        score["pspice"] += 2
    if re.search(r"\bTABLE\b", t) and re.search(r"^\s*[EG]", t, re.M):
        score["pspice"] += 1
    if re.search(r"PSpice|OrCAD|Cadence", t, re.I):
        score["pspice"] += 2
    if re.search(r"\bAKO\s*:", t, re.I) or re.search(r"\$CDNENCSTART", t):
        score["pspice"] += 3
    if re.search(r"^\s*U\w+\s+(UGATE|UEFF|PINDLY|LOGICEXP|STIM)", t, re.I | re.M):
        score["pspice"] += 3
    if re.search(r"HSPICE|\.protect\b|\.unprotect\b", t, re.I):
        score["hspice"] += 3
    if re.search(r"=\s*'[^']*'", t):
        score["hspice"] += 1
    if re.search(r"^\s*\.lib\s+\S+\s*$", t, re.I | re.M) and re.search(r"^\s*\.endl\b", t, re.I | re.M):
        score["hspice"] += 2
    if not score:
        return "generic"
    best, val = score.most_common(1)[0]
    return best if val >= 2 else "generic"


NL = chr(10)
PROTECT_RE = re.compile(r"\.protect(?![A-Za-z])", re.I)
ENC_RE = re.compile(r"LTspice Encrypted|\$CDNENCSTART|\.protect\b|Begin Encrypted|ENCRYPTED BLOCK|\*\s*encrypted", re.I)


MFG_ALIASES = {"diodesinc": "Diodes Incorporated", "diodes": "Diodes Incorporated", "onsemi": "ON Semiconductor",
               "on semi": "ON Semiconductor", "on": "ON Semiconductor", "nsc": "Texas Instruments (National)",
               "national": "Texas Instruments (National)", "national semi": "Texas Instruments (National)",
               "ti": "Texas Instruments", "texas": "Texas Instruments", "texas instruments inc": "Texas Instruments",
               "linear technology corporation": "Analog Devices (Linear Technology)", "ltc": "Analog Devices (Linear Technology)",
               "linear tech": "Analog Devices (Linear Technology)", "adi": "Analog Devices", "st": "STMicroelectronics",
               "stmicro": "STMicroelectronics", "ir": "International Rectifier", "irf": "International Rectifier",
               "aos": "Alpha & Omega", "alpha omega": "Alpha & Omega", "ussr": "USSR", "nxp semiconductors": "NXP",
               "philips semiconductors": "Philips", "linear systems": "Linear Systems", "vishay siliconix": "Vishay (Siliconix)"}
_CANON = {v.lower(): VENDOR_ALIASES.get(v, v) for v in VENDORS}


def norm_vendor(name):
    """One spelling per manufacturer: `rohm`, `ROHM` -> Rohm, `International_Rectifier` -> International Rectifier,
    `DiodesInc` -> Diodes Incorporated, `NSC` -> Texas Instruments (National). Unknown names keep their own spelling
    with underscores turned into spaces (title-cased when they were all lower or all upper case)."""
    if not name:
        return None
    n = re.sub(r"\s+", " ", name.replace("_", " ").strip().strip('"').strip())
    if not n:
        return None
    low = n.lower().rstrip(".")
    low = re.sub(r"\b(inc|corp|corporation|co|ltd|gmbh|ag)\b\.?", "", low).strip(" ,.")
    if low in MFG_ALIASES:
        return MFG_ALIASES[low]
    if low in _CANON:
        return _CANON[low]
    if n in VENDOR_ALIASES:
        return VENDOR_ALIASES[n]
    for v in sorted(_CANON, key=len, reverse=True):  # "Infineon Technologies" -> Infineon
        if len(v) > 3 and low.startswith(v + " ") and "(" not in low:
            return _CANON[v]
    if n.islower() or (n.isupper() and len(n) > 4):
        n = n.title()
    return n


def find_vendor(text_head, path):
    parts = path.replace("\\", "/").split("/")
    for i, p in enumerate(parts):
        if p in PATH_VENDORS:
            return PATH_VENDORS[p]
        if p.lower() == "manufacturer" and i + 1 < len(parts):
            return VENDOR_ALIASES.get(parts[i + 1], parts[i + 1])
    for v in VENDORS:
        if v.lower() in path.lower():
            return VENDOR_ALIASES.get(v, v)
    head = text_head[:3000]
    for v in VENDORS:
        if re.search(r"(?<![A-Za-z])" + re.escape(v) + r"(?![A-Za-z])", head, re.I if len(v) > 4 else 0):
            return VENDOR_ALIASES.get(v, v)
    return None


_VENDOR_RES = None


def block_vendor(block, file_vendor, path_vendor):
    """The maker named in the comment block directly above one definition, when the file-level guess is weak.

    A collection file (gh-RuiNelson-SpiceModelCollection/fets.lib: AO3400 "(C) Alpha and Omega Semi" next to an Infineon
    IRF3205) has one maker per model, but `find_vendor` reads the first 4000 characters once per file: every model in it got
    the first maker named there (AO3400 and AO3401 were listed as Infineon). A vendor found from the path (a vendor folder)
    is trusted for the whole file; otherwise the block above the definition decides, if it names a maker."""
    global _VENDOR_RES
    if path_vendor or not block:
        return None
    if _VENDOR_RES is None:
        _VENDOR_RES = [(v, re.compile(r"(?<![A-Za-z])" + re.escape(v) + r"(?![A-Za-z])", re.I if len(v) > 4 else 0)) for v in VENDORS]
    # the nearest line that credits a maker: "(C) X", "Copyright X" or the *SRC=part;part;family;MAKER; field (a line such as
    # "Ref: International Rectifier Digest" names a source, not the maker of the model)
    credit = [c for c in block if re.search(r"\(c\)|copyright|SRC=", c, re.I)]
    if not credit:
        return None
    for v, r in _VENDOR_RES:
        if r.search(credit[-1]):
            nv = norm_vendor(VENDOR_ALIASES.get(v, v))
            return nv if nv and nv != file_vendor else None
    return None


SUB_PATTERNS = [
    ("timer", re.compile(r"(^|[^0-9])(555|556|7555|7556)([^0-9]|$)|TIMER|^TLC55[1-9]", re.I)),
    ("reference", re.compile(r"^(TL431|TL432|TLV431|LM4040|LM4041|LM385|LM336|LT1009|LT1004|LT1019|LT1021|LT1236|LT6650|LTC665\d|LT665\d|LT1790|ADR\d|REF\d|MAX60\d\d|MAX61\d\d|LM4050|LM4120|LM4140|AD58\d|AD780|ATL431|AZ431|KA431|LMV431)", re.I)),
    ("comparator", re.compile(r"^(LM393|LM339|LM311|LM2901|LM2903|LM306|LM319|LT101[16]|LT1394|LT1671|LT1719|LT1720|LTC6752|LTC1440|TLV3\d\d\d(?!\d)|TLV7\d\d\d(?!\d)|TL331|TL3016|LMV33\d|LMV76\d|LMV7219|MAX9\d\d\d?|ADCMP\d|AD790|AD8561|AD8611|LM397|LM2903|LMC7211|LMC7221|TLC3702|TLC339|TLC393|NCS2200|MCP65\d\d|MCP654\d)", re.I)),
    ("regulator", re.compile(r"^(LM317|LM337|LM350|LM338|LM1117|AMS1117|LD1117|LM78|LM79|L78|L79|MC78|MC79|UA78|7[89]\d\d|LM29[34]\d|LP29\d\d|LP38\d\d|LP59\d\d|LT1\d\d\d-?\d?\.?\d?$|LT1083|LT1084|LT1085|LT1086|LT3080|LT3045|LT3042|LT176[1-4]|LT1963|LTC3\d\d\d|LT3\d\d\d|LT8\d\d\d|LTM\d|TPS[5-7]\d\d|TPS6\d\d\d\d|TLV7\d\d|MIC5\d\d\d|MIC29\d\d\d|AP21\d\d|AP7\d\d\d|XC62|RT9\d\d\d|LM25\d\d\d?|LM26\d\d\d?|LM27\d\d\d?|LM5\d\d\d|LM20\d\d\d|MP1\d\d\d|MP2\d\d\d|ADP\d\d\d\d|MAX1\d\d\d|MAX8\d\d\d|NCP\d\d\d\d?|UC384\d|UC284\d|TL494|SG3525|L4960|L5973|L6562|LM2575|LM2576|LM2596|LM2577|MC34063|MC33063)", re.I)),
    ("logic", re.compile(r"^(74|SN74|54|CD4\d\d\d|HEF4|MC14\d\d\d|4\d\d\d[A-Z]*$|NC7|TC74|74LVC|74HC|74AC|74LS|SN54)", re.I)),
    ("opamp", re.compile(r"^(LM\d|TL0\d\d|TL07|TL08|TLC\d|TLV\d|TLE\d|OP\d|OPA\d|AD8\d|AD7\d\d|AD5\d\d|AD6\d\d|ADA4|LT1\d\d\d|LT6\d\d\d|LTC1\d\d\d|LTC2\d\d\d|LTC6\d\d\d|MCP6[0-9A-Z]\d|MCP60|NE55\d\d|NE53\d\d|SE5534|LF\d|CA3\d\d\d|UA7\d\d|uA7\d\d|MC33\d\d\d|MC34\d\d\d|MC14\d\d|THS\d|LMV\d|LMC\d|LMP\d|LME\d|NJM\d|RC4\d\d\d|ALD\d|AD82\d|OPA|INA\d|AMP\d|MAX4\d\d\d?|MAX9[0-9]\d\d|TS9\d\d|TSV\d|TS27|LMH\d|EL\d\d\d\d|HA\d\d\d\d|CLC\d|LH0\d\d)", re.I)),
]
MOSFET_NAME = re.compile(r"^(IPP|IPB|IPD|IPA|IPW|IPI|IPT|IPZ|IPL|IPN|ISC|ISZ|BSC|BSZ|BSS|BSP|BSD|BSO|BSF|IRF|IRL|IRFB|IRFP|IRFS|IRFR|IRFU|IRLR|IRLB|SPP|SPB|SPA|SPD|SPW|SPI|STP|STB|STD|STF|STW|STL|STH|FDP|FDS|FDD|FDB|FDN|FDC|FDMS|FDMC|FQP|FQD|FQA|AO\d|AON|AOD|AOT|SI\d|SIR|SIS|SIA|SQ[JSDM]|NTD|NTB|NTMFS|NVD|NVMFS|DMN|DMP|DMG|CSD|TK\d|TPH|TPN|TPC|TPW|EPC|GS6|IGT|IGO|IGLD|SCT|C2M|C3M|UJ\d|NVH|NTH|IXF|IXT|PSMN|BUK|PMV|PMN|2N7|NX\d)", re.I)
PCH_NAME = re.compile(r"(\dP\d|^IRF9|^IRFR9|^IRFU9|^IRLML6402|^IRLML2244|^BSS84|^BSS83P|^DMP|^AO\d\d0[1-9]$|^AO34|^FDN3\d\dP|^FDS\d+P|^NTR41|^SI\d+\w*DS?P|P-?CH|PMOS|PFET|^SQ\w+EP)", re.I)
TVS_NAME = re.compile(r"^(SMAJ|SMBJ|SMCJ|SMDJ|P4SMA|P6SMB|P6KE|1\.5KE|1\.5SMC|BZW|BZT|SA\d|SMF\d|TPSM|ESD\d|PESD|TVS(?!OP)|5KP|15KP|SMLJ|LCE|TPD\d)", re.I)  # TVSOP = TI package parasitics
# Zener and TVS families by part number (catalog clean-up 2026-11-11: 2-pin subcircuits of these families were filed as
# plain diodes because a zener subcircuit holds only plain `D` models: a forward diode, a reverse diode and a series V
# source for the knee). Zeners: Nexperia / NXP BZX, BZT, BZV, BZD, BZB, BZG, PZU, PDZ, PLVA; onsemi MMSZ, MMBZ, MM3Z / MM5Z,
# SZ (automotive) prefixes, NZ9F, NZL, NZD; Central CMZ; Diodes Inc DDZ, Rohm UDZ / EDZ / RLZ, Vishay TZM / TZX / ZMM / ZPD,
# 1N47xx / 1N52xx / 1N53xx / 1N59xx / 1N46xx, SMAZ / SMBZ, 1SMA59xx / 1SMB59xx. TVS (filed under zener as well: a TVS
# is an avalanche diode with BV / IBV, the library splits it into Protection > TVS by family): SMAJ / SMBJ / SMCJ /
# SMDJ, P4SMA, P6SMB, P6KE / P6KA, 1.5KE, 1SMA / 1SMB xxA, 1PMT, 3SMC, SA / SAC, SMF, TPSMx (Vishay), Wurth TVSP, onsemi
# ESDxx / NUPxxxx / NZQA, Nexperia PESD, PTVS, SM6T / SM15T (ST), 5KP / 15KP, SMLJ, LCE, BZW04 / BZW06.
ZENER_TVS_NAME = re.compile(
    r"^(?:DI_|SZ)?(BZX|BZT|BZV|BZD|BZY|BZB|BZG|PZU\d|PDZ\d|PLVA|MMSZ|MMBZ|MM[135]Z|CMZ\d|SMAZ|SMBZ|NZ9F|NZ[HLX]\d|NZD\d|NZMM"
    r"|DDZ|UDZ|EDZ|RLZ|TZM|TZX|ZMM|ZPD|1N4[67]\d\d|1N5[239]\d\d|1SM[AB]59\d\d"
    r"|SMAJ|SMBJ|SMCJ|SMDJ|P4SMA|P6SMB|P6KE|P6KA|P6AFC|1\.?5KE|1P5KE|1\.?5SMC|1SM[AB]\d+(?:[._V]\d+)?C?A|1PMT|3SMC|SM6T|SM15T"
    r"|5KP|15KP|SMLJ|LCE\d|BZW0[46]|SA\d+(?:[._V]\d+)?C?A(?![0-9])|SAC\d|SMF\d|TPSM[ABCP]|TVSP?_|TVS(?!OP)|ESD\d|ESDR\d|ESDM\d|PESD|NUP\d|NZQA|PTVS)",
    re.I)
# What the comment block above a definition says: the PSpice Model Editor's `*SRC=part;part;Diodes;Zener <=10V;...` and
# `*SYM=HZEN` lines (KiCad and Micro-Cap libraries), or the words zener / TVS / transient voltage suppressor.
ZENER_HINT = re.compile(r"SYM=HZEN\b|SRC=[^;\n]*;[^;\n]*;[^;\n]*;\s*Zener|\bzener\b|\bTVS\b|transient voltage suppress", re.I)
# Current-sense amplifiers by part number (F2, 28 Nov): a difference amplifier with a fixed or resistor-set gain for the
# voltage across a shunt, with op-amp-like pin names (IN+ IN- VS GND OUT), so the name and pin rules filed many under
# opamp. The op-amp bench then measured the fixed gain as open-loop gain (INA293A1: 26.0 dB = 20 V/V, its A1 gain) and an
# op-amp follower around one does not converge. Datasheet families: TI INA138/139, INA168-170, INA180-186, INA19x, INA20x,
# INA210-216, INA225, INA240/241, INA250/253, INA270/271, INA28x, INA29x, INA301-303, INA310, INA381 (and the duals
# INA2180/2181/2191/2290); ADI AD8205-8209, AD8210/8211/8217/8218, AD8410/8417/8418; LT LT610x, LTC610x, LT1787, LT1999;
# Maxim MAX4069, MAX4080/4081, MAX4172/4173, MAX4372-4378, MAX9610/9611, MAX9634, MAX9918-9920, MAX9922/9923,
# MAX9928/9929, MAX40056, MAX40080. Not INA2132 (a dual difference amplifier), MAX9921 (Hall) or MAX9924-9927 (VR sensor).
CURRENT_SENSE_NAME = re.compile(
    r"^(?:INA(?:13[89]|16[89]|170|18[0-6]|19\d|20\d|21[0-6]|225|24[01]|25[03]|27[01]|28[0-6]|29[0-7]|30[1-3]|310|381"
    r"|218[01]|219[01]|2290)(?!\d)"
    r"|AD8(?:20[5-9]|21[0178]|41[078])(?!\d)|LTC?610[0-8](?!\d)|LT1787(?!\d)|LT1999(?!\d)"
    r"|MAX(?:4069|408[01]|417[23]|437[2-8]|961[01]|9634|99(?:1[89]|20|2[23]|2[89])|40056|40080)(?!\d))",
    re.I)
# A MOSFET by its pins: drain / gate / source (or d / g / s), and besides them only Kelvin / sense source, bulk and
# thermal pins (Infineon OptiMOS / CoolMOS / CoolSiC: `drain gate source source_k Tj Tcase`). Those vendor models call
# their level subcircuit with X cards, so no transistor is seen inside and they used to be filed as `other`.
MOS_PINS = ({"d", "g", "s"}, {"drain", "gate", "source"})
MOS_EXTRA_PINS = {"source_k", "sourcek", "ks", "sk", "kelvin", "source_sense", "sense", "ss", "tj", "tc", "tcase", "ttop", "tbottom",
                  "tamb", "ta", "tsp", "tsolder_joint", "ts", "substrate", "sub", "psub", "bulk", "b"}


def mosfet_pins(pins):
    """Three to seven pins that are those of one MOSFET (no second gate or drain, no IC pin)."""
    low = [p.strip().lower() for p in pins]
    if not 3 <= len(low) <= 7 or len(set(low)) != len(low):
        return False
    s = set(low)
    if not any(x <= s for x in MOS_PINS):
        return False
    return all(p in MOS_EXTRA_PINS for p in low if p not in ("d", "g", "s", "drain", "gate", "source"))


def mos_polarity_by_name(name):
    r"""nmos / pmos of a MOSFET from its name, for models that show no transistor of their own. PCH_NAME's `\dP\d` also
    matches Infineon CoolMOS P6 / P7 (`IPA60R180P7S`: N-channel; <voltage>R<mOhm> names are CoolMOS / CoolSiC, all
    N-channel) and sky130 sizes (`W1p65`): those are settled first. Infineon small-signal SIPMOS ends in SP / P for
    P-channel (BSL207SP, BSS84P), SN / N for N-channel (BSS138N)."""
    u = name.upper()
    if re.search(r"NFET|NMOS|N-?CH", u):
        return "nmos"
    if re.search(r"PFET|PMOS|P-?CH", u):
        return "pmos"
    if re.match(r"^A?I[A-Z]{1,4}\d{2,3}R\d", u):
        return "nmos"
    if re.match(r"^BS[A-Z]\d{2,3}S?P(_|$)", u):
        return "pmos"
    return "pmos" if PCH_NAME.search(u) else "nmos"


def capacitor_body(el):
    """Element counts of a two-pin subcircuit (first letter -> count) that make it a capacitor model: an RC ladder (three
    or more C elements) with at most one diode for leakage / reverse bias, and nothing active. AVX / Kyocera tantalum
    (TAJ, TPS, TPSW, TCJ polymer) and niobium oxide (NOJ) models are this shape; with their leakage diode inside they
    were filed as diodes."""
    if not el:
        return False
    return el.get("c", 0) >= 3 and el.get("d", 0) <= 1 and not any(el.get(k, 0) for k in "qmjzxbegfhswuao")


def zener_evidence(name, pins, inner_kinds, hint):
    """Why a two-pin subcircuit of plain diodes is a zener or TVS ('' when it is not one)."""
    if len(pins) != 2 or (inner_kinds and not inner_kinds <= {"diode", "zener"}):
        return ""
    if ZENER_TVS_NAME.match(name):
        return "zener / TVS family"
    if hint and ZENER_HINT.search(hint):
        return "zener / TVS in the comment above"
    return ""


SUB_BY_PINNAMES = [
    ("nmos", {"d", "g", "s"}), ("npn", {"c", "b", "e"}),
]


def classify_model(mtype, name, params):
    t = mtype.upper()
    if t == "VDMOS":
        return "pmos" if re.search(r"\bpchan\b", params, re.I) else "nmos"
    if t == "D":
        m = re.search(r"\btype\s*=\s*\"?(\w+)", params, re.I)
        typ = m.group(1).lower() if m else ""
        if typ in ("zener",):
            return "zener"
        if typ in ("schottky",):
            return "schottky"
        if typ in ("led",):
            return "led"
        n = name.upper()
        if re.match(r"(LED|L-|LTST|LTL|SML|HLMP|KP-|KA-|WP\d|NSPW|NSSM|QTLP|LXHL|LUXEON|CREE|XPE|XRE|LW|LR|LY|LG|LS|LB)", n) or "LED" in n:
            return "led"
        if re.match(r"(BZX|BZT|BZV|BZD|1N47\d\d|1N52\d\d|1N53\d\d|1N59\d\d|1N46\d\d|1N7\d\d$|1N9\d\d|MMSZ|MMBZ|ZMM|ZPD|DZ\d|BZY|BZW|PLVA|UDZ|EDZ|TZM|ZM\d|SMAJ|SMBJ|SMCJ|P6KE|1\.5KE|P4SMA|SA\d|SMF\d|ESD\d|TVS(?!OP)|PESD|SMDJ|TPSM)", n):
            return "zener"
        if re.match(r"(BAT|BAS[1-9]?[0-9]?[- ]?[0-9]*S|SS\d|1N58\d\d|1N57\d\d|1N6263|SB\d|SR\d|MBR|MBRS|SK\d|STPS|PMEG|RB\d|BAT\d|CUS\d|SBR|B\d\d0|SBRT|NSR|DSS|RSX|10BQ|30BQ|40BQ|VS-\d|SL\d\d|PDS|DFLS|CDBA|CMS\d|CRS\d|SDM|BYS|SD\d)", n):
            return "schottky"
        bv = re.search(r"\bbv\s*=\s*([\d.]+)", params, re.I)
        ibv = re.search(r"\bibv\s*=\s*([\d.eE+-]+)", params, re.I)
        if bv and ibv:
            try:
                if float(bv.group(1)) < 200 and float(ibv.group(1).rstrip("munpfkMgG")) > 0:
                    if re.search(r"\b(nbv|ibvl|nbvl|izt|tbv1)\s*=", params, re.I) or float(bv.group(1)) < 60:
                        return "zener"
            except ValueError:
                pass
        return "diode"
    if t in MODEL_KIND:
        return MODEL_KIND[t]
    return None  # R, C, L, SW, CORE, ... not catalogued as devices


# Pin counts a subcircuit of a kind can have. A kind is a placement promise (the library draws an op-amp symbol and
# wires five pins), so a 4-pin "op-amp" building block or a 14-pin quad is listed as `other` and placed with its own
# pins. `bspice models check` (kind_suspect) uses the same table.
KIND_PINS = {"diode": (2, 4), "zener": (2, 4), "schottky": (2, 4), "led": (2, 4), "npn": (3, 6), "pnp": (3, 6),
             "nmos": (3, 7), "pmos": (3, 7), "jfet": (3, 4), "opamp": (5, 12), "comparator": (4, 10),
             "regulator": (2, 40), "reference": (2, 10), "timer": (6, 16)}


def classify_subckt(name, pins, inner_kinds, header, el=None, hint=""):
    """The kind of a subcircuit. `el`: its element counts (first letter, lower case -> count), `hint`: the comment block
    directly above its .subckt line (both optional: the name / pin / content rules work without them)."""
    if len(pins) == 2 and capacitor_body(el) and (not inner_kinds or inner_kinds <= {"diode"}):
        return "other"  # a capacitor model with a leakage diode inside (AVX tantalum, niobium oxide, TCJ polymer)
    k = refine_kind(classify_subckt_raw(name, pins, inner_kinds, header, hint), name, pins, inner_kinds)
    lo, hi = KIND_PINS.get(k, (0, 10 ** 6))
    return k if lo <= len(pins) <= hi else "other"


def pin_tokens(pins):
    """Lower-case pin names without decoration (`/vdd`, `VDD_1` -> `vdd`)."""
    out = []
    for p in pins:
        t = p.strip().strip("/").lower()
        out.append(re.sub(r"[_\d]+$", "", t) or t)
    return out


# Pin names that no single transistor has. A name pattern or a transistor inside a subcircuit (a detector IC with a
# MOSFET inside, a gate driver with an output stage) is not enough to call a part a transistor.
IC_PIN_NAMES = {"vdd", "vcc", "vout", "out", "output", "vin", "in", "input", "vss", "vee", "gnd", "vgnd", "en", "enable", "er", "ct",
                "reset", "resetn", "rst", "clk", "vsw", "vswh", "gateh", "gatel", "hin", "lin", "ho", "lo", "dout", "din"}
# Pins of a switching converter or controller
SWITCHER_PIN_NAMES = {"sw", "lx", "swi", "swo", "boot", "bst", "bootstrap", "pgnd", "isen", "isns", "vsw", "phase", "hdrv", "ldrv"}
# Pins of a voltage supervisor / reset generator
SUPERVISOR_PIN_NAMES = {"reset", "resetn", "rst", "rstn", "mr", "mrn", "wdi", "wdo", "wdt", "pfi", "pfo", "ncrst", "resetb"}
# Pins of a clocked / switched-capacitor filter or a flip-flop
CLOCK_PIN_NAMES = {"clk", "clkn", "clk1", "clk2", "clk1n", "clk2n", "preb", "clrb"}


def fully_differential(toks):
    """Two outputs of opposite polarity (`vout+` / `vout-`, `outp` / `outn`, `vop` / `von`): a fully differential amplifier."""
    s = set(toks)
    for a, b in (("vout+", "vout-"), ("out+", "out-"), ("outp", "outn"), ("voutp", "voutn"), ("vop", "von"), ("vo+", "vo-"), ("out1+", "out1-")):
        if a in s and b in s:
            return True
    return False


def refine_kind(kind, name, pins, inner_kinds):
    """The pins of a subcircuit can contradict the kind its name or contents suggest."""
    toks = pin_tokens(pins)
    ts = set(toks) | {t.replace("_", "") for t in toks}  # reset_n == resetn
    if kind in ("nmos", "pmos"):
        # a detector / driver / half-bridge IC (Rohm BD45xx1 voltage detectors: VOUT VDD ER GND, Infineon power stages:
        # VIN VSWH GND GATEH GATEL) holds MOSFETs, it is not one
        if ts & IC_PIN_NAMES:
            return "other"
        # IGBT: collector, gate, emitter
        if ts >= {"c", "g", "e"}:
            return "other"
    if kind == "opamp" and CURRENT_SENSE_NAME.match(name):
        return "other"
    if kind in ("opamp", "comparator"):
        if ts & SWITCHER_PIN_NAMES:
            return "regulator"
        if ts & SUPERVISOR_PIN_NAMES:
            return "other"
        if ts & CLOCK_PIN_NAMES:
            return "other"
        if kind == "opamp" and fully_differential(toks):
            return "other"
    return kind


OPAMP_PIN_ROLES = [r"^(in\+|\+in|inp|in_p|vinp|vin\+|non_?inv\w*|ninv|noninv|plus|vp|ip|\+)$",
                   r"^(in-|-in|inn|in_n|inm|vinn|vinm|vin-|inv\w*|minus|vn|im|-)$",
                   r"^(out|vout|output|vo|o)$",
                   r"^(v\+|vcc|vdd|vs\+|\+vs|vpos|vs|vsp|v_pos|pos|supp\+|vplus|\+v|avdd)$",
                   r"^(v-|vee|vss|vs-|-vs|vneg|vsn|v_neg|neg|gnd|supp-|vminus|-v|avss)$"]


def opamp_pins(pins):
    """Five pins named like an op-amp's (in+, in-, out, v+, v-; the UI's pinroles.ts uses the same names)."""
    if len(pins) != 5:
        return False
    left = [p.strip() for p in pins]
    for rx in OPAMP_PIN_ROLES:
        hits = [p for p in left if re.match(rx, p, re.I)]
        if len(hits) != 1:
            return False
        left.remove(hits[0])
    return True


def classify_subckt_raw(name, pins, inner_kinds, header, hint=""):
    n = name.upper()
    # Würth passive order codes start with 74 / 54 too (`744101_50u` WE-SI inductor, `742792312` ferrite,
    # `5430_74434854301040_0u04` WE-CSIM): 74 + four or more digits, or digits_digits, is no logic family
    passive_code = bool(re.match(r"^(74\d{4,}|54\d{4,}|\d{3,}_\d)", n))
    for kind, rx in SUB_PATTERNS:
        if kind == "logic" and passive_code:
            continue
        if rx.search(n):
            if kind == "opamp" and len(pins) < 3:
                continue
            # LT1xxx / LTC1xxx / MAX4xxx name both regulators and op-amps: op-amp pin names decide (LT1028 is an op-amp)
            if kind == "regulator" and opamp_pins(pins):
                return "opamp"
            return kind
    if opamp_pins(pins):
        return "opamp"
    # a MOSFET in a file whose header talks about regulators is still a MOSFET (FQD5N20L in an onsemi regulator zip)
    if len(pins) in (3, 4, 5) and MOSFET_NAME.search(n) and (not inner_kinds or inner_kinds & {"nmos", "pmos"}):
        return "pmos" if PCH_NAME.search(n) or "pmos" in inner_kinds and "nmos" not in inner_kinds else "nmos"
    # Infineon OptiMOS / CoolMOS / CoolSiC and other vendor MOSFETs whose level model is called with an X card
    if mosfet_pins(pins) and (not inner_kinds or inner_kinds & {"nmos", "pmos"} or inner_kinds <= {"diode", "zener", "schottky"}):
        if inner_kinds & {"nmos", "pmos"} and len(inner_kinds & {"nmos", "pmos"}) == 1:
            return next(iter(inner_kinds & {"nmos", "pmos"}))
        return mos_polarity_by_name(name)
    if zener_evidence(name, pins, inner_kinds, hint):
        return "zener"
    h = header.lower()
    for word, kind in (("comparator", "comparator"), ("operational amplifier", "opamp"), ("op amp", "opamp"),
                       ("opamp", "opamp"), ("voltage reference", "reference"), ("shunt regulator", "reference"),
                       ("regulator", "regulator"), ("timer", "timer"), ("mosfet", None), ("igbt", "other")):
        if word in h:
            if kind:
                return kind
            break
    if inner_kinds:
        prio = ["nmos", "pmos", "npn", "pnp", "jfet", "zener", "schottky", "led", "diode"]
        for k in prio:
            if k in inner_kinds and (len(pins) <= 4 or k in ("nmos", "pmos")):
                if len(pins) <= 5:
                    return k
    if len(pins) in (3, 4, 5) and MOSFET_NAME.search(n):
        return "pmos" if PCH_NAME.search(n) else "nmos"
    if len(pins) == 2 and TVS_NAME.search(n):
        return "zener"
    lp = [p.lower() for p in pins]
    if len(pins) in (3, 4) and set(lp[:3]) >= {"d", "g", "s"}:
        return "nmos" if not re.search(r"(^|\W)P(CH|-CH|MOS)|PFET|^IRF9|^SI\d\d\d\dDS?P|^AO\d\d0[1-9]|^FDN3[0-9][0-9]P|^BSS84|^DMP|^NTR4101", n) else "pmos"
    if len(pins) == 5 and ("out" in lp or "vout" in lp) and any(x in lp for x in ("in+", "inp", "+in", "non", "ninv", "vp", "1", "3")):
        return "opamp"
    return "other"


# ---------------------------------------------------------------- scanning
def scan_file(src_name, root, path, out, stats):
    rel = os.path.relpath(path, root).replace("\\", "/")
    try:
        size = os.path.getsize(path)
        ext = os.path.splitext(path)[1].lower()
        if size > MAX_BYTES or size == 0 or (ext not in SPICE_EXT and size > SNIFF_MAX):
            stats["skipped_size"] += 1
            return
        with open(path, "rb") as fh:
            raw = fh.read()
    except OSError:
        stats["unreadable"] += 1
        return
    text, enc = decode(raw)
    if text is None:
        stats["binary"] += 1
        return
    if ".model" not in text.lower() and ".subckt" not in text.lower() and ".subcircuit" not in text.lower():
        return
    stats["files"] += 1
    stats["enc_" + enc] += 1
    dialect = detect_dialect(text, path)
    # file-level flag only for whole-file encryption (LTspice "Encrypted File": nothing in it is readable); every other
    # marker ($CDNENCSTART, .protect, hex payloads) flags just the definition that contains it, or uses one that does
    # (propagated below), so plain models next to encrypted ones in a shared library stay usable. The old header test
    # flagged every definition of a TI library whose first subcircuit started with $CDNENCSTART.
    file_encrypted = bool(re.search(r"LTspice Encrypted", NL.join(text[:4000].split(NL)[:12]), re.I))
    top_protect = False
    file_entries = []
    vendor_file = norm_vendor(find_vendor(text[:4000], rel))
    path_vendor = find_vendor("", rel)
    cblock = []  # comment lines above the next definition (block_vendor)
    last_comment = ""
    header_lines = []
    stack = []  # open subckts: dict
    lines = list(logical_lines(text))
    for li, (ln, s) in enumerate(lines):
        st = s.strip()
        if not st:
            continue
        if top_protect and not stack:
            # HSPICE .protect ... .unprotect around whole definitions: the parser cannot see inside either
            if re.match(r"\.unprotect\b", st, re.I):
                top_protect = False
            elif not CARD_RE.match(st):
                continue
        if st.startswith("*") or st.startswith("$") or st.startswith(";") or st.startswith("//"):
            c = st.lstrip("*$;/ ").strip()
            if not stack and c:
                cblock.append(c)
                del cblock[:-12]
            if c and not set(c) <= set("-=*#_~ "):
                last_comment = c
                if len(header_lines) < 25 and not stack:
                    header_lines.append(c)
            if stack and ENC_RE.search(st):
                stack[-1]["encrypted"] = True
            continue
        if not stack and PROTECT_RE.match(st):
            top_protect = True
            continue
        m = CARD_RE.match(strip_inline_comment(st))
        if m:
            card, name, rest = m.group(1).lower(), m.group(2), m.group(3)
            if card == "model":
                # the type is a whole word: XSPICE digital types (d_flop, d_and, ...) are not diodes
                mm = re.match(r"\s*\(?\s*([A-Za-z_]\w*)\s*(.*)$", rest)
                if mm:
                    mtype, params = mm.group(1), mm.group(2)
                    # LTspice "ako:" form, PSpice "AKO:" form
                    if mtype.lower() == "ako":
                        mtype = "AKO"
                    kind = classify_model(mtype, name, params)
                    if stack:
                        stack[-1]["inner"].add(kind) if kind else None
                        if kind:
                            stack[-1]["mkinds"][name.lower()] = kind
                        continue
                    if kind is None:
                        stats["models_ignored"] += 1
                        continue
                    mfg = re.search(r"\bmfg\s*=\s*(?:\"([^\"]+)\"|([^\s)]+))", params, re.I)
                    mfg_name = (mfg.group(1) or mfg.group(2)).strip() if mfg else None
                    vendor = norm_vendor(mfg_name) or block_vendor(cblock, vendor_file, path_vendor) or vendor_file
                    e = entry(src_name, rel, ln, name, kind, vendor, dialect, file_encrypted or top_protect, [], last_comment,
                              "model:" + mtype.upper())
                    e["_h"] = text_hash([s])
                    out.append(e)
            else:
                stack.append({"name": name, "pins": header_pins(rest), "line": ln, "inner": set(), "comment": last_comment,
                              "bvendor": block_vendor(cblock, vendor_file, path_vendor),
                              "encrypted": top_protect, "li": li, "xrefs": set(), "mkinds": {}, "first_m": None, "real_m": [],
                              "ndev": 0, "nblk": 0, "el": Counter(), "hint": " ".join(cblock[-6:]), "xs": []})
            last_comment = ""
            cblock = []
            continue
        if stack and PROTECT_RE.match(st):
            stack[-1]["encrypted"] = True
        if ENDS_RE.match(st):
            if stack:
                sc = stack.pop()
                if not stack:
                    header = file_header(header_lines, sc)
                    kind = main_polarity(sc, classify_subckt(sc["name"], sc["pins"], sc["inner"], header, sc.get("el"), sc.get("hint", "")))
                    e = entry(src_name, rel, sc["line"], sc["name"], kind, sc.get("bvendor") or vendor_file, dialect,
                              file_encrypted or sc["encrypted"], sc["pins"], sc["comment"], "subckt")
                    e["_h"] = text_hash([x[1] for x in lines[sc["li"]:li + 1]])
                    e["_x"] = sc["xrefs"]
                    e["_rc"] = {sc["mkinds"][t] for t in sc["real_m"] if t in sc["mkinds"] and sc["mkinds"][t] in ("nmos", "pmos")}
                    e["_xs"] = sc["xs"]
                    if sc.get("template"):
                        e["_tmpl"] = sc["template"]
                    out.append(e)
                    file_entries.append(e)
                elif sc["encrypted"]:
                    stack[-1]["encrypted"] = True
            continue
        if stack and st[:1] in "uU":
            prim = re.match(r"^\S+\s+([A-Za-z]+)", strip_inline_comment(st))
            p = prim.group(1).lower() if prim else ""
            if p.startswith(("pla", "pld")):
                stack[0]["template"] = "PLD template: needs the JEDEC fuse file of a programmed device"
            elif p in ("ram", "rom"):
                stack[0]["template"] = f"{p.upper()} template: needs the memory contents of a programmed device"
        if stack and st[:1].isalpha():
            stack[-1]["el"][st[:1].lower()] += 1
        if stack and st[:1] in "qQmMjJdD":
            stack[-1]["ndev"] += 1
        elif stack and st[:1] in "xXeEgGfFhHbBuUaA":
            stack[-1]["nblk"] += 1
        if stack and st[:1] in "mM":
            if stack[-1]["first_m"] is None:
                stack[-1]["first_m"] = mos_model_token(st)
            if not mcard_body_trick(st):
                t = mos_model_token(st)
                if t:
                    stack[-1]["real_m"].append(t)
        if stack and st[:1] in "xX":
            r = x_target(st)
            if r:
                stack[0]["xrefs"].add(r)
                stack[-1]["xs"].append(r)
        if stack and not stack[-1]["encrypted"] and len(st) > 60 and re.fullmatch(r"[0-9A-Fa-f ]+", st):
            stack[-1]["encrypted"] = True  # hex payload = encrypted body
    for sc in stack:  # unterminated subckts (common in encrypted files)
        header = file_header(header_lines, sc)
        kind = main_polarity(sc, classify_subckt(sc["name"], sc["pins"], sc["inner"], header, sc.get("el"), sc.get("hint", "")))
        e = entry(src_name, rel, sc["line"], sc["name"], kind, sc.get("bvendor") or vendor_file, dialect, file_encrypted or sc["encrypted"],
                  sc["pins"], sc["comment"], "subckt")
        e["_h"] = text_hash([x[1] for x in lines[sc["li"]:]][:20000])
        e["_x"] = sc["xrefs"]
        e["_rc"] = {sc["mkinds"][t] for t in sc["real_m"] if t in sc["mkinds"] and sc["mkinds"][t] in ("nmos", "pmos")}
        e["_xs"] = sc["xs"]
        if sc.get("template"):
            e["_tmpl"] = sc["template"]
        out.append(e)
        file_entries.append(e)
    # a subcircuit that instantiates an encrypted subcircuit of the same file is just as unusable outside PSpice
    enc = {e["mpn"].lower() for e in file_entries if e["encrypted"]}
    changed = bool(enc)
    while changed:
        changed = False
        for e in file_entries:
            if not e["encrypted"] and any(x in enc for x in e["_x"]):
                e["encrypted"] = True
                enc.add(e["mpn"].lower())
                changed = True
    # K1: a MOSFET wrapper often holds no real transistor; the channel is in a sibling subckt its `X` cards reach
    # (Micro-Cap 12 Vishay Si…DP / SiA…EDJ: `X1 d g s <part>_mos`, M1 is the channel, M2 a drain=source body trick).
    # The name rule cannot see it: the wrapper is closed at its `.ENDS`, before the sibling is parsed. This file-level
    # pass takes the channels the wrapper's `X` cards reach: one channel -> that channel; both, i.e. a complementary
    # N+P dual (Si7501DN -> Si7501P + Si7501N) -> `other`, the catalog's kind for a multi-transistor package (K1b);
    # none, or an `X` card leaving the file -> keep the kind its name gives it.
    siblings = {e["mpn"].lower(): (e.get("_rc") or set(), e.get("_xs") or []) for e in file_entries}
    for e in file_entries:
        if e["kind"] in ("nmos", "pmos") and not e.get("_rc") and e.get("_xs"):
            chans = wrapper_channels(e["_xs"], siblings)
            if len(chans) == 1:
                e["kind"] = next(iter(chans))
            elif chans == {"nmos", "pmos"}:
                e["kind"] = "other"
    # fragments: building blocks of a macromodel that only work inside their parent (see is_fragment)
    parents = defaultdict(set)
    for e in file_entries:
        for x in e["_x"]:
            if x != e["mpn"].lower():
                parents[x].add(e["mpn"].lower())
    for e in file_entries:
        par = parents.get(e["mpn"].lower(), set())
        if e.get("_tmpl"):
            # PSpice PLD / RAM / ROM U-device templates: nothing to simulate until a device is programmed
            e["_frag"] = sorted(par)[:3] or ["(template)"]
            e["_why"] = e.pop("_tmpl")
        elif is_fragment(e, par):
            e["_frag"] = sorted(par)[:3] or ["(building block)"]
            e["_why"] = f"building block used inside {', '.join(sorted(par)[:3])}" if par else "building block of a vendor macromodel (name pattern)"
        e.pop("_tmpl", None)
    for e in file_entries:
        del e["_x"]
        e.pop("_rc", None)
        e.pop("_xs", None)


# ---------------------------------------------------------------- fragments
# A fragment is a building-block subcircuit of a vendor macromodel (TI `AOL_1_TMCS1133x4A`, `TPS74701_S1`,
# `LOGIC_INPUT_HC_1i_NAND_PP_ST_SN74HCS04`, Infineon `S4_34_m_var`, Wolfspeed `CAK_E6D40065G`): it only works inside
# its parent, so it is not a part a user places. Fragments are left out of the user-facing shards (listed in
# fragments.json instead); the dependency resolver still finds them by name in their files.
DEVICE_KINDS = {"diode", "zener", "schottky", "led", "npn", "pnp", "nmos", "pmos", "jfet", "opamp", "comparator", "regulator", "reference", "timer"}
# a parent that is a test bench or demo does not make its child a fragment
BENCH_RE = re.compile(r"test|bench|demo|example|^tb_|_tb$|^sim|^top|^main|circuit", re.I)
# a plain part number (OP15B, LM358A, 2N3904, TL072C-2): a device that another subcircuit of the file wraps (a package
# pin-out variant) is still a part in its own right
PART_RE = re.compile(r"[A-Za-z]{0,6}\d{1,}[A-Za-z0-9]*(-[A-Za-z0-9]+)?|[A-Za-z]{1,6}\d+[A-Za-z0-9]*")
# TI shared building blocks that come without their parent in the same file
BLOCK_RE = re.compile(r"_BASIC_GEN|BASIC_GEN_|_BASIC\d|BASIC1V", re.I)
# OrCAD Capture hierarchical blocks exported as subcircuits (`<block>_S12`, `_U4_S16`, `_F3`, `_H1`, `_HT1`: TI, onsemi,
# Maxim, Torex macromodels); in encrypted libraries their parent's X cards are hidden, so the name is the only sign.
# One or two digits only: `FDB9406_F085` / `FDP053N08B_F102` are onsemi part numbers (automotive suffix).
ORCAD_RE = re.compile(r"_(U\d+_)*[SFH]\d{1,2}$|_HT\d{1,2}$", re.I)


def is_fragment(e, parents):
    if e["type"] != "subckt":
        return False
    if parents:
        if all(BENCH_RE.search(p) for p in parents):
            return False
        if e["kind"] in DEVICE_KINDS and PART_RE.fullmatch(e["mpn"]):
            return False
        return True
    # (discrete parts keep their name: Infineon `IPB80N06S2_H5` is the part IPB80N06S2-H5, not a block)
    return (e["kind"] in ("other", "logic") and bool(BLOCK_RE.search(e["mpn"]))) or (e["kind"] not in DISCRETE and bool(ORCAD_RE.search(e["mpn"])))


DISCRETE = {"diode", "zener", "schottky", "led", "npn", "pnp", "nmos", "pmos", "jfet"}


def mos_model_token(card):
    """Model name of an `M` card: the last word before `k=v` parameters that is not a number."""
    toks = strip_inline_comment(card).split()
    head = []
    for t in toks[1:]:
        if "=" in t:
            break
        head.append(t)
    for t in reversed(head):
        if not re.fullmatch(r"[-+]?[\d.]+([eE][-+]?\d+)?[a-zA-Z]*", t):
            return t.lower()
    return None


def main_polarity(sc, kind):
    """A MOSFET subcircuit's channel is the one of its first transistor's model: Vishay macros define an NMOS and a
    PMOS model (the second is a body trick), so `Si2367DS` (P-channel) was listed as nmos and drawn as an N-MOSFET."""
    if kind in ("nmos", "pmos") and sc.get("first_m"):
        k = sc["mkinds"].get(sc["first_m"])
        if k in ("nmos", "pmos"):
            return k
    return kind


def file_header(header_lines, sc):
    """The words the kind may be taken from: the file header and the subcircuit's own comment. A small discrete wrapper
    (at most 5 pins, only transistors / diodes inside, at most 8 of them, no IC pin names such as IN / OUT / ADJ / FB)
    ignores the file header: Micro-Cap
    `On_Semi.lib` and an NXP diode file say "regulator" at the top, and every transistor and diode in them was filed as
    a regulator (audit 2026-10-31, agent D). Transistor-level regulators have more devices or blocks and keep it."""
    toks = set(pin_tokens(sc["pins"]))
    small = (len(sc["pins"]) <= 5 and sc["inner"] and sc["inner"] <= DISCRETE and sc.get("ndev", 0) <= 8
             and not toks & (IC_PIN_NAMES | {"adj", "fb", "ref", "sense", "vref", "vfb"}))
    if small:
        # the first subcircuit's comment is often the file header itself
        return "" if sc["comment"] and any(sc["comment"].strip() in h for h in header_lines) else sc["comment"]
    return " ".join(header_lines) + " " + sc["comment"]


def header_pins(rest):
    """Pins of a `.subckt name ...` header (the text after the name): stops at `PARAMS:`, `OPTIONAL:`, `TEXT:`, a
    `k=v` / `k = v` parameter (LTspice bare parameters, spaced `=`), or a SIMetrix `{k=v}` group, like bs-models'
    parse_subckt_header. `tt =200n` used to list `tt` as a pin."""
    toks = rest.split()
    pins = []
    for i, tok in enumerate(toks):
        tl = tok.lower()
        if "=" in tok or tok.startswith("{") or tl.startswith("params:") or tl in ("params", "optional:", "text:"):
            break
        if tok.startswith("*"):  # a comment written on the header line: `.SUBCKT LM317 1 2 3 **Changes may be required**`
            break
        if i + 1 < len(toks) and toks[i + 1].startswith("="):
            break
        pins.append(tok)
    return pins


def x_target(card):
    """Subcircuit name of an `X` instance card: the last token before `PARAMS:` / `k=v` parameters."""
    toks = strip_inline_comment(card).split()
    out = None
    for tok in toks[1:]:
        tl = tok.lower()
        if "=" in tok or tl.startswith("params:") or tok.startswith("{"):
            break
        out = tok
    return out.lower() if out else None


def mcard_body_trick(card):
    """True for an `M` card whose drain and source nodes are the same node: the Micro-Cap Vishay second transistor (M2)
    is a body / capacitance trick, not the channel. The channel is the first transistor that is not one of these."""
    nodes = []
    for t in strip_inline_comment(card).split()[1:]:
        if "=" in t:
            break
        nodes.append(t)
    return len(nodes) >= 3 and nodes[0].lower() == nodes[2].lower()


def wrapper_channels(xs, siblings, depth=3):
    """The set of transistor channels a subcircuit that holds no real transistor of its own reaches through its `X`
    cards. W66's predicate: inspect **all** `X` cards (not only the first), follow a reached subckt that holds no real
    transistor through its own `X` cards, and take the transistor channel each reached subckt's real `M` cards give
    (body-trick cards are skipped, both `.MODEL` types exist in a Vishay macro, so the model cards decide nothing).
    One channel is a wrapper's channel; `{"nmos", "pmos"}` is a complementary N+P dual (both channels in one model,
    Si7501DN -> Si7501P + Si7501N: filed `other` in K1b); an empty set is undecidable here (no `X` card reaches a
    subckt in this file) and leaves the kind alone.
    `siblings`: name -> (set of real-M channels, the subckt's own `X` targets)."""
    seen, todo, chans = set(), [(x, depth) for x in xs], set()
    while todo:
        target, d = todo.pop(0)
        if not target or target in seen or target not in siblings:
            continue
        seen.add(target)
        c, sub_xs = siblings[target]
        if c:
            chans |= c
        elif d > 0:
            todo.extend((x, d - 1) for x in sub_xs)
    return chans


def wrapper_channel(xs, siblings, depth=3):
    """The single channel of a wrapper (see wrapper_channels), or None when its `X` cards reach both channels or none."""
    chans = wrapper_channels(xs, siblings, depth)
    return next(iter(chans)) if len(chans) == 1 else None


def entry(src, rel, line, name, kind, vendor, dialect, encrypted, pins, comment, typ):
    eid = hashlib.sha1(f"{src}/{rel}#{name}@{line}".encode("utf-8", "replace")).hexdigest()[:16]
    desc = re.sub(r"\s+", " ", comment or "").strip()
    if len(desc) > 140:
        desc = desc[:137] + "..."
    return {"id": eid, "mpn": name, "kind": kind, "manufacturer": vendor, "dialect": dialect, "encrypted": encrypted,
            "pins": pins, "file": rel, "line": line, "description": desc, "source": src, "type": typ}


SKIP_DIRS = {"node_modules", "__pycache__", "memory_test", "examples", "testcases", "tests", "test"}


def walk(root):
    for dp, dns, fns in os.walk(root):
        dns[:] = [d for d in dns if not d.startswith(".") and d not in SKIP_DIRS]
        for fn in fns:
            ext = os.path.splitext(fn)[1].lower()
            if ext in SKIP_EXT:
                continue
            # known SPICE extensions, extension-less files, standard.* and (new) any other text-like extension
            yield os.path.join(dp, fn)


COMMUNITY_FOLDERS = {"community-reg", "ltspice-yahoo-group", "bordodynov", "kraus-spice-model-cd", "funet-spice",
                     "cordell-audio", "duncanamps-tubes", "koren-tubes"}


def priority(e):
    """Lower wins when two sources hold the identical definition: vendor originals first, then LTspice/KiCad/Micro-Cap,
    then curated community mirrors, then GitHub/GitLab/Codeberg copies."""
    top = e["file"].split("/")[0].lower() if e["source"] == "raw" else ""
    if e["source"] == "ltspice":
        return 0
    if e["source"] == "kicad" or top.startswith("microcap"):
        return 1
    if top.startswith(("gh-", "gl-", "cb-")):
        return 3
    if top in COMMUNITY_FOLDERS:
        return 2
    return 0  # every other folder under library/raw is a vendor download (ti-*, adi-*, murata, wurth-*, vishay, ...)


def dedupe(entries, stats):
    """Drops definitions whose normalised text and name are identical to a better-ranked one (kept entry gets copies=n)."""
    groups = defaultdict(list)
    for i, e in enumerate(entries):
        groups[(e["mpn"].upper(), e.pop("_h", ""), e["type"])].append(i)
    drop = set()
    for key, idxs in groups.items():
        if len(idxs) < 2 or not key[1]:
            continue
        idxs.sort(key=lambda i: (priority(entries[i]), len(entries[i]["file"]), entries[i]["file"], entries[i]["line"]))
        keep = entries[idxs[0]]
        keep["copies"] = len(idxs)
        # an identical definition that stands alone in another file is a part: the group is no fragment
        if "_frag" in keep and any("_frag" not in entries[i] for i in idxs):
            del keep["_frag"]
            keep.pop("_why", None)
        drop.update(idxs[1:])
    stats["deduped"] = len(drop)
    return [e for i, e in enumerate(entries) if i not in drop]


KIND_OVERRIDES = os.path.join(HERE, "kind-overrides.json")


def norm_mpn(name):
    """Part key of kind-overrides.json's `by_part` map: uppercase, non-alphanumerics removed (the audit's normalisation,
    so LT1797, lt1797 and LT-1797 are one key)."""
    return re.sub(r"[^A-Z0-9]", "", (name or "").upper())


def by_part_override(e, by_part):
    """The `by_part` record for an entry, or None. A record's optional `file` / `source` narrow a part number that more
    than one file uses; the kind comparison itself is apply_kind_overrides' `was` guard."""
    if not by_part:
        return None
    o = by_part.get(norm_mpn(e.get("mpn")))
    if not o:
        return None
    for key in ("file", "source"):
        want = (o.get(key) or "").replace("\\", "/").lower()
        if want and want != (e.get(key) or "").replace("\\", "/").lower():
            return None
    return o


def apply_kind_overrides(entries, path):
    """kind-overrides.json: `overrides` is keyed by the entry id (a decision for one model copy, e.g. a bench verdict);
    `by_part` is keyed by the normalised part number and applies when the id is not listed (part-level knowledge that
    must survive a library line shift). Both move an entry only when its current kind is the record's `was`.
    Returns how many entries moved."""
    if not os.path.isfile(path):
        return 0
    with open(path, encoding="utf-8") as fh:
        ovj = json.load(fh)
    ov = ovj.get("overrides", {})
    by_part = ovj.get("by_part") or {}
    n = 0
    for e in entries:
        o = ov.get(e["id"])
        if o is None and by_part:
            o = by_part_override(e, by_part)
        if o and o.get("kind") and o["kind"] != e["kind"] and e["kind"] == o.get("was", e["kind"]):
            e["kind"] = o["kind"]
            n += 1
    if n:
        kinds = {o["kind"] for o in ov.values()} | {o["kind"] for o in by_part.values()}
        print(f"kind overrides: {n} entries filed under {sorted(kinds)} (kind-overrides.json)")
    return n


def _scan_job(job):
    """Worker: one file -> (entries, stats). Top level so multiprocessing can pickle it."""
    name, root, path = job
    out, st = [], Counter()
    try:
        scan_file(name, root, path, out, st)
    except Exception as e:  # keep going; report
        st["errors"] += 1
        print(f"  error in {path}: {e}", file=sys.stderr)
    return out, st


def portable_root(name, root):
    """`library/raw`, `sources/models/...` relative to a model base, `${LOCALAPPDATA}/LTspice/lib` for the install."""
    r = os.path.abspath(root).replace("\\", "/")
    la = os.environ.get("LOCALAPPDATA", "").replace("\\", "/")
    if la and r.lower().startswith(la.lower() + "/"):
        return "${LOCALAPPDATA}" + r[len(la):]
    for base in (REPO, MAIN):
        b = os.path.abspath(base).replace("\\", "/")
        if r.lower().startswith(b.lower() + "/"):
            return r[len(b) + 1:]
    return r


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(REPO, "ui", "public", "catalog"))
    ap.add_argument("--jobs", type=int, default=max(1, min(16, (os.cpu_count() or 2) - 2)), help="worker processes for scanning")
    ap.add_argument("--source", action="append", default=[], help="NAME=PATH (replaces the defaults)")
    a = ap.parse_args()
    sources = [tuple(s.split("=", 1)) for s in a.source] if a.source else DEFAULT_SOURCES
    t0 = time.time()
    entries = []
    stats = Counter()
    used_sources = {}
    for name, root in sources:
        if not root or not os.path.isdir(root):
            print(f"source {name}: {root} not found, skipped")
            continue
        used_sources[name] = root
        n0 = len(entries)
        jobs = ((name, root, path) for path in walk(root))
        if a.jobs > 1:
            with multiprocessing.Pool(a.jobs) as pool:
                for k, (out, st) in enumerate(pool.imap(_scan_job, jobs, chunksize=32)):
                    entries.extend(out)
                    stats.update(st)
                    if k and k % 20000 == 0:
                        print(f"  {name}: {k} files, {len(entries) - n0} definitions", flush=True)
        else:
            for job in jobs:
                out, st = _scan_job(job)
                entries.extend(out)
                stats.update(st)
        print(f"source {name}: {len(entries) - n0} definitions")
    entries = dedupe(entries, stats)
    print(f"deduplicated {stats['deduped']} identical definitions")
    # unique ids
    seen = Counter()
    for e in entries:
        seen[e["id"]] += 1
        if seen[e["id"]] > 1:
            e["id"] += f"-{seen[e['id']]}"
    apply_kind_overrides(entries, KIND_OVERRIDES)
    # fragments leave the user-facing catalog (fragments.json lists them; the resolver finds them by name)
    fragments = [e for e in entries if "_frag" in e]
    entries = [e for e in entries if "_frag" not in e]
    stats["fragments"] = len(fragments)
    print(f"fragments (building blocks used only inside a parent): {len(fragments)} left out of the shards")
    os.makedirs(a.out, exist_ok=True)
    for fn in os.listdir(a.out):
        if fn.startswith("models") and fn.endswith(".json"):
            os.remove(os.path.join(a.out, fn))
    by_kind = defaultdict(list)
    for e in entries:
        by_kind[e["kind"]].append(e)
    files = {}
    for kind, items in sorted(by_kind.items()):
        items.sort(key=lambda e: (e["mpn"].lower(), e["source"], e["file"]))
        chunks, cur, size = [], [], 2
        for e in items:
            s = len(json.dumps(e, ensure_ascii=False, separators=(",", ":")).encode("utf-8")) + 1
            if cur and size + s > MAX_FILE_JSON:
                chunks.append(cur)
                cur, size = [], 2
            cur.append(e)
            size += s
        if cur:
            chunks.append(cur)
        names = []
        for i, ch in enumerate(chunks):
            fn = f"models-{kind}.json" if len(chunks) == 1 else f"models-{kind}-{i + 1}.json"
            with open(os.path.join(a.out, fn), "w", encoding="utf-8", newline="\n") as fh:
                json.dump(ch, fh, ensure_ascii=False, separators=(",", ":"))
            names.append(fn)
        files[kind] = names
    cats = {
        "generated": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "total": len(entries),
        "kinds": dict(Counter(e["kind"] for e in entries).most_common()),
        "dialects": dict(Counter(e["dialect"] for e in entries).most_common()),
        # portable roots (no user folder in the catalog): resolved at runtime through BSPICE_MODELS, the repository,
        # %APPDATA%\\BetterSPICE\\models (bs-models catalog::resolve_root)
        "sources": {k: {"count": sum(1 for e in entries if e["source"] == k), "root": portable_root(k, v)} for k, v in used_sources.items()},
        "encrypted": sum(1 for e in entries if e["encrypted"]),
        "manufacturers": dict(Counter(e["manufacturer"] or "unknown" for e in entries).most_common(80)),
        "by_kind_dialect": {k: dict(Counter(e["dialect"] for e in v)) for k, v in sorted(by_kind.items())},
        "files": files,
        "fields": ["id", "mpn", "kind", "manufacturer", "dialect", "encrypted", "pins", "file", "line", "description", "source", "type"],
        "optional_fields": {"copies": "number of identical definitions across sources (only the best-ranked copy is listed)"},
        "scan": {k: v for k, v in sorted(stats.items())},
    }
    cats["fragments"] = len(fragments)
    with open(os.path.join(a.out, "categories.json"), "w", encoding="utf-8", newline="\n") as fh:
        json.dump(cats, fh, ensure_ascii=False, indent=1)
    with open(os.path.join(a.out, "fragments.json"), "w", encoding="utf-8", newline="\n") as fh:
        json.dump([{"id": e["id"], "mpn": e["mpn"], "kind": e["kind"], "source": e["source"], "file": e["file"], "line": e["line"],
                    "pins": e["pins"], "parents": e["_frag"], "reason": e.get("_why", "")} for e in sorted(fragments, key=lambda e: (e["source"], e["file"], e["line"]))],
                  fh, ensure_ascii=False, separators=(",", ":"))
    # keep the validation status / check issues on the rebuilt shards (bake.py; -I keeps HERE off sys.path)
    import importlib.util
    spec = importlib.util.spec_from_file_location("bake", os.path.join(HERE, "bake.py"))
    bake_mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(bake_mod)
    bake_mod.bake(a.out, os.path.join(HERE, "check-report.json"))
    print(f"\n{len(entries)} definitions from {stats['files']} files in {time.time() - t0:.1f}s")
    print("kinds:    " + ", ".join(f"{k} {v}" for k, v in cats["kinds"].items()))
    print("dialects: " + ", ".join(f"{k} {v}" for k, v in cats["dialects"].items()))
    print(f"encrypted: {cats['encrypted']}; files: " + ", ".join(sum(files.values(), [])))
    print("scan: " + ", ".join(f"{k} {v}" for k, v in cats["scan"].items()))


if __name__ == "__main__":
    main()
