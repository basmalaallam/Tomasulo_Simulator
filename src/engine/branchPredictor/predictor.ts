import type { PredictorState } from '../types';

/**
 * 2-bit saturating-counter branch predictor.
 *
 * The clarifications say the evaluation code has a single branch, so no
 * Pattern History Table is needed: there is ONE counter, read and updated
 * directly.
 *
 *   11 (3) Strongly Taken     10 (2) Weakly Taken
 *   01 (1) Weakly Not Taken   00 (0) Strongly Not Taken
 *
 *   prediction = TAKEN when the counter is 10 or 11
 *   taken      -> counter + 1 (stops at 11)
 *   not taken  -> counter - 1 (stops at 00)
 *
 * The counter starts at 11 (Strongly Taken), as required.
 */

export const PREDICTOR_STATE_NAMES = ['Strongly Not Taken', 'Weakly Not Taken', 'Weakly Taken', 'Strongly Taken'];
export const PREDICTOR_STATE_SHORT = ['SNT', 'WNT', 'WT', 'ST'];

export function bits(counter: number): string {
  return counter.toString(2).padStart(2, '0');
}

export function createPredictor(initial: number): PredictorState {
  return { initial, counter: initial, predictions: 0, mispredictions: 0, lastOutcome: null, lastTransition: null };
}

export function predict(p: PredictorState): boolean {
  return p.counter >= 2;
}

/** Moves the counter toward the real outcome and returns the transition. */
export function updatePredictor(p: PredictorState, taken: boolean, mispredicted: boolean, cycle: number): { from: number; to: number } {
  const from = p.counter;
  const to = taken ? Math.min(3, from + 1) : Math.max(0, from - 1);
  p.counter = to;
  p.predictions++;
  if (mispredicted) p.mispredictions++;
  p.lastOutcome = taken;
  p.lastTransition = { from, to, cycle };
  return { from, to };
}
