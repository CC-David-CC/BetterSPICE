# Analog Workbench for WebOS

Open **Apps → Electronics → Analog Workbench** to start a blank schematic. The editor, live simulation and analysis run on your device. Open a sample from **Examples** or build a circuit with the part library, then use **Simulate** or **Analysis** to run it. Press **Ctrl+Alt+Enter** in the editor to run a transient simulation.

Use **File → Open** or double-click a `.bsc` in Files to edit it. Use **Open With → Analog Workbench** for SPICE `.cir`, LTspice `.asc`, or a supported KiCad `.kicad_sch` file. Save the conversion to a new `.bsc` and use **File → Import report** to review the import findings.

Use **File → Save** or **Ctrl+S** to save the schematic to WebOS Files. **File → Save as** saves a separate copy. Use **Export CSV** in the Analysis view to save the plotted data. Guest Files are scoped to the current browser tab. Download files you want to keep across sessions.

## Build and browser QA

From a pinned, clean BetterSPICE checkout, with Node, npm, Rust and the wasm32-unknown-unknown target available, run:

```sh
npm ci --prefix ui
bash scripts/build-wasm.sh
node webos/package.mjs /absolute/path/to/analog-package
```

From the WebOS parent checkout at the matching app revision, assemble a disposable preview:

```sh
node scripts/build_viewer.mjs --output /absolute/path/to/new-viewer \
  --profile files-preview --analog-workbench-site /absolute/path/to/analog-package
WEBOS_VIEWER_ORIGIN=http://127.0.0.1:8080 node tests/analog_workbench_browser.mjs
```

The browser test opens a QA circuit from Files, edits it in the Inspector, runs the standard AC analysis, exports CSV, and checks that a fresh session can reopen the saved circuit. The test registers a disposable account. The signed-in window exposes the general `inspect` and `save` commands.

## Testing the tiled editor

In WebOS windows with an editor viewport from 580 to 824 CSS pixels wide,
the Library sits above the Inspector. Hide either panel in View to give the
other the full height. Hide both to use the entire width for the schematic.
The usual three columns and saved widths return above 824 pixels. Below 580
pixels the editor still scrolls horizontally.

For a layout regression check, use Playwright for Python in a guest Desktop
at 1366 × 810. Launch Analog Workbench, select Window layout → Left half,
then pass the Desktop page to the following code from this repository root.

```python
from webos.qualification.layout import check_layout

frame = page.frame_locator('iframe[title="Analog Workbench schematic editor"]')
check_layout(frame)
for command, library, inspector in [
    ("Library", False, True),
    ("Inspector", False, False),
    ("Library", True, False),
    ("Inspector", True, True),
]:
    frame.locator('.menu [data-menu="View"]').click()
    frame.locator(f'.menu [data-cmd="view.hide{command}"]').click()
    check_layout(frame, library=library, inspector=inspector)
```

Maximize and run `check_layout(frame, narrow=False)`. Run an AC sweep on
the sample circuit, restore the window to its left half and call
`check_layout(frame)` again. Confirm the graph and Inspector remain visible.

### Browser preview on December 15, 2026

The CSS change passed in Chromium with NVIDIA graphics and with explicitly
enabled SwiftShader software rendering. In a 647-pixel window, the Library
and Inspector shared one column beside the circuit. Toggling both panels,
running an AC sweep, exporting CSV and reopening the guest file worked in
both modes. Below 580 pixels the editor still scrolls horizontally. The
preview used the deployed application with the new stylesheet. Touch input,
Intel graphics and automatic software fallback still need checks.
