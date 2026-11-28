# Model library records (`library/`)

The vendor SPICE model files themselves are not in git. They come from the makers' sites and from open model
collections, are indexed into `ui/public/catalog/` by `tools/model-index`, and reach users as a separate model library
package. This folder holds the records about them that belong in the repository.

| Folder | What it holds |
|---|---|
| `licenses/` | `sources.json`, the licence status of every source of the catalog, which decides what the hosted web app may publish. The licence texts are in `licenses/texts/`, and `refresh-counts.mjs` updates the model counts per source. See [licenses/README.md](licenses/README.md). |
| `broken/` | The catalog entries that do not run in BetterSPICE after every fix was tried, retired from the library by `tools/model-index/retire.py`: `index.csv` and one JSON file per part kind in `broken/catalog/`. See [broken/README.md](broken/README.md). |

How models are read, converted, checked and placed is in [docs/MODELS.md](../docs/MODELS.md).
