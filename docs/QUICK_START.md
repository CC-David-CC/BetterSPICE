# Quick start

For people who want to use BetterSPICE, not build it (the developer setup is in [GETTING_STARTED.md](GETTING_STARTED.md)).
About ten minutes. Everything here was checked against the app's own menus and keys.

## 1. Install

Download the installer for your system from the [README](../README.md#get-betterspice) and run it. Requirements, the SmartScreen and Gatekeeper steps for the unsigned builds, the AppImage's `libfuse2t64` and how to uninstall are in [INSTALL.md](INSTALL.md). **Full** includes the vendor model
library, **App only** is the program alone. Start BetterSPICE. On the first start a Welcome card offers a two-minute **Quick intro**
and a **Full tour**; both run on a practice circuit, so nothing of yours is touched. They stay under **Help** afterwards.

You can also try a simplified version with nothing to install at [bspicesim.com](https://bspicesim.com/try.html).

## 2. Open an example and watch it run

1. **Examples > Browse** (or press **E**), pick *Voltage divider* or *RC low-pass filter*, and open it.
2. Press **Run** in the toolbar (**Ctrl+R**). The wires take colour, dots move along them, and the scope under the schematic
   draws what your probes see. This is the live view: it runs all the time you leave it on.
3. Click a part, then change its value in the **Inspector** on the right (type a value such as `4.7k` and press Enter, or drag the
   slider). The scope reacts at once.

## 3. Draw your first circuit

1. **File > New**. Press **V** and click the sheet to place a DC voltage source, **R** for a resistor and **C** for a capacitor.
   Or open the **Library** on the left, open a category and click a tile. **Space** turns the part you are placing.
2. Press **G** and click under the source to place the ground (the **Place** menu lists every part and flag with its key).
3. Press **W** for the wire tool, or just drag from one pin to another. Close the loop: source, resistor, capacitor, back to the source.
4. Press **P**, then click a wire to add a probe. Its voltage appears on the scope.
5. Press **Run** (**Ctrl+R**). The capacitor charges through the resistor and you see it on the scope.

**Esc** puts the select tool back. **Ctrl+Z** undoes, **Ctrl+S** saves a `.bsc` file.

## 4. Run an accurate simulation

The live view favours speed. **Simulate** (**F5**, or **Simulate > Simulate**) runs the whole transient from time zero with the
accurate engine and shows the result in the Analysis view. Set how long it runs in **Simulate > Setup**. The other analyses (AC sweep,
DC sweep, operating point, FFT, noise) are in the **Analysis** menu.

## 5. Get a real part's model

Select a part and press **Ctrl+M** (Edit > Assign model) to pick a vendor model, or search the library on the left.

## 6. Bring in a circuit, leave a part out, sweep temperature

- **File > Import** (**Ctrl+I**) or drag a file onto the window: SPICE netlists (`.cir`, `.net`, `.sp`, `.spi`, `.spice`, `.ckt`), Multisim designs (`.ms11` to `.ms14`), Altium schematics (`.SchDoc`, `.PrjPcb` or a `.zip` of the folder), and KiCad, EasyEDA Pro and LTspice files. The Import report lists every part as matched, approximated or not imported.
- Select a part and press **Ctrl+Shift+D** to bypass it: it is left out of the simulation without being deleted (open, as if not fitted, or short, as a wire across a two-pin part). Press it again to put the part back.
- **Shift+F7** (Parameter step) can step the circuit temperature (-40, 25, 85 C) or run the supply low, nominal and high at each temperature, overlaid and labelled.
- The search box (**/**) finds vendor models by their plain part number, for example `1N5819` or `TPS54331`.

## Where to get help

- **F1** opens the user guide in a panel, with search. **Help > User manual (PDF)** opens the full manual when the PDF is installed.
- **?** lists every keyboard shortcut. **Ctrl+K** opens the command palette: type what you want to do.
- **Help > Quick intro** and **Help > Full tour** teach by doing.
- **Help > Open log folder** shows where the app's log is, for a bug report.
- More: [bspicesim.com](https://bspicesim.com).
