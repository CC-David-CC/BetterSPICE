// Editor public API (AG3 mounts EditorCanvas; panels read ui/src/state/circuit.ts and sim.ts).
export { EditorCanvas } from './EditorCanvas';
export { hotkeysEnabled, uiRequest, reducedMotion, setReducedMotion } from './signals';
export { openModelDialog, probePart, showPartMenu } from './menu';
export {
  CATALOG, typeInfo, REG_KINDS, symbolSvg, allSymbols, canonicalState, symbolDef, drawSymbol, CanvasPen, SvgPen,
  type TypeInfo, type VariantInfo,
} from './symbols/index';
export { valueText } from './geometry';
export type { Op } from './docops';
export { openFile, saveFile, saveFileAs, isDesktop } from './file';
export { reloadDoc } from '../state/circuit';
export { EDITOR_KEYS, type EditorKey } from './keys';
export { exportSvg, exportPng, exportPngDataUrl, pngScaleUsed, type ExportOptions } from './export';
export { userParts, userLibReady, userLibLocation, loadUserLibrary, placeUserPart, saveUserPart, saveUserSymbol, removeUserItem, findUserPart, userPartSvg, itemDraft, type UserPart } from './userlib';
export { auditSymbol, symbolDocSvg, registerSymbol, findSymbol, type SymbolDoc, type SymPin, type SymGraphic } from './symbols/index';
export { bspartToDraft, KIND_DEVICE, kindDeviceReport } from './bspart';
export { minimapVisible } from './minimap';
export { stressDoc } from './stress';
