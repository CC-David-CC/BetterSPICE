# Folder README check (`tools/codedocs/`)

Keeps the folder READMEs complete as the code changes. Every folder that holds source code has a README.md that names
each of its files and subfolders in backticks, and each data folder (examples, catalog, fixtures, docs) has one
README.md at its top. The guide to the whole code is [CODEBASE.md](../../CODEBASE.md).

`check.mjs` reads the files git tracks, finds the source folders and lists what is missing. Paths the public mirror drops
are left out when its rules folder is known (`BS_MIRROR_RULES`, or `git config bspice.mirrorRules` in a local
repository, see [RELEASING.md](../../docs/RELEASING.md)). `ui/tests/voice-lint.test.mjs` runs it and lints the READMEs'
prose through `tools/voice/check.mjs codedocs`.

    node tools/codedocs/check.mjs            what is missing, exit code 1 when anything is
    node tools/codedocs/check.mjs --list     each source folder and the names its README has to carry

## Files

| File | What it does |
|---|---|
| `check.mjs` | `checkReadmes()`: the source folders, the names each README must carry and the problems found. `mirrorExcludes()` reads the mirror's exclude list. |
