// Text input for engineering values: shows "200 ms" when idle, accepts "200m", "0.2", "1u" while editing.
import { useRef, useState } from 'preact/hooks';
import { eng, parseEng } from './format';
import { showToast } from '@/state/ui';

interface Props { value: string; unit?: string; onChange: (v: string) => void; class?: string; label: string; id?: string; width?: number }

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function EngInput({ value, unit = '', onChange, class: cls = 'input', label, id, width }: Props) {
  const [edit, setEdit] = useState<string | null>(null);
  // Escape cancels: the blur it triggers must not commit the text typed so far
  const cancelled = useRef(false);
  const n = parseEng(value);
  const shown = edit ?? (isFinite(n) ? eng(n, unit, 4) : value);
  const bad = edit !== null && edit.trim() !== '' && !isFinite(parseEng(edit));
  return (
    <input id={id} class={cls + (bad ? ' bad' : '')} aria-label={label} value={shown} spellcheck={false} style={width ? { width: `${width}px` } : undefined}
      onFocus={e => { cancelled.current = false; setEdit(value); (e.currentTarget as HTMLInputElement).select(); }}
      onInput={e => setEdit((e.currentTarget as HTMLInputElement).value)}
      onBlur={() => {
        const text = edit;
        setEdit(null);
        if (cancelled.current) { cancelled.current = false; return; }
        // text that is not a number is not applied: say so instead of silently putting the old value back
        if (text !== null && text !== value && text.trim() !== '' && !isFinite(parseEng(text))) { showToast(`${label}: "${text.trim()}" is not a value (try 4.7k, 100n, 2.2u); kept ${isFinite(n) ? eng(n, unit, 4) : value}.`, 5000); return; }
        // commit only a real change: focusing a field and leaving it must not add an undo step
        if (text !== null && isFinite(parseEng(text)) && parseEng(text) !== parseEng(value)) onChange(text.replace(/\s+/g, '').replace(new RegExp(escapeRe(unit) + '$'), ''));
      }}
      onKeyDown={e => { if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur(); if (e.key === 'Escape') { cancelled.current = true; setEdit(null); (e.currentTarget as HTMLInputElement).blur(); } e.stopPropagation(); }} />
  );
}
