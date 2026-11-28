# Share dialog (`ui/src/panels/share/`)

File > Share link. `ShareDialog.tsx` makes a link to the viewer that carries the circuit (nothing is uploaded) using `../../share/share.ts`, or an Interactive HTML file. In the web app it also lists the short links this browser made, each with Delete (`../../web/myLinks.ts`).

## Files

| File | What it does |
|---|---|
| `ShareDialog.tsx` | The share dialog and `exportHtmlWithToast`. |
| `share.css` | Styles of the dialog and the short link list. |
