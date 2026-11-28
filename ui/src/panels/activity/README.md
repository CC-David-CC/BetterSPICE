# Activity panel (`ui/src/panels/activity/`)

The Activity tab of the bottom dock (`../scope/Dock.tsx`). It lists every edit and run from the activity log in `../../state/ui.ts` with its author (`user` or `ai:<name>`), time and summary. A click selects the parts the entry names.

## Files

| File | What it does |
|---|---|
| `Activity.tsx` | The `Activity` component: the list of log entries. |
