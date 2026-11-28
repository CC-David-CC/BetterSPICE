# Timing and resonance helpers (`ui/src/calc/adv/timing/`)

Helpers shared by the five timing and resonance Advanced views (`../timer555/`, `../tau/`, `../lc/`, `../crystal/`, `../reactance/`). Pure math sits in `common.ts`, view pieces in `parts.tsx`, and the placed tolerance run in `tolrun.ts`.

## Files

| File | What it does |
|---|---|
| `common.ts` | Shared pure helpers: standard series, capacitor dielectric models and related math. |
| `parts.tsx` | Budget bars, the Verify in simulation table, a state-bound number field and check-row conversion. |
| `timing.css` | Styles of these shared pieces. |
| `tolrun.ts` | Placed tolerance runs: the circuit with `tol` on its parts, the base analysis saved with it, and the Tolerance analysis opened. |
