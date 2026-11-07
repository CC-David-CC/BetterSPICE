"""Packs the BetterSPICE Model library (the vendor SPICE model files the catalog points at) into one zip that the
Windows Model library setup and the Linux install script unpack into a `models` folder:

    models/catalog/                    ui/public/catalog without model-status (validation cache) and broken/
    models/library/raw/                vendor libraries (git metadata, PDFs, archives, symbols, binaries left out)
    models/library/raw-fix/            replacement downloads
    models/library/encrypted/          copies of the Cadence-encrypted vendor files (for PSpice; never decrypted)
    models/sources/models/KiCad-Spice-Library/Models/
    models/README.txt

The app finds it in <app folder>/models (Windows setup), %APPDATA%/BetterSPICE/models, ~/.local/share/BetterSPICE/models,
/usr/share/betterspice/models or BSPICE_MODELS (crates/bs-models/src/catalog.rs, installed_model_dirs).
Every file a catalog entry names is kept whatever its extension. library/broken is not packed.
--append-encrypted adds library/encrypted to an existing zip packed before it was included.

Usage: python scripts/installer/pack-model-library.py <out.zip> [--version 0.2.1]"""
import json
import os
import sys
import time
import zipfile

root = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
out = sys.argv[1]
version = sys.argv[sys.argv.index('--version') + 1] if '--version' in sys.argv else '0.2.1'

SKIP_DIRS = {'.git', '.github', '.svn', '__pycache__', 'node_modules', '.vscode', '.idea'}
SKIP_EXT = set('''.pack .idx .pdf .zip .xz .gz .7z .rar .tar .tgz .bz2 .raw .asy .asc .qsch .olb .png .jpg .jpeg .gif .bmp
.svg .ico .webp .doc .docx .xls .xlsx .ppt .pptx .exe .dll .so .dylib .ind .imp .fft .s2p .s3p .s4p .snp .plt .log .html
.htm .css .js .py .pyc .c .h .cpp .hpp .dsn .dbk .db .opj .mrk .prb .sim .obk .prp .mif .als .1op .wav .mp3 .mp4 .jar
.class .ipynb .kicad_sch .kicad_pcb .kicad_pro .kicad_sym .kicad_mod .sch .brd .pcb .opju .lnk .url .msi .bin .elf .hex
.chm .rtf .odt .ods .epub .woff .woff2 .ttf .otf .sqlite'''.split())

cat_dir = os.path.join(root, 'ui', 'public', 'catalog')
cats = json.load(open(os.path.join(cat_dir, 'categories.json'), encoding='utf8'))
roots = {k: v['root'] for k, v in cats['sources'].items()}
# files the catalog names, per source root (always packed)
named = {}
for kind, shards in cats['files'].items():
    for f in shards:
        for e in json.load(open(os.path.join(cat_dir, f), encoding='utf8')):
            named.setdefault(e['source'], set()).add(e['file'].replace('\\', '/'))

trees = [('library/raw', 'raw'), ('library/raw-fix', 'rawfix'), ('library/encrypted', 'encrypted'), ('sources/models/KiCad-Spice-Library/Models', 'kicad')]
readme = f'''BetterSPICE Model library {version}
==============================

The vendor SPICE model files behind the BetterSPICE model catalog, so that Simulate can run the vendor parts you
place from the library. BetterSPICE finds this folder ("models", holding catalog/ and library/) in:

  Windows   <BetterSPICE install folder>\\models   (the Model library setup puts it there)
            %APPDATA%\\BetterSPICE\\models
  Linux     ~/.local/share/BetterSPICE/models     (install-model-library.sh)
            /usr/share/betterspice/models          (install-model-library.sh --system)
  any OS    the folder named by the BSPICE_MODELS environment variable

Check: bspice models stats   (prints the catalog and how many model files are present)

The files are the vendors' own models, unchanged, under their makers' terms. Cadence-encrypted models need PSpice
(PSpice for TI on Windows, or under Wine on Linux); BetterSPICE never decrypts them.
Packed {time.strftime('%Y-%m-%d')}.
'''

if '--append-encrypted' in sys.argv:
    trees_all = trees
    trees = [t for t in trees if t[1] == 'encrypted']
t0 = time.time()
n = 0
size = 0
skipped = 0
os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
tmp = out + '.part'
append = '--append-encrypted' in sys.argv
if append:
    os.replace(out, tmp)
with zipfile.ZipFile(tmp, 'a' if append else 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=6, allowZip64=True) as z:
    if not append:
        z.writestr('models/README.txt', readme.replace('\n', '\r\n'))
    # catalog (not again when appending)
    for dp, dn, fn in ([] if append else os.walk(cat_dir)):
        rel = os.path.relpath(dp, cat_dir).replace('\\', '/')
        top = rel.split('/')[0]
        if top in ('model-status', 'broken'):
            dn[:] = []
            continue
        for f in fn:
            p = os.path.join(dp, f)
            arc = 'models/catalog/' + (f if rel == '.' else f'{rel}/{f}')
            z.write(p, arc)
            n += 1
            size += os.path.getsize(p)
    for tree, src in trees:
        base = os.path.join(root, tree)
        keep = named.get(src, set())
        for dp, dn, fn in os.walk(base):
            dn[:] = [d for d in dn if d not in SKIP_DIRS]
            rel = os.path.relpath(dp, base).replace('\\', '/')
            for f in fn:
                r = f if rel == '.' else f'{rel}/{f}'
                ext = os.path.splitext(f)[1].lower()
                if ext in SKIP_EXT and r not in keep:
                    skipped += 1
                    continue
                p = os.path.join(dp, f)
                try:
                    z.write(p, f'models/{tree}/{r}')
                except (OSError, ValueError) as e:
                    print('skip', p, e)
                    continue
                n += 1
                size += os.path.getsize(p)
                if n % 20000 == 0:
                    print(f'{n} files, {size / 1e9:.2f} GB, {time.time() - t0:.0f} s', flush=True)
os.replace(tmp, out)
# every named file must be in the archive
with zipfile.ZipFile(out) as z:
    names = set(z.namelist())
missing = [(s, f) for tree, s in (trees_all if append else trees) for f in named.get(s, ()) if f'models/{tree}/{f}' not in names]
print(f'packed {n} files ({size / 1e9:.2f} GB) into {out} ({os.path.getsize(out) / 1e6:.0f} MB) in {time.time() - t0:.0f} s; '
      f'skipped {skipped} non-model files; catalog-named files missing: {len(missing)}')
for m in missing[:20]:
    print('MISSING', m)
