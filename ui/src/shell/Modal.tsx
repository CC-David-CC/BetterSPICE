// Modal behaviour for every dialog the shell opens (App.tsx): focus moves into the dialog (its first field, else its
// primary button), Tab stays inside, Enter runs the primary action (the `.btn2.pri` or `[data-primary]` button), focus
// goes back where it was on close, and the dialog is marked aria-modal. Wrapped around the dialog components, so the
// dialogs themselves (some load lazily) need no changes.
import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';

const FOCUSABLE = 'input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';
const FIELD = 'input:not([type=hidden]):not([type=file]):not([type=checkbox]):not([type=radio]):not([disabled]), select:not([disabled]), textarea:not([disabled])';
const visible = (el: HTMLElement) => el.offsetParent !== null || el.getClientRects().length > 0;

export function Modal({ children }: { children: ComponentChildren }) {
  const ref = useRef<HTMLDivElement>(null);
  // read while rendering: the dialog's own effects (a search box taking focus) run before this component's
  const opener = useRef(typeof document !== 'undefined' ? document.activeElement as HTMLElement | null : null);
  useEffect(() => {
    const host = ref.current!;
    const before = opener.current;
    let dlg: HTMLElement | null = null;
    const find = () => host.querySelector<HTMLElement>('[role="dialog"]');
    // a lazy dialog appears after its code loads: take focus once it is there
    const init = () => {
      const d = find();
      if (!d || d === dlg) return;
      dlg = d;
      d.setAttribute('aria-modal', 'true');
      if (d.contains(document.activeElement)) return; // the dialog focused its own search box
      const f = [...d.querySelectorAll<HTMLElement>(FIELD)].find(visible) ?? d.querySelector<HTMLElement>('.btn2.pri:not(:disabled), [data-primary]:not(:disabled)');
      if (f) f.focus();
      else { d.tabIndex = -1; d.focus(); }
    };
    init();
    const mo = new MutationObserver(init);
    mo.observe(host, { childList: true, subtree: true });
    const onKey = (e: KeyboardEvent) => {
      const d = find();
      if (!d) return;
      if (e.key === 'Tab') {
        const list = [...d.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(visible);
        if (!list.length) { e.preventDefault(); return; }
        const i = list.indexOf(document.activeElement as HTMLElement);
        if (e.shiftKey && i <= 0) { e.preventDefault(); list[list.length - 1].focus(); }
        else if (!e.shiftKey && (i === -1 || i === list.length - 1)) { e.preventDefault(); list[0].focus(); }
        return;
      }
      if (e.key !== 'Enter' || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
      const t = e.target as HTMLElement;
      if (/^(TEXTAREA|BUTTON|SELECT|A)$/.test(t.tagName) || (t as HTMLInputElement).type === 'checkbox') return;
      // after the field's own Enter (a number field commits on it) and only when the dialog did not handle Enter itself
      setTimeout(() => {
        if (e.defaultPrevented || !d.isConnected) return;
        const p = d.querySelector<HTMLButtonElement>('[data-primary]:not(:disabled)') ?? [...d.querySelectorAll<HTMLButtonElement>('.btn2.pri:not(:disabled)')].find(visible);
        p?.click();
      });
    };
    host.addEventListener('keydown', onKey, true);
    return () => {
      mo.disconnect();
      host.removeEventListener('keydown', onKey, true);
      // focus back where it was (the canvas, a field), unless something else already took it
      const a = document.activeElement;
      if (a && a !== document.body && !host.contains(a)) return;
      const canvas = () => document.querySelector<HTMLElement>('.bs-editor canvas[tabindex]')?.focus({ preventScroll: true });
      if (before && before.isConnected && before !== document.body) before.focus({ preventScroll: true });
      else canvas();
      // the action may re-render what had focus (Run switches the view): the keys still go to the canvas
      requestAnimationFrame(() => { if (document.activeElement === document.body) canvas(); });
    };
  }, []);
  return <div ref={ref} style={{ display: 'contents' }}>{children}</div>;
}
