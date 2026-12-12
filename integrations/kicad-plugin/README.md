# Open in BetterSPICE for KiCad

One button in KiCad. It opens the project's schematic in [BetterSPICE](https://bspicesim.com), the free live circuit simulator, where the circuit runs while you change values.

## What it does

1. Asks the running KiCad which project is open.
2. Finds the root schematic of that project: the `.kicad_sch` that no other sheet lists as a sub-sheet.
3. Imports it with `bspice import`. Sub-sheets next to it come along.
4. Opens the result in the BetterSPICE desktop app.

The imported circuit is written to a temporary folder (`betterspice-kicad/<project name>` inside your system temp folder). Nothing is added to your project. Save it from BetterSPICE with File > Save as to keep it.

If BetterSPICE is not installed, the plugin shows a message with two choices: the browser app at https://app.bspicesim.com, with a .zip of your project ready to drop on it, and the download page https://bspicesim.com/#download. Vendor models need the desktop app.

## Where the button is

KiCad 9 and 10 run plugins from the PCB editor only. The button is in the PCB editor's top toolbar, and the action is named "Open in BetterSPICE". The plugin also declares the schematic editor, so the button appears there when KiCad adds plugin support for it (planned for KiCad 11). It reads the project that the open board belongs to, so the board and its schematic must be in the same project folder.

## Install from KiCad (PCM)

1. In KiCad's project manager, choose Plugin and Content Manager.
2. Search for BetterSPICE under Plugins, then Install and Apply Pending Changes.
3. Turn on the API: Preferences > Plugins > Enable KiCad API.
4. Open a board in the PCB editor. KiCad sets up the plugin's Python environment first, which needs an internet connection and can take a minute. The button appears when it is done.

## Install by hand

1. Download `com.bspicesim.open-in-betterspice-<version>.zip`.
2. In the Plugin and Content Manager choose Install from File and pick the zip.

Or copy the contents of the zip's `plugins` folder into KiCad's user plugin folder, in a folder named `com.bspicesim.open-in-betterspice`:

| System | Folder |
|---|---|
| Windows | `C:\Users\<you>\Documents\KiCad\10.0\plugins\` |
| macOS | `~/Documents/KiCad/10.0/plugins/` |
| Linux | `~/.local/share/KiCad/10.0/plugins/` |

Restart KiCad. The plugin needs KiCad 9 or later.

## How it finds BetterSPICE

In this order, and a folder counts only when `betterspice` is really in it:

1. The folder in the environment variable `BETTERSPICE_HOME`.
2. Windows: the registry key the BetterSPICE installer writes (`HKCU` or `HKLM`, `Software\BetterSPICE\BetterSPICE`), the uninstall entry's `InstallLocation`, then `%LOCALAPPDATA%\BetterSPICE`, `%LOCALAPPDATA%\Programs\BetterSPICE` and `%ProgramFiles%\BetterSPICE`.
3. macOS: `/Applications/BetterSPICE.app`, then `~/Applications/BetterSPICE.app`.
4. Linux: `/usr/bin`, `/usr/local/bin`, `/opt/BetterSPICE`, `~/.local/bin`, then an AppImage in `~/Applications` or `~/Downloads`.
5. `PATH`.

The desktop app opens `.bsc` files given on its command line but not `.kicad_sch` files, so the plugin runs `bspice import` first (the `bspice` program sits next to the app) and gives the app the `.bsc`. With no `bspice` (an AppImage on its own), the app opens and the plugin shows the schematic path to import with Ctrl+I.

## Use it without KiCad

    python plugins/open_in_betterspice.py --project <project folder> [--schematic <file.kicad_sch>] [--dry-run] [--no-launch]

`--dry-run` prints the commands and runs nothing.

## Tests and build

    python -m unittest discover -s tests
    python build.py --schema <pcm.schema.json> --dist <folder>

`build.py` validates `metadata.json` against KiCad's PCM schema (https://go.kicad.org/pcm/schemas/v1) and writes the PCM zip and `metadata.release.json`, the entry with the hash and sizes.

## Files

| File | What |
|---|---|
| `plugins/plugin.json` | The KiCad action: name, icons, entry point |
| `plugins/open_in_betterspice.py` | Entry point KiCad starts. Asks KiCad for the project |
| `plugins/betterspice_launch.py` | Schematic search, BetterSPICE search, import, launch |
| `plugins/icon-24.png`, `icon-48.png` | Toolbar icon (the BetterSPICE profile mark, used for light and dark themes) |
| `resources/icon.png` | 64 by 64 icon for the Plugin and Content Manager |
| `metadata.json` | Plugin and Content Manager metadata |
| `SUBMISSION.md` | Draft entry and merge request for KiCad's addon repository |
| `.gitignore` | Files git leaves out of the plugin folder. |
| `brand/` | The logo mark the plugin uses. |
| `plugins/` | The plugin files KiCad loads. |
| `resources/` | The plugin icon. |
| `tests/` | The plugin tests. |

## License

AGPL-3.0 with the Commons Clause, the same license as BetterSPICE. See `LICENSE`. Contact: info@bspicesim.com.
