# Share links (`ui/src/share/`)

Turns a circuit into a link and back. `codec.ts` converts the `.bsc` JSON to a short text for a URL fragment (`#c=...`, base64url of a CRC-32 and the deflated JSON) and reads it back. It touches no page and no server. `share.ts` makes a share link and an Interactive HTML file from the open circuit, with child sheets inside. `config.ts` holds the address of the hosted viewer that links open in. `vendor.ts` finds the parts that use vendor models the viewer cannot bring along, so the share dialog and the viewer can warn. Callers: `panels/share/ShareDialog.tsx` and the viewer (`viewer/load.ts`). Test: `ui/tests/share-codec.test.mjs`.

## Files

| File | What it does |
|---|---|
| `codec.ts` | The share-link codec: circuit JSON to URL text and back. |
| `config.ts` | The address of the hosted viewer that shared circuits open in. |
| `share.ts` | Makes a share link and an Interactive HTML file from the open circuit. |
| `vendor.ts` | Finds parts that use vendor models the viewer cannot carry. |
