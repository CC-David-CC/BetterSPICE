# Model licence ledger

`sources.json` lists every source of the model catalog (`ui/public/catalog/models-*.json`) with the licence status that decides what the hosted web app (`npm run build:web`, https://app.bspicesim.com) may publish. The desktop app and the Model library packages are not affected by it.

## What is a source

The catalog entry's `source` field and the top folder of its `file` give the key:

| catalog `source` | ledger `source` | example |
|---|---|---|
| `raw` | the top folder of `file` | `murata`, `gh-FOSSEE-eSim` |
| `rawfix` | `rawfix/<top folder>` | `rawfix/cat` |
| `kicad`, `ltspice` | the origin itself | `kicad` |

## Fields

| field | meaning |
|---|---|
| `source`, `origin` | the key above, and the catalog `source` value |
| `models` | models of this source in the catalog of the main working tree when the ledger was written; `models_in_committed_catalog` is the same for the catalog committed then; `encrypted_models` are Cadence-encrypted entries (the web build drops those whatever the status) |
| `status` | `allowed`, `not-allowed` or `unknown` |
| `licence` | what the licence is, in a few words |
| `evidence` | the file (path relative to the repository root, under `library/raw/`, and the line) or the report that was read to reach the status |
| `allow_prefixes` | optional, only for `allowed`: only files whose path inside the source folder starts with one of these are allowed |
| `exclude_prefixes` | optional, only for `allowed`: files whose path inside the source folder starts with one of these are not allowed |
| `notice` | the attribution or notice duty that the web build's notices page must honour (copyleft and attribution licences) |

## Rules

* `allowed` needs a licence that permits redistribution (MIT, BSD, Apache-2.0, GPL, LGPL, CC0, CC-BY, public domain) read from the files themselves, and model files that the repository author made or that carry the same open licence. A repository licence file does not cover third-party maker models copied into the repository: such a source stays `unknown` or becomes `not-allowed` (or is `allowed` with `allow_prefixes` / `exclude_prefixes` for the part that is the author's own).
* `not-allowed` is for sources whose files say all rights reserved, nontransferable, confidential or restricted.
* `unknown` is the default and counts as not allowed. When in doubt, a source is not allowed.
* The ledger is a record of what was read, not legal advice.

## How the web build uses it

`ui/vite.config.ts` (mode `web`) reads this file and writes `ui/dist-web/catalog/` with only the models of `allowed` sources (and no encrypted model). A catalog source that is missing from the ledger is treated as `unknown`. The build prints how many models of each status it dropped, and lists sources that the ledger does not know.

## Changing a status

1. Edit the entry in `sources.json`: set `status`, fill `licence` and `evidence` (the licence file and line, or the vendor's terms page and the date, or the vendor's written permission and its date). A vendor's written permission flips a source to `allowed`; keep the letter (or a reference to where it is kept) as the evidence.
2. For a copyleft or attribution licence write the duty in `notice`.
3. Run `node library/licenses/refresh-counts.mjs [catalog dir]` to update the counts and to add new catalog sources as `unknown`.
4. Rebuild: `cd ui && npm run build:web`. The notices page of the web build (`/notices.html`) lists every `allowed` source with its licence and notice.
