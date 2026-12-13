# Faust tab (`ui/src/panels/faust/`)

The Faust tab of the bottom dock plays the program of File > Export Faust. The dialog's Listen button hands the
program over, and the tab shows up beside Console and Diagnostics. Play compiles the program in the app, checks it
offline for one second, then plays it with a test signal. The signal is a sine, a logarithmic sweep, noise or
impulses, at a peak level in volts, an audio file played in a loop, its full scale in volts, or the circuit's own
input sources in a loop. The tab sets which inputs get the signal, which outputs go to the left and right channels, the monitor level in dB per volt and the program's sliders, and shows the peak of the outputs in volts.
While the tab follows the circuit tab Listen came from, the schematic stays in the loop. A pot turned in the
circuit turns the slider, and a slider moved in the tab writes the part, one undo step per drag. Any other change of
the circuit, or Listen again with other options, swaps in the new program while the sound goes on. Render runs the
program offline on the circuit's own sources and draws it against the export's model and the transient analysis.
Save WAV saves the program's outputs on the tab's input. Close stops the sound and releases the audio device. The state and the audio are `../../state/faust.ts` and
`../../faust/`. The plan is phases 1 to 3 of [proposals/faust-web/PROPOSAL.md](../../../../proposals/faust-web/PROPOSAL.md).

## Files

| File | What it does |
|---|---|
| `FaustPanel.tsx` | The Faust tab: Play and Stop, signal, audio file, the circuit's sources or a live input (its input and channel, the latency, a warning about feedback, the input's peak), levels, routing, monitor, sliders linked to the circuit, meters, Render and Save WAV. |
| `FaustScope.tsx` | The Render: the program, the export's Rust model and the transient analysis on one time axis, and their relative RMS differences. |
