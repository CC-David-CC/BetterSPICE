// The web app's update check, as plain functions with no imports (the node tests load this file as it is).
// The deploy script (scripts/web/deploy-app.sh) writes /version.json next to the app: {version, commit, date, notes}.
// The build knows its own version and commit from VITE_BS_VERSION / VITE_BS_COMMIT (set by the same script); a build
// made without them (a dev or test build) takes the first /version.json it reads as its own.
// isLoadFailure tells a file of the build that is gone from an error of the code, for the vite:preloadError event.

export interface VersionInfo { version: string; commit: string; date: string; notes: string }

/** The text of /version.json as a VersionInfo, or null when it is not one (a dev server answers any path with its own index page). */
export function parseVersionInfo(text: string): VersionInfo | null {
  let o: unknown;
  try { o = JSON.parse(text); } catch { return null; }
  const v = o as Partial<Record<keyof VersionInfo, unknown>> | null;
  if (!v || typeof v !== 'object' || typeof v.version !== 'string' || !/^\d+\.\d+\.\d+/.test(v.version)) return null;
  const s = (x: unknown) => (typeof x === 'string' ? x : '');
  return { version: v.version, commit: s(v.commit), date: s(v.date), notes: /^https:\/\/(www\.)?bspicesim\.com\//.test(s(v.notes)) ? s(v.notes) : '' };
}

/** The server has a different build than the one this page is running. A commit is compared when both sides have one
 *  (a fix released under the same version number is a new build); otherwise the version number is. */
export function isOutdated(own: { version: string; commit: string }, remote: { version: string; commit: string }): boolean {
  if (own.commit && remote.commit) return own.commit !== remote.commit || own.version !== remote.version;
  return own.version !== remote.version;
}

/** The payload of a vite:preloadError event is a file of the build that did not load (after a deploy replaced the
 *  files, a chunk or a stylesheet this tab still names is gone). Two kinds:
 *  - a chunk: import() rejects with a TypeError in the browser's own words. Chrome 158 says "Failed to fetch dynamically
 *    imported module: <url>" and Firefox 162 "error loading dynamically imported module: <url>", measured for a 404, a
 *    page served in place of the script and a chunk whose own import is missing. Safari (WebKit's texts, not measured)
 *    says "Importing a module script failed." or "'text/html' is not a valid JavaScript MIME type.".
 *  - a stylesheet: Vite's preload helper rejects with Error("Unable to preload CSS for <url>").
 *  Anything else is an error of the code: Vite moves the callback of `import(x).then(m => m.f())` into its preload
 *  helper, so an error thrown by f reaches the event too, and it belongs to the caller. */
export function isLoadFailure(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  if (e instanceof TypeError) return /dynamically imported module|^Importing a module script failed|is not a valid JavaScript MIME type/.test(e.message);
  return e.message.startsWith('Unable to preload CSS for ');
}
