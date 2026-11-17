// The Advanced pad's state and its defaults (kept apart from the model so the calculator list stays light).
export type Topo = 'pi' | 't' | 'bt' | 'L';
export interface AttenState { topo: Topo; db: number; z1: number; z2: number; series: string; tol: number; pin: number; pkg: string; margin: number; esl: number; cp: number; fmax: number; dist: string; tab?: string }
export const defaults = (): AttenState => ({ topo: 'pi', db: 10, z1: 50, z2: 50, series: 'E24', tol: 1, pin: 17, pkg: '0603', margin: 2, esl: 0.5e-9, cp: 0.05e-12, fmax: 6e9, dist: 'gauss', tab: 'design' });
