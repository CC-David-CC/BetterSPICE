"""Build the PCM zip and validate metadata.json against KiCad's PCM schema.

  python build.py [--dist <folder>] [--schema <pcm.schema.json>]

The zip layout is the one PCM expects: metadata.json and resources/icon.png at the root, the plugin in plugins/.
download_sha256, download_size and install_size are not written into the source metadata.json; they go into
the copy that sits next to the zip (metadata.release.json), which is the entry for the PCM repository.
"""
import hashlib
import json
import os
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_DIST = "D:/BetterSPICE-temp/agents/kicad-plugin/dist"
SKIP = {"__pycache__"}


def files_in(folder):
    for root, dirs, names in os.walk(folder):
        dirs[:] = sorted(d for d in dirs if d not in SKIP)
        for n in sorted(names):
            if not n.endswith(".pyc"):
                yield os.path.join(root, n)


def validate(meta, schema_path):
    import jsonschema
    with open(schema_path, encoding="utf-8") as f:
        schema = json.load(f)
    jsonschema.validate(meta, schema)


def main(argv):
    dist = argv[argv.index("--dist") + 1] if "--dist" in argv else DEFAULT_DIST
    schema = argv[argv.index("--schema") + 1] if "--schema" in argv else None
    with open(os.path.join(HERE, "metadata.json"), encoding="utf-8") as f:
        meta = json.load(f)
    if schema:
        validate(meta, schema)
        print("metadata.json is valid against", schema)
    version = meta["versions"][0]["version"]
    name = "%s-%s.zip" % (meta["identifier"], version)
    os.makedirs(dist, exist_ok=True)
    out = os.path.join(dist, name)
    install_size = 0
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        z.write(os.path.join(HERE, "metadata.json"), "metadata.json")
        z.write(os.path.join(HERE, "resources", "icon.png"), "resources/icon.png")
        install_size += os.path.getsize(os.path.join(HERE, "metadata.json")) + os.path.getsize(os.path.join(HERE, "resources", "icon.png"))
        for path in files_in(os.path.join(HERE, "plugins")):
            rel = os.path.relpath(path, HERE).replace(os.sep, "/")
            z.write(path, rel)
            install_size += os.path.getsize(path)
    data = open(out, "rb").read()
    release = json.loads(json.dumps(meta))
    v = release["versions"][0]
    v["download_sha256"] = hashlib.sha256(data).hexdigest()
    v["download_size"] = len(data)
    v["install_size"] = install_size
    if schema:
        validate(release, schema)
    with open(os.path.join(dist, "metadata.release.json"), "w", encoding="utf-8") as f:
        json.dump(release, f, indent=2)
        f.write("\n")
    print("wrote", out, len(data), "bytes, sha256", v["download_sha256"])
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
