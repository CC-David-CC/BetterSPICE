# tests/compat: the frozen compatibility corpus

`files/` holds circuits and parts saved by released versions of BetterSPICE (docs/COMPATIBILITY.md). The name starts with the
first release tag that contained that exact file (`0.2.1__filters__...bsc`); the files are the bytes from that tag, taken
with `git show betterspice-v<version>:<path>`, so they are what that version wrote. Where an example changed between releases
the changed version is kept too. Parts (`*__part__*.bspart`) are from `parts/library` and the 1.1 curve fixture.

`expected.json` is the reference: operating-point node voltages and a transient summary (final, min, max, points of each
series) of every circuit. The released 0.2 to 0.9 builds could not be run for it, so it was taken once from the 1.0
development build (20 Nov 2026) and frozen. The test compares with 1e-6 relative on the operating point and 1e-4 of each
signal's span on the transient.

Run: `python tools/test/compat.py` (binary from BSPICE_BIN or target/), and `node --test ui/tests/compat-corpus.test.mjs`
for the app's parse path. Both are in the quick tier (tools/test/tiers.d/compat.json). Do not edit `files/`; add new ones.
Regenerate the reference only on purpose: `python tools/test/compat.py --update`, and explain why in the commit.
