// Text input for engineering values: shows "200 ms" when idle, accepts "200m", "0.2", "1u" while editing.
import { useState } from 'preact/hooks';
import { eng, parseEng } from './format';

interface Props { value: string; unit?: string; onChange: (v: string) => void; class?: string; label: string; id?: string; width?: number }

export function EngInput({ value, unit = '', onChange, class: cls = 'input', label, id, width }: Props) {
  const [edit, setEdit] = useState<string | null>(null);
  const n = parseEng(value);
  const shown = edit ?? (isFinite(n) ? eng(n, unit, 4) : value);
  const bad = edit !== null && edit.trim() !== '' && !isFinite(parseEng(edit));
  return (
    <input id={id} class={cls + (bad ? ' bad' : '')} aria-label={label} value={shown} spellcheck={false} style={width ? { width: `${width}px` } : undefined}
      onFocus={e => { setEdit(value); (e.currentTarget as HTMLInputElement).select(); }}
      onInput={e => setEdit((e.currentTarget as HTMLInputElement).value)}
      onBlur={() => { if (edit !== null && isFinite(parseEng(edit))) onChange(edit.replace(/\s+/g, '').replace(new RegExp(unit + '$'), '')); setEdit(null); }}
      onKeyDown={e => { if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur(); if (e.key === 'Escape') { setEdit(null); (e.currentTarget as HTMLInputElement).blur(); } e.stopPropagation(); }} />
  );
}
