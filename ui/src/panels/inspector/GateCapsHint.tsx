// The quiet line under a generic MOSFET's or IGBT's model (text: gateCaps.ts), with a link to the manual.
import { openGuide } from '@/guide/state';
import { gateCapsHint } from './gateCaps';

type Part = { type: string; variant?: string; p?: Record<string, unknown> };

export function GateCapsHint({ part }: { part: Part }) {
  const text = gateCapsHint(part);
  if (!text) return null;
  const topic = part.type === 'igbt' ? 'dev-semis#IGBT' : 'dev-semis#MOSFET (N, P)';
  return (
    <p class="insp-note cap-hint" data-cap-hint>
      {text} <button class="linkbtn" onClick={() => openGuide(topic)}>Manual</button>
    </p>
  );
}
