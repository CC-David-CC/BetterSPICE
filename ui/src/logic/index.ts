// Logic analyzer (AG3 mounts LogicAnalyzer as the dock tab "Logic").
export { LogicAnalyzer, logicView, logicTrigger, logicCursors, logicZoomIn, logicZoomOut, logicFit, logicToggleCursors, logicHasData, type TrigMode } from './LogicAnalyzer';
export { digital, valueAt, forEachEdge, type DigitalTrace, type DigitalState } from './digital';
export { addLogicProbe } from '../state/sim';
