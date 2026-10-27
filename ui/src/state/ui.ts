// UI state owned by the ui-shell agent: view mode, dialogs, menus, panels, activity log, agent presence.
import { signal, computed, effect } from '@preact/signals';

export type ViewMode = 'schematic' | 'analysis' | 'split';
export type DialogId = 'examples' | 'palette' | 'wizard' | 'simsetup' | 'about' | 'shortcuts' | 'model' | 'import' | 'export' | null;
export type ScopeTab = 'scope' | 'bode' | 'fft';
export type SidePanel = 'inspector' | 'diagnostics' | 'activity';
export type Author = 'user' | `ai:${string}`;

export interface ActivityEntry {
  id: number;
  time: number; // epoch ms
  author: Author;
  summary: string;
  partIds: string[];
}

export interface AgentPresence {
  name: string;
  action: string;
}

export const viewMode = signal<ViewMode>('schematic');
export const dialog = signal<DialogId>(null);
export const openMenu = signal<string | null>(null);
export const scopeTab = signal<ScopeTab>('scope');
export const sidePanel = signal<SidePanel>('inspector');
// Theme and voltage colours are remembered per viewer (localStorage `bs.view`); automated runs (puppeteer, ?e2e) start
// from the defaults every time so one test's choice cannot leak into the next.
const VIEW_KEY = 'bs.view';
const automated = typeof navigator !== 'undefined' && (navigator.webdriver || (typeof location !== 'undefined' && /[?&]e2e/.test(location.search)));
function savedView(): { theme?: string; vcolor?: string } {
  if (automated) return {};
  try { return JSON.parse(localStorage.getItem(VIEW_KEY) || '{}') || {}; } catch { return {}; }
}
const view0 = savedView();
export const theme = signal<'dark' | 'light'>(view0.theme === 'light' ? 'light' : 'dark');
export const voltageColours = signal<'standard' | 'design'>(view0.vcolor === 'design' ? 'design' : 'standard');
if (!automated) effect(() => {
  const v = JSON.stringify({ theme: theme.value, vcolor: voltageColours.value });
  try { localStorage.setItem(VIEW_KEY, v); } catch { /* storage blocked: the choice lasts for this session */ }
});
/** Panes the user hid (View > Hide library / inspector / dock), remembered per viewer like the theme. */
export type Pane = 'lib' | 'side' | 'dock';
const PANES_KEY = 'bs.panes';
function savedPanes(): Pane[] {
  if (automated) return [];
  try { const v = JSON.parse(localStorage.getItem(PANES_KEY) || '[]'); return Array.isArray(v) ? v.filter((p): p is Pane => ['lib', 'side', 'dock'].includes(p)) : []; } catch { return []; }
}
export const hiddenPanes = signal<Pane[]>(savedPanes());
if (!automated) effect(() => { const v = JSON.stringify(hiddenPanes.value); try { localStorage.setItem(PANES_KEY, v); } catch { /* session only */ } });
export function togglePane(p: Pane) {
  const h = hiddenPanes.peek();
  hiddenPanes.value = h.includes(p) ? h.filter(x => x !== p) : [...h, p];
  requestAnimationFrame(() => window.dispatchEvent(new Event('resize'))); // canvases and the toolbar re-measure
}
export const activeTool = signal<string>('select');
export const docTitle = signal('rectifier_ldo.bsc');
export const docSaved = signal(true);

/** Last edit author per part id; drives the AI badge in the inspector. */
export const lastAuthor = signal<Record<string, Author>>({});

export const activity = signal<ActivityEntry[]>([]);
export const agentPresence = signal<AgentPresence | null>(null);
export const followAI = signal(true);
/** Part ids highlighted by clicking an activity entry or diagnostic. */
export const highlight = signal<{ parts: string[]; points: [number, number][] }>({ parts: [], points: [] });

export const toast = signal<{ text: string; at: number } | null>(null);

let nextId = 1;
export function logActivity(author: Author, summary: string, partIds: string[] = []): ActivityEntry {
  const e: ActivityEntry = { id: nextId++, time: Date.now(), author, summary, partIds };
  const list = activity.value;
  activity.value = list.length >= 2000 ? [...list.slice(-1999), e] : [...list, e];
  if (partIds.length) {
    const la = { ...lastAuthor.value };
    for (const p of partIds) la[p] = author;
    lastAuthor.value = la;
  }
  return e;
}

/** Show a toast for `ms` (default 2.4 s; failures and warnings pass longer so they are read, not missed). */
export function showToast(text: string, ms = 2400) {
  // long messages (failures with their reason) stay long enough to read: about 45 ms per character, up to 10 s
  ms = Math.max(ms, Math.min(10000, 1000 + text.length * 45));
  toast.value = { text, at: Date.now() };
  const at = toast.value.at;
  setTimeout(() => { if (toast.value?.at === at) toast.value = null; }, ms);
}

export function openDialog(d: DialogId) { openMenu.value = null; dialog.value = d; }
export function closeDialog() { dialog.value = null; }

export const isAIActing = computed(() => agentPresence.value !== null);

/**
 * Epoch ms until which AI ops must be rejected (set by Take over). The agent bridge reads it with isAIBlocked()
 * and answers every AI op with the error "user took over" while it is in the future.
 */
export const aiBlockedUntil = signal(0);
export const TAKE_OVER_MS = 10_000;
export function isAIBlocked(now = Date.now()) { return now < aiBlockedUntil.peek(); }

export function takeOver() {
  const p = agentPresence.value;
  agentPresence.value = null;
  followAI.value = false;
  aiBlockedUntil.value = Date.now() + TAKE_OVER_MS;
  logActivity('user', p ? `Took over from ${p.name}; AI edits are blocked for 10 s` : 'Took over; AI edits are blocked for 10 s');
}

// ---------- Console (ctrl block log() output and script errors) ----------
export interface ConsoleEntry { id: number; time: number; simTime?: number; part: string; level: 'log' | 'error'; text: string }
export const consoleLog = signal<ConsoleEntry[]>([]);
let consoleId = 1;
const CONSOLE_MAX = 5000;
let consoleQueue: ConsoleEntry[] = [];
export function pushConsole(part: string, text: string, level: 'log' | 'error' = 'log', simTime?: number) {
  // the lines of one frame land in one update (one copy of the list, one render), not one per line
  if (!consoleQueue.length) queueMicrotask(() => {
    const q = consoleQueue; consoleQueue = [];
    const l = consoleLog.peek();
    consoleLog.value = l.length + q.length > CONSOLE_MAX ? [...l, ...q].slice(-CONSOLE_MAX) : [...l, ...q];
  });
  consoleQueue.push({ id: consoleId++, time: Date.now(), simTime, part, level, text });
}
