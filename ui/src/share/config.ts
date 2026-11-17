// The one setting for where shared circuits open: the address of the hosted viewer (the dist-viewer folder from
// `npm run build:viewer`, on any static web host). Links are this address plus `#c=<circuit>`.
// The default is the viewer on the BetterSPICE website. Another address can be set in one of these ways, strongest first:
//   1. localStorage key "bs.viewerUrl" (a person's own copy of the viewer, or a test)
//   2. VITE_VIEWER_URL at build time (e.g. VITE_VIEWER_URL=https://example.org/view npm run build)
//   3. DEFAULT_VIEWER_URL below
import { normalizeViewerUrl } from './codec';
export const DEFAULT_VIEWER_URL = 'https://bspicesim.com/view/';

export function viewerBaseUrl(): string {
  let v = '';
  try { v = (typeof localStorage !== 'undefined' && localStorage.getItem('bs.viewerUrl')) || ''; } catch { /* storage blocked */ }
  if (!v) v = (import.meta.env?.VITE_VIEWER_URL as string | undefined) || '';
  return normalizeViewerUrl(v || DEFAULT_VIEWER_URL);
}
