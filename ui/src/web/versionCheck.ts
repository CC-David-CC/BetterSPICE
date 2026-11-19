// The web app's update check, as plain functions with no imports (the node tests load this file as it is).
// The deploy script (scripts/web/deploy-app.sh) writes /version.json next to the app: {version, commit, date, notes}.
// The build knows its own version and commit from VITE_BS_VERSION / VITE_BS_COMMIT (set by the same script); a build
// made without them (a dev or test build) takes the first /version.json it reads as its own.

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
