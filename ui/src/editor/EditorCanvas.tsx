// EditorCanvas: the schematic canvas (renderer + interaction). Mount it anywhere; it fills its parent.
import { useEffect, useRef } from 'preact/hooks';
import { Editor } from './editor';
import { registerEditor } from './export';
import { setReducedMotion } from './signals';
import * as C from '../state/circuit';
import * as S from '../state/sim';

export interface EditorCanvasProps { class?: string; style?: any }

export function EditorCanvas(props: EditorCanvasProps) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const ed = new Editor(host.current!);
    const unreg = registerEditor(ed);
    if (import.meta.env.DEV) { (window as any).__bsEditor = ed; (window as any).__bsState = { C, S, setReducedMotion }; }
    return () => { unreg(); ed.destroy(); };
  }, []);
  return <div ref={host} class={'bs-editor ' + (props.class || '')} style={{ position: 'relative', overflow: 'hidden', width: '100%', height: '100%', minWidth: 0, minHeight: 0, ...(props.style || {}) }} />;
}
