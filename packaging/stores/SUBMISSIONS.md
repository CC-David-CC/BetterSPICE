# Submitting BetterSPICE 1.1.0 to the stores and MCP registries

Status 10 Dec 2026 (owner: "all ready ones"): winget pull request opened (https://github.com/microsoft/winget-pkgs/pull/502085, the CLA bot asks the owner once); Homebrew tap live (https://github.com/arwidcool/homebrew-betterspice); MCP Registry validated by `mcp-publisher validate` and waiting on the owner's GitHub device sign-in; Smithery needs the owner's sign-in at smithery.ai. Snap, Flathub and homebrew-cask: not submitted (reasons below). Every account stays the owner's. All hashes are from the GitHub release `betterspice-v1.1.0` (SHA256SUMS.txt); the Windows setup was also downloaded and hashed on this PC and matches.

Text rule for every listing: the browser app is never offered without saying that vendor models need the desktop app. Contact info@bspicesim.com, homepage https://bspicesim.com, publisher BetterSPICE, author Arwid.

## Recommended order (most reach for least effort first)

1. MCP Registry (official), 20 minutes, one GitHub login. It also feeds PulseMCP and others.
2. winget, 30 minutes, one pull request; ready now.
3. Homebrew tap `arwidcool/homebrew-betterspice`, 20 minutes, one new GitHub repository; works the day it exists.
4. Smithery (URL form), 10 minutes, a web form.
5. Glama claim, then awesome-mcp-servers pull request, then mcp.so form.
6. Snap Store, about half a day: build and test on a machine with snapcraft, one store registration, a review of the plug list.
7. Official homebrew-cask: not now (see below).
8. Flathub: not now (see below).

## Licence findings

The Commons Clause is not an OSI-approved licence, so some stores treat BetterSPICE as a restricted licence. What each store says:

| Store | Finding |
|---|---|
| winget | No licence requirement beyond the `License` text. Accepted. |
| Homebrew third-party tap | No rules; it is the owner's own repository. Accepted. |
| homebrew/cask (official) | Its acceptable-casks page has no licence rule, but it asks for a notable app and a build that passes Gatekeeper. The 1.1.0 macOS build is not notarized (docs/INSTALL.md describes the Gatekeeper steps), and the cask here removes the quarantine flag in a `postflight`, which the official repository does not allow. The repository has 613 stars and 56 forks (9 Dec 2026), above the usual notability figure. It would be refused until the app is signed and notarized; so: own tap. |
| Flathub | Content must be legally redistributable (it is) and the licence must be declared and match the source; the page has no OSI rule and tells projects with a restricted licence to follow the usual conventions of Flathub. So the licence alone is probably not the refusal reason; the refusals are in the Flathub section below. |
| Snap Store | Accepts any licence for a store entry. The `license:` field must be an SPDX expression; `LicenseRef-Commons-Clause-1.0` may be rejected by snapcraft. Fallback: `license: Proprietary` is wrong for this software, so put `AGPL-3.0-only` in the field and the Commons Clause sentence in `description` (already there). Decide at the first `snapcraft` run. |
| MCP Registry, Smithery, Glama, PulseMCP, mcp.so | No licence rule that excludes it. |

GitHub shows the licence as "Other" (NOASSERTION) because of the Commons Clause text; stores that read it from GitHub will show "Other".

## 1. MCP Registry (registry.modelcontextprotocol.io)

Files: `mcp-registry/server.json`. Validated against https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json with Python jsonschema: 0 errors. The description is 92 characters (the schema limit is 100), and it carries the vendor-model warning.

Name: `io.github.arwidcool/betterspice`. GitHub login proves the namespace; the account that publishes must be `arwidcool` itself (a user namespace, not an organisation: `mcp-publisher login github` cannot publish to an organisation namespace). Alternative `com.bspicesim/betterspice` needs a DNS TXT record on the apex of bspicesim.com or an HTTP file.

What it lists: only the remote `https://app.bspicesim.com/mcp` (Streamable HTTP). The registry wants a package on npm, PyPI, NuGet or a container image (OCI), or a `.mcpb` bundle with its SHA-256, to list a local stdio server such as `bspice mcp`. None exists. Making one means: a `.mcpb` bundle (manifest.json plus the `bspice` binary) per platform, uploaded to the GitHub release, with `fileSha256` in a `packages` entry; or an npm wrapper package that downloads `bspice` (needs an npm account). Not done, because it needs a release asset and an account. The remote entry is enough to be listed.

Steps (owner):
1. Install `mcp-publisher` (from the registry's GitHub releases).
2. In `packaging/stores/mcp-registry`: `mcp-publisher login github` (device code in the browser, signed in as arwidcool).
3. `mcp-publisher publish`.
4. Check: https://registry.modelcontextprotocol.io/v0/servers?search=betterspice.
Not checked here: the registry's own server-side checks (it fetches nothing from the remote at publish time as far as the docs say).

## 2. winget

Files: `winget/1.1.0/` (version, installer, defaultLocale; manifest schema 1.10.0), package id `BetterSPICE.BetterSPICE`. Installer type `nullsoft` (the Tauri NSIS setup), `Scope: user` (the setup installs for the current user), silent switch `/S`. It is the small Windows-Setup.exe, not the 1.1 GB Full setup (models are separate). The description names the Full installer for models.

Validated: `winget validate --manifest packaging/stores/winget/1.1.0` prints "Manifest validation succeeded." (winget v1.30). Not run: `winget install --manifest`: it needs `winget settings --enable LocalManifestFiles` (administrator rights), and it would install over the owner's installed BetterSPICE; skipped.
Open points: the setup is unsigned, so Microsoft's pipeline (Defender scan, sometimes a SmartScreen reputation check) may hold or reject it; no `ProductCode` / `AppsAndFeaturesEntries` was added because the uninstall entry name could not be read here (no installed copy found in the current user's registry); the owner or reviewer can add it after a test install in a VM.

Steps (owner): GitHub account arwidcool. Easiest: `wingetcreate submit` is not needed. Fork https://github.com/microsoft/winget-pkgs, copy the folder to `manifests/b/BetterSPICE/BetterSPICE/1.1.0/`, open a pull request. Title: `New package: BetterSPICE.BetterSPICE version 1.1.0`. Body: "BetterSPICE is a free, open source SPICE circuit simulator that runs while you draw (AGPL v3.0 with the Commons Clause). Installer is the NSIS setup from the official GitHub release, SHA-256 from the release's SHA256SUMS.txt, silent switch /S, per-user install. Homepage https://bspicesim.com". The CLA bot asks the owner to sign once. For later releases, `wingetcreate update BetterSPICE.BetterSPICE --version X.Y.Z --urls <setup url> --submit`.

## 3. Homebrew tap

Files: `homebrew/homebrew-betterspice/` (`Casks/betterspice.rb`, README). It installs the DMG from the release (sha256 bd734fa3...), the app and the `bspice` command (binary from `Contents/MacOS/bspice`, found in the release's .app.tar.gz), Apple Silicon only, macOS 11 or later (the manual's stated minimum), removes the quarantine flag because the build is not notarized.
Checked here: the file list of the .app (`Contents/MacOS/betterspice` and `bspice` exist), the SHA-256 against SHA256SUMS.txt. Ruby is not installed on this PC or in WSL, so no syntax check was possible; the file was reviewed by hand only.
To check on a Mac: `brew tap-new arwidcool/betterspice`, copy the cask in, `brew style --fix arwidcool/betterspice/betterspice`, `brew audit --cask --online arwidcool/betterspice/betterspice`, `brew install --cask arwidcool/betterspice/betterspice`, start the app and run `bspice --version`, `brew uninstall --zap`. The `zap` paths are guesses from the bundle identifier `app.betterspice.desktop` and need a look at a real Mac. `brew livecheck` must see 1.1.0 from the tag `betterspice-v1.1.0`.
Steps (owner): create the public repository `arwidcool/homebrew-betterspice` (the name must start with `homebrew-`), push the folder contents, then users run `brew tap arwidcool/betterspice && brew install --cask betterspice`. The official homebrew-cask is not an option until the app is signed and notarized.

## 4. Smithery

Recommended: the URL form. Sign in at https://smithery.ai with GitHub, "New server", enter `https://app.bspicesim.com/mcp`, name BetterSPICE, description from `mcp-directories/entries.md` (it carries the vendor-model note). The connector needs an OAuth sign-in (Claude's), so Smithery's scan may show it as "requires authentication". `smithery/smithery.yaml` is the file for the stdio form (`bspice mcp`); Smithery would have to build a container that contains `bspice`, which the repository does not have, so it is a fallback. I could not read Smithery's current publishing docs (their old doc URLs return 404), so the field names in that file follow older public examples and are unchecked.

## 5. Other MCP directories

Text in `mcp-directories/entries.md`: Glama (claim the auto-indexed listing; needed for the next item), awesome-mcp-servers (pull request needs a Glama backlink; line drafted), PulseMCP (picks up the official registry entry), mcp.so (form). These need the owner's GitHub / Glama accounts.

## 6. Snap

Files: `snap/snap/snapcraft.yaml` (core24, strict, repackages the release .deb with its SHA-256 as `source-checksum`, so no Rust/npm build; apps `betterspice` and `bspice`). Parsed as YAML only; snapcraft is not installed here (not in WSL either), so it was not built.
What the build needs: Ubuntu 24.04 or snapcraft with LXD or Multipass, `snapcraft` (about 5 GB free), internet to fetch the .deb (97 MB) and the Ubuntu packages. Then test `snap install --dangerous`, start the app, open a .bsc, run `betterspice.bspice --version`. Open risks: WebKitGTK inside strict confinement (the yaml turns off WebKit's own sandbox, which the snap sandbox replaces; a reviewer may question it), whether the app finds `libngspice.so` and its files under `$SNAP`, the `unity7`/`gsettings` plugs, and the `license:` expression (see licences). Store first publish needs `snapcraft register betterspice` (owner's Ubuntu One account), upload with `snapcraft upload --release=stable`, and a request for the `bspice` alias in the forum (manual approval).
The snap needs a store review only for the name and for special plugs; ordinary strict snaps publish on upload.

## 7. Flathub (not recommended now)

Files (reference only): `flathub/io.github.arwidcool.BetterSPICE.yaml`, `.metainfo.xml`, `.desktop`. Validated in WSL (Ubuntu 24.04): `appstreamcli validate --pedantic --no-net` passes, with the one pedantic hint `cid-contains-uppercase-letter` (normal for Flathub IDs); `desktop-file-validate` is clean; the manifest parses as YAML. The manifest does not build as written (see below).

Requirements checked against https://docs.flathub.org/docs/for-app-authors/requirements:
- Redistribution allowed and licence declared and matching source: met (metainfo uses `AGPL-3.0-only AND LicenseRef-Commons-Clause-1.0`).
- Build entirely from source, offline, dependencies declared: NOT met. It needs `cargo-sources.json` (flatpak-cargo-generator over Cargo.lock) and `node-sources.json` (flatpak-node-generator over ui/package-lock.json), the wasm32 target and a matching wasm-bindgen CLI, and ngspice built from source (the .deb ships a prebuilt libngspice.so; AppImage and .deb repackaging is not the Flathub way). A multi-hour job to get right.
- Application ID `io.github.arwidcool.BetterSPICE` (4 parts, matches the metainfo, desktop file and icon names): met. Tauri's identifier is `app.betterspice.desktop`, so the build must install the icon under the new name.
- MetaInfo with validation, desktop file, icon of at least 256 px (src-tauri/icons/icon.png, size not checked): validation met, icon to check.
- Meaningful development history, tagged releases, "very new apps are generally rejected": at risk; the repository was created 7 Nov 2026.
- Console software and minimal wrappers are refused: BetterSPICE is a full GUI app, fine.
- Generative AI: "Flathub manifests must not contain AI-generated or AI-assisted content", AI must not open the pull request or write its text. The files here were drafted by an AI assistant, so they must NOT be submitted. The owner (or a maintainer) has to write the manifest and the pull request text by hand; use these files only as a reference of what is needed.
- Permissions: `--share=network` and `--filesystem=xdg-documents` in the draft need a reason; portals should be used where they exist.
Verdict: refuse for now. A realistic path is a Flathub pull request after the build is vendored by hand, at the earliest when the app is some months old. Alternative: a self-hosted Flatpak repository (a `.flatpakrepo` and a bundle built from the release), which has no review but also no Flathub reach.

## What cannot be checked on this PC

- Ruby syntax and `brew audit` (no Ruby, no Mac).
- `winget install --manifest` (needs admin rights and would touch the installed app).
- `snapcraft` build (no snapcraft).
- Flathub build and `flatpak-builder-lint` (no flatpak toolchain, offline sources not generated).
- The registry's and Smithery's server-side checks, and Smithery's current docs.
