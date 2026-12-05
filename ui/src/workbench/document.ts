import * as C from '../state/circuit';
import { importFile } from '../import';
import { finishImport, importReport } from '../panels/import/importer';
import { openDialog } from '../state/ui';
import example from '../../../examples/filters/rc-low-pass.bsc?raw';

type Binding = {path:string; sha256:string; revision?:string};
type Workspace = {
  read(initial:boolean):Promise<(Binding & {data:Uint8Array}) | null>;
  write(text:string, suggested:string, extension:string, binding?:Binding, destination?:string):Promise<Binding | null>;
  changed(path:string|null):void;
  message(text:string):void;
  ready(api:object):void;
};
export const workspace = (window.frameElement as HTMLIFrameElement & {workspace:Workspace}).workspace;
const bindings = new Map<number, Binding>();
export function binding() { const value=bindings.get(C.activeDoc.peek()); return value?.path === C.filePath.peek() ? value : undefined; }
export function report() {
  return (C.root.value as typeof C.root.value & {webosImport?:{file:string; report:Record<string,unknown>}}).webosImport;
}
export function showReport() {
  const record = report();
  if (record) { importReport.value = record; openDialog('import'); }
}
let opening = false;
export async function open(initial = false):Promise<boolean> {
  if (opening) throw Error('Finish opening the current file first.');
  opening = true;
  try {
    const selected = await workspace.read(initial);
    if (!selected) {
      if (!initial) return false;
      const starter = JSON.parse(example);
      starter.name = '800 Hz filter';
      delete starter.graphics;
      starter.description = 'Adjust C1 to put the low-pass cutoff within 1% of 800 Hz.';
      return C.openDoc(starter);
    }
    const {path, data, ...revision} = selected;
    if (/\.bsc$/i.test(path)) {
      const text = new TextDecoder('utf-8',{fatal:true}).decode(data);
      if (!(initial ? C.openDoc(text, path) : C.openTab(text, path) !== null)) throw Error('Invalid .bsc schematic. See Diagnostics.');
      bindings.set(C.activeDoc.peek(), {path,...revision});
    } else {
      const name = path.split('/').pop()!;
      const imported = await importFile({name,bytes:data});
      finishImport(name, imported);
      C.markUnsaved();
    }
    workspace.changed(binding()?.path ?? null);
    return true;
  } finally { opening = false; }
}
export async function save(as = false, destination?:string) {
  const tab = C.activeDoc.peek(), root = C.root.peek(), previous = binding();
  const safeName = (report()?.file || root.name || 'circuit').split('/').pop()!.replace(/\.(cir|asc|kicad_sch)$/i,'').replace(/[\\/:*?"<>|]/g,'_');
  const saved = await workspace.write(C.serialize(root, true), previous?.path ?? '/' + safeName + '.bsc', 'bsc', as ? undefined : previous, destination);
  if (saved) {
    bindings.set(tab, saved);
    C.markSaved(saved.path, root, tab);
    workspace.changed(binding()?.path ?? null);
  }
  return saved?.path ?? null;
}
export async function exportText(name:string, text:string, destination?:string) {
  return (await workspace.write(text, '/' + name, 'csv', undefined, destination))?.path ?? null;
}
C.docs.subscribe(docs => {
  for (const tab of bindings.keys()) if (!docs.some(doc => doc.id === tab)) bindings.delete(tab);
});
C.activeDoc.subscribe(() => workspace.changed(binding()?.path ?? null));
