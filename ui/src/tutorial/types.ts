// Tutorial data model. The tours are DATA (steps-quick.ts, steps-full.ts): to change what a step says, where it points
// or what it waits for, edit the step there; nothing in the overlay knows about any particular step.
import type { Pt } from '@/engine/types';

/** A piece of the real window, found by CSS selector at every frame (so it follows resizes, tab changes, moved panes). */
export interface Sel {
  /** CSS selector (use stable ones: aria-labels, ids, data-*, the layout classes) */
  sel: string;
  /** keep only elements whose text contains this */
  text?: string;
  /** take the n-th ancestor of the match */
  up?: number;
  /** only the first match */
  first?: boolean;
  /** extra room around it, px (default 4) */
  pad?: number;
  /** the pointer and keys reach it during a step (Try it); other targets are shown but locked */
  live?: boolean;
}

/** Something drawn on the schematic canvas in grid units (it follows pan and zoom). */
export type Cue =
  | { type: 'spot'; grid: [number, number, number, number]; label: string }
  | { type: 'path'; from: Pt; to: Pt; labels: [string, string]; /** which side of each end its label sits (default: above the start, below the end) */ sides?: ['t' | 'b', 't' | 'b'] }
  | { type: 'pin'; at: Pt; label: string };

/** What the step helpers can reach: the practice circuit and the window. Built in practice.ts. */
export interface Ctx {
  /** the practice circuit's parts by type */
  part(type: string): import('@/engine/types').BscPart | undefined;
  /** pin positions of a part id */
  pins(id: string): Pt[];
  /** true when a wire (or any chain of wires) joins pin `a` of part `pa` to pin `b` of part `pb` */
  joined(pa: string, a: number, pb: string, b: number): boolean;
  /** the tour is on the practice tab right now */
  onPractice(): boolean;
}

export interface TryIt {
  /** what the card asks for while waiting (HTML) */
  wait: string;
  /** what the card says once it is done (HTML) */
  done: string;
  /** completion, read from real app state; called about ten times a second */
  check: (c: Ctx) => boolean;
  /** "Do it for me": makes the same change itself; absent: the step offers only Skip step */
  doIt?: (c: Ctx) => void;
  /** drawn on the canvas while waiting */
  cues?: (c: Ctx) => Cue[];
  /** a gentle correction when the user did something else (null: nothing to say) */
  hint?: (c: Ctx) => string | null;
}

export interface Step {
  /** stable id (also what progress and the automated proof refer to) */
  id: string;
  title: string;
  /** one or two sentences, HTML (b, kbd, i only). {models} and {examples} are filled from the app. */
  body: string;
  /** short numbered points under the body (HTML), for steps that name several things */
  points?: string[];
  /** the spotlighted pieces; the first is the primary one the card sits beside */
  targets?: Sel[];
  /** index of the target the card sits beside (default 0) */
  primary?: number;
  /** the card points at the centre of this instead of the first target */
  anchor?: Sel;
  /** preferred side of the primary target for the card */
  side?: 'l' | 'r' | 't' | 'b';
  /** put the window in the state the step needs (show a pane, switch the view, open a menu, load a circuit) */
  enter?: (c: Ctx) => void | Promise<void>;
  /** undo what `enter` opened (a menu, a dialog) */
  leave?: (c: Ctx) => void;
  /** what the step itself opens or needs: any other menu or dialog is closed, other keys stay quiet unless `keys` */
  allow?: { menu?: string; dialog?: string; keys?: boolean; /** more selectors that stay live (a menu that opens during the step) */ live?: string[] };
  /** a step the user does */
  tryIt?: TryIt;
  /** label of the forward button on this step (default Next) */
  next?: string;
}

export interface Chapter {
  id: string;
  title: string;
  /** a word or two for the card's top line */
  short: string;
  /** one line for the chapter list */
  sub: string;
  /** minutes, for the chapter list */
  min: string;
  steps: Step[];
}
