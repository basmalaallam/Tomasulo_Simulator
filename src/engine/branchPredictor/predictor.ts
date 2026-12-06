import type { PredictorEntry, PredictorState } from '../types';

/**
 * 2-bit saturating-counter branch predictor, one counter per static branch
 * (indexed by the branch's instruction index; an unbounded table, so there is
 * no aliasing).
 *
 *   0 = Strongly Not Taken, 1 = Weakly Not Taken,
 *   2 = Weakly Taken,       3 = Strongly Taken
 *   predict taken  <=>  counter >= 2
 */

export const PREDICTOR_STATE_NAMES = ['Strongly Not Taken', 'Weakly Not Taken', 'Weakly Taken', 'Strongly Taken'];
export const PREDICTOR_STATE_SHORT = ['SNT', 'WNT', 'WT', 'ST'];

export function createPredictor(initial: number): PredictorState {
  return { initial, entries: {} };
}

function entry(p: PredictorState, pc: number): PredictorEntry {
  let e = p.entries[pc];
  if (!e) {
    e = { pc, counter: p.initial, predictions: 0, mispredictions: 0, lastOutcome: null, lastTransition: null };
    p.entries[pc] = e;
  }
  return e;
}

export function predict(p: PredictorState, pc: number): boolean {
  return entry(p, pc).counter >= 2;
}

export function counterOf(p: PredictorState, pc: number): number {
  return entry(p, pc).counter;
}

/** Updates the counter with the resolved outcome. Returns the transition. */
export function updatePredictor(
  p: PredictorState,
  pc: number,
  taken: boolean,
  mispredicted: boolean,
  cycle: number,
): { from: number; to: number } {
  const e = entry(p, pc);
  const from = e.counter;
  const to = taken ? Math.min(3, from + 1) : Math.max(0, from - 1);
  e.counter = to;
  e.predictions++;
  if (mispredicted) e.mispredictions++;
  e.lastOutcome = taken;
  e.lastTransition = { from, to, cycle };
  return { from, to };
}
