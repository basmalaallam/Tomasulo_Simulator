import { validateConfig } from './config';
import { parseProgram } from './parser/parser';
import { PipelineEngine } from './pipeline/pipeline';
import { TomasuloEngine } from './tomasulo/tomasulo';
import type { Program, SimConfig, SimMode, Simulator } from './types';

export function createSimulator(mode: SimMode, program: Program, config: SimConfig): Simulator {
  return mode === 'tomasulo' ? new TomasuloEngine(program, config) : new PipelineEngine(program, config);
}

/** Runs a simulator until it finishes (or hits the safety limit). */
export function runToEnd(sim: Simulator): Simulator {
  while (!sim.done) sim.step();
  return sim;
}

/** Convenience: parse + validate + run. Throws on invalid input. */
export function simulateSource(mode: SimMode, source: string, config: SimConfig): Simulator {
  const parsed = parseProgram(source);
  if (!parsed.ok || !parsed.program) {
    throw new Error(parsed.diagnostics.filter((d) => d.severity === 'error').map((d) => `line ${d.line}: ${d.message}`).join('\n'));
  }
  const issues = validateConfig(config);
  if (issues.length) throw new Error(issues.map((i) => i.message).join('\n'));
  return runToEnd(createSimulator(mode, parsed.program, config));
}
