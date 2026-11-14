// Inspector for a selected power flag: its net name and, when it has one, its voltage. A flag with a voltage is an ideal DC
// source from its net to the main ground (engine/powerSource.ts); without one it only names the net. The voltage has a
// slider like a vdc's; typing a name such as "+5V" or "-3.3V" fills the voltage and names the net after it.
import { applyOps, doc } from '@/state/circuit';
import { EngInput } from '@/shell/EngInput';
import { eng, parseEng } from '@/shell/format';
import { showToast } from '@/state/ui';
import { powerFlagVoltage, parseVoltageText, formatFlagVoltage } from '@/engine/powerSource';
import { powerId } from '@/editor/docops';

export function PowerFlagFields({ id }: { id: string }) {
  const pw = (doc.value.power || []).find(p => powerId(p) === id);
  if (!pw) return null;
  const v = powerFlagVoltage(pw);
  const isGnd = pw.style === 'gnd' || /^(gnd|0)$/i.test(pw.net.trim());
  const set = (key: string, value: unknown, summary: string, merge?: string) => applyOps({ op: 'set', id, key, value } as any, 'user', { summary, ...(merge ? { merge } : {}) });
  const rename = (text: string) => {
    const name = text.trim();
    if (!name) { showToast('A power flag needs a name.', 4000, { kind: 'warn' }); return; }
    const volts = parseVoltageText(name, false);
    if (name !== pw.net) set('net', name, `Renamed power flag ${pw.net} to ${name}`);
    // "+5V", "-3.3V", "12V": the name also gives the voltage when the flag has none yet
    if (volts !== null && v === null) applyOps({ op: 'set', id: `pw:${name}@${pw.at[0]},${pw.at[1]}`, key: 'v', value: volts } as any, 'user', { summary: `Power flag ${name}: ${formatFlagVoltage(volts)}` });
  };
  const setV = (x: number, merge = false) => set('v', x, `Power flag ${pw.net}: ${formatFlagVoltage(x)}`, merge ? `pw v ${id}` : undefined);
  const span = Math.max(12, Math.ceil(Math.abs(v ?? 0) * 2 / 6) * 6);
  return (
    <div class="fg">
      <div class="insp-field">
        <label class="insp-lab" for="pf-name">Net name</label>
        <input id="pf-name" class="input insp-in" type="text" value={pw.net} spellcheck={false} aria-label="Power flag net name"
          onChange={e => rename((e.currentTarget as HTMLInputElement).value)} />
      </div>
      {!isGnd && (
        <>
          <label class="insp-check">
            <input type="checkbox" checked={v !== null} onChange={e => { if ((e.currentTarget as HTMLInputElement).checked) setV(parseVoltageText(pw.net, false) ?? 5); else set('v', undefined, `Power flag ${pw.net}: name only`); }} />
            Drives the net with a voltage (a source to the main ground)
          </label>
          {v !== null && (
            <>
              <div class="insp-field">
                <label class="insp-lab" for="pf-v">Voltage</label>
                <EngInput id="pf-v" class="input insp-in" label="Power flag voltage" unit="V" value={String(v)}
                  onChange={s => { const x = parseEng(s); if (isFinite(x)) setV(x); else showToast(`Voltage: ${s} is not a number, kept ${eng(v, 'V')}.`, 4000, { kind: 'warn' }); }} />
              </div>
              <input class="ps-range" type="range" min={-span} max={span} step={0.1} value={v} aria-label="Voltage slider"
                onInput={e => setV(Number((e.currentTarget as HTMLInputElement).value), true)} />
            </>
          )}
          <div class="insp-note">{v !== null ? 'Every flag with this name shares the one source. Another source on this net is an error.' : 'Without a voltage the flag only names the net.'}</div>
        </>
      )}
    </div>
  );
}
