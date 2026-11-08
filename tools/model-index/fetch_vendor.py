"""Fetch vendor replacement models into library/raw-fix/<agent>/<vendor>/ (never library/raw).

Reads tools/model-index/vendor-fetch.json. For each item the candidate URLs are tried in order; the first that answers
200 with something that looks like a SPICE file or a zip is kept. Zips are unpacked into their own folder (member paths
sanitised, nothing executed, executables and binaries skipped). `git` items are shallow-cloned and only `paths` are
kept. Every kept file is recorded in <vendor>/SOURCES.txt: URL, UTC date, licence link, SHA-256.

Downloaded files are data: this script never runs them. Then rebuild the catalog (index.py picks up library/raw-fix as
source `rawfix`), validate the new entries and run replace.py, so broken / encrypted entries point at them.

Usage:
    python -I tools/model-index/fetch_vendor.py [--agent cat] [--only adi,onsemi] [--dry-run]
"""
import argparse
import datetime
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
MAIN = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))  # the repo
SKIP = {".exe", ".dll", ".msi", ".bat", ".cmd", ".ps1", ".vbs", ".js", ".jar", ".so", ".osdi", ".com", ".scr"}
UA = "Mozilla/5.0 (BetterSPICE model fetch; public vendor downloads)"
BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"


def looks_like_model(data):
    head = data[:20000].decode("latin-1", "replace").lower()
    return data[:2] == b"PK" or ".subckt" in head or ".model" in head or "\x00.\x00s\x00u\x00b" in head


def safe_extract(zdata, dest):
    out = []
    with zipfile.ZipFile(io.BytesIO(zdata)) as z:
        for m in z.infolist():
            name = m.filename.replace("\\", "/")
            if m.is_dir() or name.startswith("/") or ".." in name.split("/"):
                continue
            if os.path.splitext(name)[1].lower() in SKIP:
                continue
            p = os.path.join(dest, *name.split("/"))
            os.makedirs(os.path.dirname(p), exist_ok=True)
            with z.open(m) as src, open(p, "wb") as fh:
                shutil.copyfileobj(src, fh)
            out.append(p)
    return out


def sha(p):
    h = hashlib.sha256()
    with open(p, "rb") as fh:
        for b in iter(lambda: fh.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def record(vdir, lines):
    with open(os.path.join(vdir, "SOURCES.txt"), "a", encoding="utf-8", newline="\n") as fh:
        fh.write("\n".join(lines) + "\n")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--agent", default="cat")
    ap.add_argument("--only", default="")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    man = json.load(open(os.path.join(HERE, "vendor-fetch.json"), encoding="utf-8"))
    only = {x for x in a.only.split(",") if x}
    root = os.path.join(MAIN, "library", "raw-fix", a.agent)
    now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    ok, failed = 0, []
    for it in man["items"]:
        v = it["vendor"]
        if only and v not in only:
            continue
        vdir = os.path.join(root, v)
        lic = man.get("licence", {}).get(v, "see vendor site")
        if a.dry_run:
            print(f"{v}: {', '.join(it['parts'])}: {it.get('urls') or it.get('git')}")
            continue
        os.makedirs(vdir, exist_ok=True)
        if it.get("git"):
            with tempfile.TemporaryDirectory() as tmp:
                r = subprocess.run(["git", "clone", "--depth", "1", "--filter=blob:none", "--sparse", it["git"], tmp], capture_output=True, text=True)
                if r.returncode != 0:
                    failed.append((v, it["parts"], r.stderr.strip()[:200]))
                    continue
                subprocess.run(["git", "-C", tmp, "sparse-checkout", "set", *it.get("paths", [])], capture_output=True, text=True)
                rev = subprocess.run(["git", "-C", tmp, "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip()
                lines = [f"## {', '.join(it['parts'])}", f"source: {it['git']} @ {rev}", f"date: {now}", f"licence: {lic}"]
                for pth in it.get("paths", []):
                    src = os.path.join(tmp, *pth.split("/"))
                    dst = os.path.join(vdir, os.path.basename(pth))
                    if os.path.isdir(src):
                        shutil.copytree(src, dst, dirs_exist_ok=True, ignore=shutil.ignore_patterns(*[f"*{e}" for e in SKIP], ".git"))
                        for dp, _, fns in os.walk(dst):
                            for fn in fns:
                                f = os.path.join(dp, fn)
                                lines.append(f"  {os.path.relpath(f, vdir)}  sha256 {sha(f)}")
                if it.get("note"):
                    lines.append(f"note: {it['note']}")
                record(vdir, lines)
                ok += 1
            continue
        got = None
        for url in it["urls"]:
            try:
                req = urllib.request.Request(url, headers={"User-Agent": UA})
                with urllib.request.urlopen(req, timeout=60) as resp:
                    data = resp.read()
                if looks_like_model(data):
                    got = (url, data)
                    break
                raise OSError("not a model file (a licence page?)")
            except (urllib.error.URLError, TimeoutError, OSError):
                # some vendors (analog.com) drop urllib connections whatever the headers; curl with browser-like headers works
                try:
                    data = subprocess.run(["curl", "-sSfL", "--compressed", "--max-time", "90", "-A", BROWSER_UA,
                                           "-H", "Accept-Language: en-US,en;q=0.9", url], capture_output=True, timeout=120).stdout
                except (OSError, subprocess.TimeoutExpired):
                    continue
                if data and looks_like_model(data):
                    got = (url, data)
                    break
                continue
        if not got:
            failed.append((v, it["parts"], "no candidate URL answered with a model file"))
            continue
        url, data = got
        name = re.sub(r"[^\w.+-]+", "_", url.rsplit("/", 1)[-1]) or "model.lib"
        lines = [f"## {', '.join(it['parts'])}", f"url: {url}", f"date: {now}", f"licence: {lic}"]
        if data[:2] == b"PK":
            dest = os.path.join(vdir, os.path.splitext(name)[0])
            files = safe_extract(data, dest)
            lines.append(f"  {name}  sha256 {hashlib.sha256(data).hexdigest()} (zip, unpacked into {os.path.basename(dest)}/)")
            lines += [f"  {os.path.relpath(f, vdir)}  sha256 {sha(f)}" for f in files]
        else:
            p = os.path.join(vdir, name)
            with open(p, "wb") as fh:
                fh.write(data)
            lines.append(f"  {name}  sha256 {sha(p)}")
        record(vdir, lines)
        ok += 1
    print(f"fetched {ok} items; {len(failed)} failed")
    for v, parts, why in failed:
        print(f"  {v} {', '.join(parts)}: {why}")
    return 0 if not failed else 1


if __name__ == "__main__":
    sys.exit(main())
