# Global styles (`ui/src/styles/`)

The global style sheets. `tokens.css` holds the design tokens (colours, radii, fonts) and every colour in the UI comes from it. `base.css` styles base elements and the shared dialog and button classes. `shell.css` styles the app frame and `panels.css` the panels and dialogs. `main.tsx` imports `tokens.css` and `shell/App.tsx` imports the other three. Component folders keep their own small `.css` files beside the code and use the same tokens.

## Files

| File | What it does |
|---|---|
| `base.css` | Base element styles and shared dialog, button, input and pill classes. |
| `panels.css` | Styles of the library, inspector, measurements, dock lists, analysis view and dialogs. |
| `shell.css` | Styles of the app frame: menu bar, toolbar, library, canvas, side panel, scope and status bar. |
| `tokens.css` | The design tokens: colours for both themes, radii and fonts. |
