# Submission to KiCad's addon repository (draft, not sent)

Released 10 Dec 2026: https://github.com/arwidcool/BetterSPICE/releases/tag/kicad-plugin-1.0.0 (not marked latest, so the app's update feed stays on the app release). The zip is public at `download_url` (SHA-256 05d4d6b7a843c1f5c2f894ce1af20da3e75304887a73200e5560486fe48c9f3b, 12654 bytes; the zip's own metadata.json has no download_* field, as the addon repository requires; KiCad's ci/validate-package.py and ci/validate-image.py pass on the entry and the icon). Left: the merge request to KiCad's GitLab, which needs the owner's GitLab account.

## Where it goes

KiCad's Plugin and Content Manager reads the repository built from https://gitlab.com/kicad/addons/metadata. A new package is a merge request that adds a folder named after the package identifier:

    packages/com.bspicesim.open-in-betterspice/metadata.json
    packages/com.bspicesim.open-in-betterspice/resources/icon.png

`resources/icon.png` is the 64 by 64 icon in this folder (`resources/icon.png`). The `metadata.json` entry is below. The repository's CI fills in `download_sha256`, `download_size` and `install_size` from the zip at `download_url`, so they are left out. The hash of the zip built here is in `metadata.release.json` next to the zip, for checking.

Before the merge request, the zip must be public at `download_url`. The URL in the entry is the published release asset.

## Metadata entry

```json
{
  "$schema": "https://go.kicad.org/pcm/schemas/v1",
  "name": "BetterSPICE",
  "description": "Opens the project's schematic in BetterSPICE, a free live circuit simulator.",
  "description_full": "Open in BetterSPICE adds one button to KiCad. It finds the root schematic of the open project, imports it into BetterSPICE and opens it there. The circuit runs while you change values, and every wire shows its voltage as colour.\n\nBetterSPICE is free and open source. It reads KiCad 6 to 10 schematics, sub-sheets included, and checks the import against KiCad's own nets.\n\nThe button is in the PCB editor, because KiCad 9 and 10 run plugins there only. The schematic editor gets it when KiCad adds plugin support for it.\n\nThe plugin needs the BetterSPICE desktop app. If it is not installed, the plugin offers the browser app at app.bspicesim.com and the download link. Vendor models need the desktop app.\n\nThe first time, KiCad installs the plugin's Python library (kicad-python) and needs an internet connection for that.",
  "identifier": "com.bspicesim.open-in-betterspice",
  "type": "plugin",
  "author": {
    "name": "Arwid",
    "contact": {
      "email": "info@bspicesim.com",
      "web": "https://bspicesim.com"
    }
  },
  "license": "open-source",
  "resources": {
    "homepage": "https://bspicesim.com",
    "download": "https://bspicesim.com/#download"
  },
  "tags": ["simulation", "spice", "schematic", "import"],
  "versions": [
    {
      "version": "1.0.0",
      "status": "stable",
      "kicad_version": "9.0",
      "runtime": "ipc",
      "platforms": ["windows", "macos", "linux"],
      "download_url": "https://github.com/arwidcool/BetterSPICE/releases/download/kicad-plugin-1.0.0/com.bspicesim.open-in-betterspice-1.0.0.zip"
    }
  ]
}
```

It is valid against https://go.kicad.org/pcm/schemas/v1 and v2 (checked with `build.py`). `runtime` is `ipc` because the plugin uses KiCad's IPC API, and `kicad_version` is 9.0, the first version with it.

## Merge request text

Title: Add Open in BetterSPICE (com.bspicesim.open-in-betterspice)

Description:

> Adds the package "BetterSPICE", an IPC API plugin with one action, "Open in BetterSPICE".
>
> What it does: it finds the root schematic of the open project, imports it into BetterSPICE with `bspice import`, and opens it in the BetterSPICE desktop app. BetterSPICE is a free, open-source live circuit simulator that reads KiCad 6 to 10 schematics. If it is not installed, the plugin offers the browser app and the download link.
>
> Runtime: `ipc`, Python, KiCad 9 and later. The action is registered for the PCB editor, the only editor that runs IPC plugins in KiCad 9 and 10, and also for the schematic editor, so it appears there in later versions. Dependency: `kicad-python`, installed by KiCad into the plugin's environment. The plugin starts no program other than BetterSPICE's own `bspice` and `betterspice`, and it opens https://app.bspicesim.com and https://bspicesim.com/#download in the browser only when the desktop app is missing.
>
> Platforms: Windows, macOS and Linux. Tested on Windows with KiCad 10.0; macOS and Linux paths follow the standard install locations and are not tested yet.
>
> License: AGPL-3.0 with the Commons Clause, the same as BetterSPICE (KiCad's list has no AGPL entry, so the field says `open-source`; the full text is in the package's LICENSE). Contact: info@bspicesim.com. Source: https://github.com/arwidcool/BetterSPICE (folder `integrations/kicad-plugin`).
>
> Checklist: metadata.json validates against the PCM schema; the zip has `metadata.json`, `resources/icon.png` and `plugins/` at the top level; the icon is 64 by 64.

## Open before sending

1. A public address for the zip (see above) and a public source link. The repository named above is private today.
2. The owner's GitLab account, and the owner's go-ahead.
3. A check of the install path of PCM-installed IPC plugins on a real KiCad 10 with the GUI (see the report).


## Status, 10 Dec 2026

Merge request opened: https://gitlab.com/kicad/addons/metadata/-/merge_requests/784 (fork arwidcool/metadata, branch add-betterspice). The fork's CI waits for GitLab's identity check on the account; the maintainers can run it on their side. ci/validate-package.py and ci/validate-image.py passed locally on the same files.
