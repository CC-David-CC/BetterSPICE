# Active filter, Advanced view (`ui/src/calc/adv/filter/`)

The Advanced view of the filter calculator (`../../defs/filter.ts`): unity-gain Sallen-Key and multiple-feedback sections, low and high pass, Butterworth, Bessel and Chebyshev, with standard parts, the op-amp and the tolerance band. Tested by `ui/tests/calc-adv-analog.test.mjs`.

## Files

| File | What it does |
|---|---|
| `defaults.ts` | The view's state and defaults. |
| `model.ts` | Section design, response with standard parts and the op-amp, delay, step response and tolerance. |
| `place.ts` | Places the AC source and the sections left to right, each with its op-amp and parts. |
| `view.css` | Styles of the view. |
| `view.tsx` | The Advanced view. |
