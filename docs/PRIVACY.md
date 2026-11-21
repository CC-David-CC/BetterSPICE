# Privacy

BetterSPICE does not collect usage data, has no accounts, and sends nothing about you or your circuits anywhere on its own.
This page says what does leave your computer, so you can check it.

## The desktop app

The only thing the desktop app sends by itself is the **update check**.

- **What it does.** At most once a day (the time and result of the last check are kept in the settings folder; a start
  inside that day makes no request, and a failed check is tried again after an hour), the app reads
  `https://bspicesim.com/update/latest.json` and its signature file: a small signed file that names the newest version. The
  signature is checked against the key in the app. Only if that site cannot answer does it ask the project's GitHub release list
  (`api.github.com`). Help > Check for updates always asks when you choose it.
- **What each request contains.** An ordinary HTTPS GET with the program name `BetterSPICE-Update` (no version number, no
  system name, no identifier) and the standard `Accept` header; the GitHub request adds GitHub's API-version header. No
  token is sent to bspicesim.com. The GitHub request is anonymous unless you yourself put an access token in the app's
  `update.json`. No circuit, file name, setting or part of your library is in any of them. The server you ask sees what
  every web server sees: your IP address and the time.
- **How to turn it off.** Help > Check for updates automatically (also on the first-run Welcome card, and in the Updates
  dialog). With it off the app never makes the daily check by itself; Help > Check for updates still asks when you choose it.
- **Updates you install** are downloaded from the project's GitHub releases and checked against a signature before use.
- **Help > BetterSPICE website** and **Help > Report a problem > Open the issue page** open your own web browser on the
  project's website or its GitHub issue page. Nothing is sent until you press Submit there.

Everything else stays on your PC: circuits, settings, the model library, the log (`betterspice.log` in the settings
folder; Help > Open log folder shows it). The agent and MCP interface listens on `127.0.0.1` only and needs a token that
stays on this PC.

## Report a problem

Help > Report a problem shows the text it would copy: the version, system, engine and WebView versions, graphics and memory
information, how many parts the open circuit has, and the last 200 lines of the log. **No circuit content is included**
unless you tick "Add the open circuit's part list". You see all of it before anything is copied. BetterSPICE sends nothing:
you paste it into an issue yourself, or open the issue page, where the text is filled in and you press Submit.

## The web app (app.bspicesim.com)

- **Your circuits stay in your browser.** Simulation runs in the page (WebAssembly). Autosave, recent files, settings and
  your own models are kept in this browser's local storage and IndexedDB, on your device. Clearing site data removes them.
- **Long share links** hold the whole circuit after the `#` in the address. A browser never sends the part after `#` to any
  server.
- **Short share links** (the Share dialog) store the compressed circuit on the project's Cloudflare Worker, in a D1 database:
  the circuit text, a random 8-character id and the creation time. To limit abuse, the Worker counts links per day against a
  one-way hash of your IP address mixed with a secret salt and the date; the address itself is not stored, and those counters
  are deleted after the day. A short link expires after one year and is then deleted. Anyone who has the link can open it, so
  do not share a circuit you want private as a short link.
- **Deleting a short link.** Each new short link comes with its own random delete key. Only the browser that made the link
  gets it: it is kept in that browser's local storage, and the Worker stores only a one-way hash of it. To delete a link,
  open File > Share link in the same browser, open **Your short links**, and press **Delete** next to it. The circuit text and
  the link are then removed from the database, and the link no longer opens. A copy Cloudflare cached at another location may
  still open for up to a day. Clearing the site's data in your browser loses the keys: those links can then no longer be
  deleted from the app and stay until they expire. Links made before deleting was possible (before version 1.0.0) have no
  key: ask in an issue on GitHub if one of them must go sooner.
- **Connect Claude** (Help menu, optional) pairs one browser tab with an AI assistant you choose. While paired, the assistant's
  tool calls pass through the project's Worker to your tab, and circuit data they read or write travels the same way. It
  starts only when you pair a tab and ends when you close the tab or unpair.
- **Analytics.** The site uses **Cloudflare Web Analytics**, which counts page views and performance without cookies and
  without following people across sites. Cloudflare sees what any host sees (IP address, browser, page).
- **Hosting.** Cloudflare serves the pages and processes the requests above.

## Websites and mirrors

`bspicesim.com` is static pages with the same Cloudflare Web Analytics. The source is on GitHub, which has its own privacy
policy for anything you do there (issues, downloads).

## Changes

This page is versioned with the app. A change to what leaves your PC would be listed in the release notes.
