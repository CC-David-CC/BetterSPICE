// Symbol editor public API (AG3 mounts nothing: openSymbolEditor opens a modal over the app).
export { SymbolEditor, openSymbolEditor, type SymbolEditorTarget } from './SymbolEditor';
export { icBox, parsePinList, guessPin, fitBody, blankSymbol, type PinSpec } from './model';
export { auditSymbol, type SymbolDoc } from '../editor/symbols/usersym';
