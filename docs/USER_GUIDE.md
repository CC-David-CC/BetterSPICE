# BetterSPICE user guide

This guide covers what works in the build of 2026-10-18. Every section was tried in the app by the QA pass. When
something is known to be broken, the guide says so.

## 1. The window

| Area | What it is |
|---|---|
| Menu bar | File, Edit, View, Place, Simulate, Analysis, Tools, Examples, Help. On the right: **Follow AI**, the file name and saved state, and the view switch **Schematic / Analysis / Split** (Ctrl+1 / Ctrl+2 / Ctrl+3) |
| Toolbar | file and edit buttons, drawing tools, **Run / Pause**, step, reset, sim time, **Timebase** (simulated time per real second), the **Current** dot speed, and the accurate **Simulate** group: *Simulate for*, *max step*, **Simulate (F5)**. In a narrow window the timebase shrinks to "10 ms/s ▾" and less-used groups move into **More** |
| Library (left) | search box (**/**), source chips (All, BSPART, LTspice, PSpice, TI, ADI, HSPICE, Verified only), then the part tree: 21 families → subcategories → symbol variants → models |
| Canvas | the schematic. While it runs, wire colour shows voltage and moving dots show current. Hover a part for a V / I / P readout |
| Inspector (right) | the selected part: live V / I / P, model, main parameters (editable while it runs), **Assign model…**, **Quick model from datasheet** (not for resistors and capacitors), **All N parameters**, **Add to scope**, **Delete**. Programmable `ctrl` blocks get a **Code** tab; a ground gets its **Ground name** |
| Measurements (right) | every part's value, V, I and P, live |
| Dock (bottom) | Scope, Bode, FFT, Logic, Console, Diagnostics, Activity |
| Status bar | engine and its state (`Live MNA · WASM · running`; `· JS` is the fallback, `· paused`, `· halted`), ngspice state, step, cost per step, node count, frame rate, diagnostics count (red with errors, amber with warnings only) |

**Ctrl+K** opens the command palette (every command, searchable). **?** lists all shortcuts. **F10** opens the menu
bar from the keyboard, and **Ctrl+F6** / **Ctrl+Shift+F6** move the keyboard between the library, canvas, inspector
and dock. **Ctrl+B**, **Ctrl+Shift+B** and **Ctrl+J** hide the library, the inspector and the dock. Light theme:
**Ctrl+Shift+L**. **F1** opens the user guide (the manual, inside the app) at the section about whatever the pointer is over; Help → User manual (PDF) opens the PDF.

## 2. Drawing

- **Place a part**: press its key, move the mouse, click. The tool stays on: click again for another copy. While
  placing, the part's own key (or **Ctrl+R**) rotates it, **Ctrl+E** mirrors it, and another part's key switches to that
  part (V, click, R gives a resistor). Picking another variant of the same part (Place → Transmission line → Coax after
  Microstrip, or **G** while placing an isolated ground) switches to it.
  **Esc** returns to the select tool.

  | Key | Part | Key | Part |
  |---|---|---|---|
  | R | resistor | Q / Shift+Q | NPN / PNP |
  | C | capacitor | M / Shift+M | N- / P-MOSFET |
  | L | inductor | J | JFET |
  | D / Shift+D | diode / LED | U | op-amp |
  | V | DC source | A / Alt+A | sine / pulse source |
  | I | current source | B | power block (LDO, buck, boost …) |
  | K / Shift+K | relay / latching relay | S | switch |
  | X | subcircuit / IC | G | ground |
  | Shift+F | fuse | Y / Shift+Y | crystal / oscillator module |
  | H / Shift+H | headers, connectors / test points | Alt+G / Alt+L | logic gates / 74xx packages |
  | Alt+T | transformers | Shift+O | optocouplers |
  | Z / Shift+Z | analog sensor / Hall sensor | Alt+M | DC motors |

- **From the library**: open a family, click a variant tile (or a model row), then click on the canvas, or drag the
  tile onto the canvas. Search with **/**: it finds parts, variants, vendor models and examples, parts named by the
  search first; ↑ ↓ and Enter place from the keyboard, and a value works too ("10k resistor", "100n cap"). The last
  placed parts are under **Recent**. A group marked *Behavioural*, *Pass-through* or *Placeholder* is modelled
  less exactly than the unmarked ones (its tooltip explains).
- **Wires**: drag from a pin, or press **W** and click points. A wire that ends on another wire makes a junction.
  Right-click ends a wire chain.
- **Labels**: **N** net label (same name = same net), **Shift+N** global label, **Shift+G** power flag,
  **G** ground. **N** and renaming a label ask for the name in a small box on the canvas (Enter to place, Esc to
  cancel).
- **Isolated grounds**: *Isolated ground* in the library (Sources) places a ground with a name (ISO1). Symbols with
  the same name are one ground domain, tied to the main ground only through its isolation (1 GΩ ∥ 10 pF, set in the
  inspector). Rename it in the inspector's **Ground name** to start another domain; clear the name to make it the main
  ground. While placing a ground, **Tab** steps main ground → each isolated domain → a new one (ISO2, …); a ground's
  right-click menu starts a new domain or renames one everywhere. The probe tool reads a net on an isolated side
  against that side's own ground ("V OUT (ISO2)"); **Shift+click** reads it against the main ground. A wire or label
  that joins a domain to the main ground is warning `W_ISO_TIED`, with **Show the tie** and **Make it the main ground**
  in Diagnostics.
- **Graphics** (no electrical meaning): **T** text, **Shift+L** line, **Shift+R** rectangle, **Alt+C** circle.
  Buses: **Shift+W** bus, **Shift+E** bus entry.
- **Edit**: select with a click or a drag box. Then Ctrl+R rotates, Ctrl+E mirrors, Del deletes, Ctrl+D duplicates,
  and the arrow keys nudge (Shift = 5 grid). Ctrl+C / Ctrl+X / Ctrl+V, Ctrl+Z / Ctrl+Y.
- **Edit a value**: double-click the value label ("4k7", "10u"), or type into the inspector.
- **Sliders**: every numeric parameter in the inspector (DC voltage, current, pot position, R, C, ...) has a slider
  that changes it live while the simulation runs. Set its **Min** and **Max** (negative is fine, e.g. −12 V to
  +12 V) and tick **Log** for equal steps per decade (both ends on the same side of zero). The range is saved with
  the circuit; one drag is one undo step.
- **Right-click a part**: Edit value…, Assign model…, Quick model… (not for resistors and capacitors), Copy, Duplicate,
  Rotate, Mirror, Delete, Add probe (or Remove probe), Create module from selection, Properties. Right-click a wire
  for Add probe, Add to logic analyzer…, Rename net… / Add net label…, Highlight net and Select connected.
- **View**: wheel zooms at the cursor. Middle or right drag pans, and so does a two-finger scroll. **F** fits.
  The **Overview** button opens a minimap.
- **Hierarchy**: select parts → **Ctrl+G** makes a sheet. Double-click a sheet to open it in a tab. **Alt+P** places
  a sheet port.

## 3. Live simulation

The circuit runs as you draw. **Space** runs or pauses (the status bar says *running* or *paused*), **.** steps one
timestep, and **Ctrl+Shift+Backspace** resets to t = 0. **1 / 2 / 3 / 4** set the Timebase to 1 ms/s, 10 ms/s,
100 ms/s or 1 s/s (real time). Edits take effect immediately, with no restart; parameter edits keep the circuit's
state. A new circuit starts at rest (every node at 0 V, capacitors empty), so an RC visibly charges; **Simulate →
Start at rest (power-on)** switches a circuit between that and starting at its operating point (examples and older
files start at the operating point). Each document tab keeps its own live state: back on a tab, it continues where it
stopped.

- **Speed**: the toolbar **Timebase** sets simulated time per real second, 1 ps/s to 10 s/s. The slider spans 1 to
  1000 of the unit picked next to it (ps, ns, µs, ms, s); type a number in that unit, or a value with a unit
  ("500 ps", "2u") to switch. At ns / ps timebases the live engine's step shrinks to match. The **Current** slider only changes how fast the current dots move (0.01× to 100×, `[` / `]`); **Fit**
  tunes it to the selected part's current, so a quiet branch becomes visible.
- **Probes**: **P** then click a net (voltage) or a part (current), or select a part → **Add to scope**. Probes
  appear in the Scope tab with their colour and live value.
- **Several scopes**: **+ Scope** in the dock header adds another scope below. Click a scope to make it the
  target (its name turns orange): new probes and *Add to scope* go there. Drag a trace name onto another scope to
  move it, click a name to hide it, and use the probe icon on a scope's header to add a probe straight to it.
  The scope a probe lives in is saved with the circuit.
- **Reading values**: hover over any waveform to see the value of every trace at that instant. Right-click a
  scope for its menu: show/hide/move/remove traces, FFT, scale (auto, max hold, fixed), time ×2 / ÷2, trigger on
  a rising or falling edge, stacked traces, stats (max, min, average, RMS, peak-to-peak, frequency, duty),
  cursors, hold, and CSV export.
- **Energy view** (**Alt+E**, the lightning bolt in the toolbar, View → Energy view): shows where the power of the running circuit
  comes from and where it goes. It is off when the app starts and replaces the current dots while it is on.
  - *Flow bands*: a band lies on every wire that carries power. Its width grows with the power on a log scale (the
    thinnest band is a thousandth of the widest) and its dashes move from the end the power comes from to the end it
    goes to. The power on a wire is its voltage to ground times its current. With reduced motion set, an arrowhead
    replaces the moving dashes.
  - *Parts*: a part that gives power has an orange outline and says "gives 5.8 W". A part that takes power says "takes". Parts
    that turn power into heat get an orange wash that deepens with the loss. A capacitor or inductor shows a level
    that rises with the energy it holds (½CV² or ½LI²) against its own largest value of the last 30 seconds, and says
    "holds 26 µJ".
  - *Ledger*: the panel lists **Input** (net power of the sources), **Output** (the loads),
    **Losses** (including the ESR of capacitors and the DCR of inductors), **Stored change** (the rate at which
    capacitors, inductors and transformers gain energy), **Efficiency** and **Energy held**. **Residual** is input minus
    output, losses and stored change. It is zero when every pin current is accounted for, and the panel says
    *Does not balance* in red when it is not. Click a row to select the part. The *Check* line differentiates the
    stored energy from frame to frame and compares it with the power into the capacitors and inductors. The panel stands in
    a corner where it covers no part, label or note. When the circuit leaves no room for all of it, it opens folded to
    its header, which shows the input power and the efficiency. The plus button unfolds it.
  - *Not measurable*: a switching circuit has edges faster than the engine's steps, and the moving average then cannot
    split the loss between the parts. The ledger tests for this (the stored energy must change at the rate the power
    into it says, nothing that only heats may give power, the output may not exceed the input). When a test fails, the
    panel says *Not measurable at this timebase* with the reason and gives no losses or efficiency. A slower timebase or
    **Instant** still works. The flyback example is such a case.
  - *Which part is the load*: LEDs, lamps, motors, speakers and buzzers are loads, and so is a resistor named RL, RLOAD or LOAD
    (or whose label says load). The **Load** button on a resistor's row changes that for the session. A part parameter
    `load` set to true or false is saved with the circuit. Without a load there is no efficiency.
  - *Average or Instant*: **Average** is a moving average over about half a second of wall time (the same stretch of
    simulated time as at the timebase in force), weighted by the time between the engine's stored frames, so a
    switching circuit reads steadily. **Instant** shows each frame as it is, ripple included. At a slow timebase the
    average spans only a few switching cycles, so a small ripple is still visible in it. The text of a part sits where
    no part, label or note is, with a thin line back to the part when it has to stand some way off.
  - *Limits*: the power on a wire is relative to ground. Transformers and chokes show the power they take as stored
    change, because their stored energy is not modelled. In a circuit with module boxes the ledger covers the sheet on
    screen and counts each box by the power at its pins. With Energy off the canvas costs what it did before.
- **Layout**: drag any pane edge to resize it (double-click an edge to reset); View → Reset pane sizes.
- **Diagnostics**: when the engine cannot go on it stops with a red *Halted* button on the canvas. **Alt+6** lists
  every problem with its code, a sentence naming the part and net, and the fix; click a row to highlight the parts.
  The canvas marks problems with a short tag in words ("Floating net", "ISO1 tied to GND"). Frequent problems have
  one-click fixes in the row: *Add ground*, *Add 1 GΩ to ground*, *Wire it*, *Delete*, *Show the tie*. A pin left open
  while you draw is counted only once the edits pause. The counts are red when there is an error and amber for
  warnings only. Examples: `E_NO_GROUND`, `E_FLOATING_NET`, `E_VSRC_LOOP`, `E_NEWTON`, `W_ISO_TIED`.
- A few part types are not simulated by the fast engine yet: gate drivers, H-bridges, LED controllers and
  supervisors. With one of these in the circuit, the whole circuit runs on the slower JS engine, and the status
  bar says `· JS` (QA B-03).

## 4. Simulate and analyses

**Simulate (F5)** runs an accurate transient for *Simulate for* with *max step* from the toolbar and shows it in
the Analysis view. In the desktop app it runs natively, and in ngspice when the circuit has vendor subcircuit
models. In the browser it runs the WASM engine.

| Analysis | Key | Notes |
|---|---|---|
| Transient | Shift+F5 | stop time, max step |
| AC sweep | F7 | source, start / stop frequency, points per decade. The Bode view shows −3 dB points and gain / phase crossovers |
| DC sweep | F8 | source, start, stop, step |
| Operating point | F9 | table of node voltages and currents |
| Parameter step | Shift+F7 | repeats another analysis for a list of values of `part.key` (e.g. `R1.r` = `100, 220, 470, 1k`). **Type a part that exists**: the default `RL.r` fails on most circuits (QA B-01) |
| FFT | Shift+F8 | spectrum of a probe |

The analysis keys run the analysis with the setup saved in the circuit; the first time (no setup yet) they open the
setup, and **Run** there saves it. Every run shows its results the same way: from the Schematic view the window
splits (the schematic is refitted when parts would be cut off); Split and Analysis stay as they are.
**F6** opens Simulation setup with one tab per analysis, an explanation for each field, and **Run**. In the
Analysis view: drag a box to zoom, use the wheel to zoom, Ctrl-drag to pan, and double-click to reset. The
toolbar there toggles cursors and exports the data. In **Split** view (Ctrl+3), clicking a net or part on the
schematic adds its trace. **Ctrl+F5** runs the last analysis again.

## 5. Models

Double-click a part (or right-click → **Assign model…**, or **Ctrl+M**) to open the model dialog. It filters to
models that fit the part.

- **Library**: about 200 k indexed vendor models plus the `.bspart` library, with search and filters for maker and
  format. Click a row, then **Assign <name>**. The pin map and parameters are set for you.
- **Quick model** (Ctrl+Shift+M): type datasheet numbers (diode Vf @ If, BJT hFE @ Ic, MOSFET Vth and Rds(on), op-amp
  GBW and slew, …), then **Apply to <part>**. The parameters are fitted. **Save as .bspart** keeps the result.
  The model name stays the vendor's after a fit (QA B-12).
- **Advanced**: every raw parameter of the device model.

The inspector shows the assigned model. Discrete vendor models (diodes, BJTs, MOSFETs, JFETs) run in the live view
with ngspice's equations. Subcircuit models (op-amps, regulators) run in ngspice under Simulate in the desktop app.

## 6. Part Wizard and `.bspart`

**Tools → Part Wizard… (Ctrl+Shift+N)** turns a datasheet into a part file in seven steps: *Part type* (131
templates, e.g. LDO), *Identity* (MPN, maker, datasheet), *Electrical* (min / typ / max with page numbers),
*Pins and package*, *Thermal*, *Model and verify*, *Save*. It writes `<mpn>.bspart`. The browser downloads it,
and the file can go in `parts/library/`. Progress is kept if you close the wizard. The format is described in
[BSPART.md](BSPART.md). From the command line: `bspice parts new --template ldo -o my.bspart`.

## 7. Symbol editor and My parts

The symbol editor (pin and graphics tools, IC-box generator, auto-place from a pin list, live audit) and the
"My parts" user library are built, but **they cannot be opened from the menus or the library in this build**
(QA B-06). Today, parts and symbols reach the user library through an AI agent (`create_symbol`,
`create_part`, `place_part`). The symbol format is described in [SYMBOL_FORMAT.md](SYMBOL_FORMAT.md).

## 8. Import KiCad and EasyEDA Pro

**File → Import… (Ctrl+I)** reads:

- KiCad 6–10: `.kicad_sch`, `.kicad_pro` or a `.zip` of the project.
- EasyEDA Pro: `.epro`, `.epro2` or a local `.eprj`.

The circuit opens in a new tab. The **Import report** lists matched parts (with the rule and pin map), parts
kept as boxes, and warnings. CLI: `bspice import <file> --out x.bsc --report r.json`.

Real boards import and draw. Most of them do not solve a DC operating point yet, because ICs without a model leave
nets undetermined (QA B-10). Boards without a supply run at 0 V. Assign models to the important ICs, or add a
source. LTspice `.asc` is in the file picker and the menu label but is not supported (QA B-15).
Details: [IMPORT.md](IMPORT.md).

## 9. Examples

Press **E** (or use the Examples menu) to browse 150 circuits in 23 categories: basics, filters, op-amp circuits,
switching converters, regulators, oscillators, digital, digital control, sensors, batteries, transmission lines
and more. Each opens running, with probes on the signals worth watching.

## 10. Logic analyzer and digital control

**Alt+4** opens the Logic tab: digital channels and buses with their states. Right-click a net → **Add to logic
analyzer…** adds a channel with a threshold. Programmable `ctrl` blocks (Rhai code: `init`, `step`, ADC inputs,
PWM / digital / DAC outputs) show their code in the inspector's **Code** tab. `log()` output goes to the
**Console** tab, and script errors show up as `E_SCRIPT` diagnostics with the line and column. Try
`examples/digital-control/`.

## 11. Working with an AI agent

Connect Claude Code through MCP ([GETTING_STARTED.md](GETTING_STARTED.md#7-connect-claude-code-mcp)). The agent
edits the same document you see, with the same operations as your own clicks.

- The top bar reads **Following AI: <name> · <what it is doing>**, and its labelled cursor moves to each part it
  touches.
- **Esc** or **Take over** stops it. Turning **Follow AI** off (Ctrl+Shift+F) keeps your view where it is while
  its edits still appear.
- **Activity** (Alt+7) logs every edit and run by `user` or `ai:<name>`. Click an entry to highlight what it
  touched. Parts last changed by an agent carry an **AI** badge in the inspector.
- Agents can also run analyses, read measurements and waveforms, take screenshots, build reports, verify against
  ngspice, create parts and symbols, open examples and import projects ([AGENT_API.md](AGENT_API.md)).

## 12. Files, export and reports

- **.bsc** files are plain JSON ([ARCHITECTURE.md](ARCHITECTURE.md)). Use Ctrl+N new, Ctrl+O open, Ctrl+S save
  and Ctrl+Shift+S save as. The browser saves by download. The desktop app uses native dialogs, keeps recent
  files, and reloads a file in place when it changes on disk.
- **Autosave:** every circuit with unsaved edits is copied (browser storage) a moment after each change. If the
  window closes, crashes or reloads before you save, the next start reopens those circuits in their own tabs, marked
  unsaved, and says so. Saving or closing a circuit drops its copy. In a browser, leaving the page with unsaved
  edits asks first.
- **Export image** (Ctrl+Shift+P): SVG or PNG, with print (light) / dark / as-on-screen themes, optional live
  values and diagnostics, and a filled or transparent background.
- **Generate report** (Ctrl+Shift+G): one self-contained HTML file (print it to PDF). It has the schematic, the
  part list with model sources, the operating point, every probe's waveform with min / max / mean / RMS / p-p /
  frequency, the analysis results, diagnostics and the verification status of each device class. CLI:
  `bspice report f.bsc --html out.html`.
- **Export SPICE netlist** (Ctrl+Alt+N) saves <name>.cir (parts without a SPICE equivalent are listed in a
  comment). CLI: `bspice export-spice f.bsc -o out.cir`.

## 13. Verification

Every exact-class device (R, C, L, sources, switch, diode, BJT, MOSFET level 1, JFET, controlled sources,
transformer) is compared with ngspice-47 on the same netlist: `bspice verify verification/circuits --html
verification/report.html`. The report has overlay plots (ours solid, ngspice dashed) and an error table. The
current result is 27/27 circuits and 406/406 signals within tolerance. Approximate-class blocks (power blocks,
controller ICs, op-amp macromodels) are marked "approximate" in reports. Details:
[VERIFICATION.md](VERIFICATION.md).

## 14. Transmission lines, PCB traces and cables

The library's **Transmission lines** group places a line with controlled impedance: *Ideal line* (you type Z0 and
the delay or length), *PCB trace (microstrip / stripline / coplanar waveguide)*, *Wire over ground*, *Wire pair*,
*Coax cable*, *Twisted pair*, and **Differential pair** (PCB microstrip or stripline, twisted pair, parallel wires,
ideal). Pins: A+ / A− at one end, B+ / B− at the other (A− and B− are the reference conductor: ground plane,
shield or the return wire). A pair has A1, A2, B1, B2 and refA / refB.

- **Type the geometry.** Select the line: the inspector shows *Cross section* (switch it any time), the length and
  the dimensions of that cross section (trace width, dielectric height, copper thickness, εr, loss tangent; wire
  diameter, height or spacing, insulation; coax inner / outer diameter). Values take SI suffixes: `3m` = 3 mm,
  `35u` = 35 µm, `10mil`. *Copper weight* sets the thickness from oz, *Wire gauge* the diameter from AWG.
- **See the impedance live.** Under the cross section a summary shows Z0, the delay and the loss (pair: Zdiff,
  Zcm, delay); the *Computed* list below the fields adds εeff, velocity factor, delay per metre, L and C per metre,
  the loop resistance and the loss at the loss-fit frequency, and warns when a dimension is outside a formula's
  range. Everything updates as you type, and the running simulation follows.
- **Watch the reflections.** Terminate the far end with anything: an open end doubles the wave, a short inverts
  it, a resistor reflects Γ = (ZL − Z0)/(ZL + Z0); the reflection reaches the source after the round trip. A
  differential pair carries an even and an odd mode with their own impedance and speed: Zdiff = 2 Zodd,
  Zcm = Zeven / 2, and an unbalanced termination converts one mode into the other.
- **Losses** come from the copper resistance (DC exact, skin effect fitted at *Loss fit frequency*) and the
  dielectric loss tangent; *Sections* (0 = automatic) sets how finely the transient lumps them. AC analysis uses
  the exact frequency-dependent line (quarter-wave stubs, cable roll-off).
- Examples: *Transmission lines* → unmatched loads, series and parallel termination, a PCB trace ringing into a
  CMOS input, 50 m of RG-58, an LVDS pair with right and wrong termination, a quarter-wave stub.
- Command line: `bspice tline-calc microstrip w=3m h=1.6m er=4.5 len=0.1` prints the same numbers as JSON
  (`--diff` for pairs; `bspice tline-calc board.bsc --part T1` for a part in a circuit).

Formulas, parameters and the model: [DEVICES_EXT.md](DEVICES_EXT.md) section B16.
