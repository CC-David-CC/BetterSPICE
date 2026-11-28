# Manual chapter sources (`tools/manual/content/`)

Each module exports chapter bodies as HTML strings built with the helpers of `../lib.mjs` (`fig`, `tbl`, `k`, `note`, `steps`, `example`, `ref` and others). `index.mjs` is the manual's structure: front matter, then the Guide (Learn, How do I, Fix, Quick reference), then the Reference. Each chapter there is `{ key, title, short, kind, body() }`, where `key` is the cross-reference name. The facts come from the code (engine devices, the editor catalogue, `ui/src/calc`) and from `docs/HOTKEYS.md`, so a change of the code shows up as a changed chapter. `build.mjs` and `guide.mjs` in [tools/manual](../README.md) read these modules. The `calc-*.mjs` chapters share the table shapes of `calc-kit.mjs`.

## Files

| File | What it does |
|---|---|
| `calc-555.mjs` | The 555 timer calculator chapter (Simple and Advanced views), from `ui/src/calc/defs/timer555.ts`. |
| `calc-buck.mjs` | The buck and boost stage calculator chapter, with the inductor and regulator pickers. |
| `calc-crystal.mjs` | The crystal load capacitor and reactance calculator chapters. |
| `calc-db.mjs` | The dB and unit converter chapter. |
| `calc-divider.mjs` | The voltage divider calculator chapter, including its Solve modes. |
| `calc-filter.mjs` | The filter and attenuator pad calculator chapters. |
| `calc-kit.mjs` | Shared table builders for the calculator chapters (`fieldT`, `choiceT`, `resT`, `msgT`, `btnT`, `tabT`, `checkT`, `verT`, `linkT`). |
| `calc-led.mjs` | The LED resistor and driver and the heatsink and junction calculator chapters. |
| `calc-opamp.mjs` | The op-amp gain calculator chapter, with the op-amp picker. |
| `calc-pcb.mjs` | The trace calculator chapter and the shared `insertInWire` text for the PCB calculators. |
| `calc-pcb2.mjs` | The via, trace impedance and wire calculator chapters. |
| `calc-tau.mjs` | The time constant and LC resonance calculator chapters. |
| `calculators.mjs` | Part VII: the calculator window chapter, the list of calculators and the common features. |
| `catalogue.mjs` | The model catalogue chapter: where models come from, how they are checked, statuses, conversion and retired models. |
| `devices-ext-a.mjs` | Device reference, extended library part A: relays, switches, optocouplers, thermal and frequency parts, motors, actuators, audio. |
| `devices-ext-b.mjs` | Device reference, extended library part B: sensors, LED assemblies, lamps, power ICs, protection parts and the transmission line. |
| `devices-ext-c.mjs` | Device reference, extended library part C: logic families, interface chips, analog switches, batteries, board parts, modules, controllers. |
| `devices-ext.mjs` | Groups the extended device chapters of parts A, B and C. |
| `devices.mjs` | Part IV: the device reference, every placeable device with its parameters, units, defaults and ranges. |
| `fix.mjs` | Part III, Fix a problem: troubleshooting by symptom and the diagnostic codes (`DIAG`). |
| `front.mjs` | Front matter: Start here and Quick start. |
| `howto.mjs` | Part II, How do I: the task index (`TASKS`) and goal-titled task pages. |
| `index.mjs` | The manual's structure, parts and chapter list, version and date, and the index rules. |
| `learn.mjs` | Part I, Learn: install, four tutorials, the concepts chapter and a tour of the window. |
| `mcu.mjs` | The chapter on programming the MCU: the MCU language, its peripherals, templates and examples. |
| `part1.mjs` | Getting started: what the app is, install, a first circuit, the window, menus and the palette. |
| `part2.mjs` | Drawing circuits: placing and wiring, sheets and buses, the library and the Inspector. |
| `part3.mjs` | Simulating: live view, probes and scopes, dock tabs, Simulate, analyses, the Analysis view and diagnostics. |
| `part5.mjs` | Import and export, then examples, shortcuts, accuracy and troubleshooting. |
| `parts-models.mjs` | The model dialog, the Part Wizard, the symbol editor, My parts and the template reference. |
| `quickref.mjs` | The one-page card, keyboard shortcuts by task (keys read from `docs/HOTKEYS.md`) and the glossary. |
| `reference.mjs` | Reference chapters: file formats, AI agents, the command line, diagnostics and environment variables. |
