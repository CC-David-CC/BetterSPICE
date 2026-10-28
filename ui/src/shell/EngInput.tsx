// Text input for engineering values: shows "200 ms" when idle, accepts "200m", "0.2", "1u" while editing.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { eng, parseEng } from './format';
import { parseValue } from '@/editor/inline';
import { showToast } from '@/state/ui';

interface Props { value: string; unit?: string; onChange: (v: string) => void; class?: string; label: string; id?: string; width?: number }

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Esc is down right now (seen before any other key handler): a field unmounted by that key (its dialog closing) was
 *  cancelled, not left, so its text must not be committed. */
let escDown = false;
if (typeof window !== 'undefined') window.addEventListener('keydown', e => { if (e.key === 'Escape') { escDown = true; setTimeout(() => { escDown = false; }); } }, true);

export function EngInput({ value, unit = '', onChange, class: cls = 'input', label, id, width }: Props) {
  const [edit, setEditState] = useState<string | null>(null);
  // the text being typed, read synchronously: the unmount commit and a blur fired by the removal must not both apply it
  const editRef = useRef<string | null>(null);
  const setEdit = (t: string | null) => { editRef.current = t; setEditState(t); };
  // Escape cancels: the blur it triggers must not commit the text typed so far
  const cancelled = useRef(false);
  // focus selects the whole value, so typing replaces it: selected after the edit text renders (selecting in onFocus
  // was lost when the value changed to the edit text) and kept through the mouseup of the click that focused it
  const inp = useRef<HTMLInputElement>(null);
  const selectAll = useRef(false), focusClick = useRef(false);
  useLayoutEffect(() => { if (selectAll.current && inp.current) { selectAll.current = false; inp.current.select(); } });
  const props = useRef({ value, unit, onChange, label });
  props.current = { value, unit, onChange, label };
  const n = parseEng(value);
  const shown = edit ?? (isFinite(n) ? eng(n, unit, 4) : value);
  const bad = edit !== null && edit.trim() !== '' && !isFinite(parseValue(edit, unit));
  const commit = (text: string | null) => {
    const { value, unit, onChange, label } = props.current;
    const n = parseEng(value);
    // text that is not a number is not applied: say so instead of silently putting the old value back
    if (text !== null && text !== value && text.trim() !== '' && !isFinite(parseValue(text, unit))) { showToast(`${label}: "${text.trim()}" is not a value (try 4.7k, 100n, 2.2u); kept ${isFinite(n) ? eng(n, unit, 4) : value}.`, 5000); return; }
    // commit only a real change: focusing a field and leaving it must not add an undo step
    if (text !== null && isFinite(parseValue(text, unit)) && parseEng(text) !== parseEng(value)) onChange(text.replace(/\s+/g, '').replace(new RegExp(escapeRe(unit) + '$'), ''));
  };
  // unmounted while typing (the inspector switched to another part): the text still belongs to the part it was typed for
  useEffect(() => () => { const t = editRef.current; editRef.current = null; if (t !== null && !cancelled.current && !escDown) commit(t); }, []);
  return (
    <input ref={inp} id={id} class={cls + (bad ? ' bad' : '')} aria-label={label} value={shown} spellcheck={false} style={width ? { width: `${width}px` } : undefined}
      onFocus={e => { cancelled.current = false; selectAll.current = true; focusClick.current = true; setEdit(value); (e.currentTarget as HTMLInputElement).select(); }}
      onMouseUp={e => { if (focusClick.current) { focusClick.current = false; e.preventDefault(); } }}
      onInput={e => { focusClick.current = false; setEdit((e.currentTarget as HTMLInputElement).value); }}
      onBlur={() => {
        const text = editRef.current;
        setEdit(null);
        if (cancelled.current) { cancelled.current = false; return; }
        commit(text);
      }}
      onKeyDown={e => { focusClick.current = false; if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur(); if (e.key === 'Escape') { cancelled.current = true; setEdit(null); (e.currentTarget as HTMLInputElement).blur(); } e.stopPropagation(); }} />
  );
}
