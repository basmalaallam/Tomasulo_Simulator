import type { PredictorState } from '../types';

/**
 * 2-bit branch predictor, exactly as drawn in Lectures 1-3 (slide 78, the
 * textbook state diagram).
 *
 * The clarifications say the evaluation code has a single branch, so no
 * Pattern History Table is needed: there is ONE counter, read and updated
 * directly.
 *
 *   11 (3) Strongly Taken     10 (2) Weakly Taken
 *   01 (1) Weakly Not Taken   00 (0) Strongly Not Taken
 *
 *   prediction = TAKEN in states 11 and 10, NOT TAKEN in 01 and 00
 *
 *   state | taken | not taken
 *   ------+-------+----------
 *    11   |  11   |   10
 *    10   |  11   |   00      <- a 2nd miss jumps straight to 00
 *    01   |  11   |   00      <- a 2nd miss jumps straight to 11
 *    00   |  01   |   00
 *
 * "A prediction must miss twice before it is changed.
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

/** Next state for each state, from the lecture diagram: NEXT[state][taken ? 1 : 0]. */
const NEXT: [number, number][] = [
  [0, 1], // 00: not taken -> 00, taken -> 01
  [0, 3], // 01: not taken -> 00, taken -> 11
  [0, 3], // 10: not taken -> 00, taken -> 11
  [2, 3], // 11: not taken -> 10, taken -> 11
];

/** Moves to the next state of the diagram and returns the transition. */
export function updatePredictor(p: PredictorState, taken: boolean, mispredicted: boolean, cycle: number): { from: number; to: number } {
  const from = p.counter;
  const to = NEXT[from][taken ? 1 : 0];
  p.counter = to;
  p.predictions++;
  if (mispredicted) p.mispredictions++;
  p.lastOutcome = taken;
  p.lastTransition = { from, to, cycle };
  return { from, to };
}
