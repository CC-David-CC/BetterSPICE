# Faust tab (`ui/src/panels/faust/`)

The Faust tab of the bottom dock plays the program of File > Export Faust. The dialog's Listen button hands the
program over, and the tab shows up beside Console and Diagnostics. Play compiles the program in the app, checks it
offline for one second, then plays it with a test signal. The signal is a sine, a logarithmic sweep, noise or
impulses, at a peak level in volts. The tab sets which inputs get the signal, which outputs go to the left and right
channels, the monitor level in dB per volt and the program's sliders, and shows the peak of the outputs in volts.
Close stops the sound and releases the audio device. The state and the audio are `../../state/faust.ts` and
`../../faust/`. The plan is phase 1 of [proposals/faust-web/PROPOSAL.md](../../../../proposals/faust-web/PROPOSAL.md).

## Files

| File | What it does |
|---|---|
| `FaustPanel.tsx` | The Faust tab: Play and Stop, signal, levels, routing, monitor, sliders and meters. |
