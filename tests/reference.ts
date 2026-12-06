import { createRegisterFile } from '../src/engine/common';
import { branchTaken, computeAlu, effectiveAddress } from '../src/engine/isa';
import { createMemory, loadValue, writeValue } from '../src/engine/memory/memory';
import type { Program, SimConfig, Val } from '../src/engine/types';

/**
 * Simple sequential reference interpreter: runs one instruction at a time,
 * with no pipeline, no timing and no prediction. Both engines must end with
 * exactly the same registers and memory as this.
 */
export function referenceRun(program: Program, config: SimConfig, maxSteps = 100000) {
  const regs = createRegisterFile(config);
  const memory = createMemory(config.memorySize, config.initialMemory, config.randomMemory, config.memorySeed);
  const get = (r?: { kind: 'R' | 'F'; index: number }): Val => (!r ? 0 : r.kind === 'R' && r.index === 0 ? 0n : regs[r.kind][r.index].value);
  const set = (r: { kind: 'R' | 'F'; index: number }, v: Val) => {
    if (!(r.kind === 'R' && r.index === 0)) regs[r.kind][r.index].value = v;
  };
  let pc = 0;
  let executed = 0;
  const branchOutcomes: boolean[] = [];
  while (pc < program.instructions.length) {
    if (++executed > maxSteps) throw new Error('reference: too many steps');
    const i = program.instructions[pc];
    switch (i.cls) {
      case 'fpAdd':
      case 'fpMul':
        set(i.dest!, computeAlu(i.opcode, get(i.src1), get(i.src2)));
        break;
      case 'int':
        set(i.dest!, computeAlu(i.opcode, get(i.src1), i.imm!));
        break;
      case 'load':
        set(i.dest!, loadValue(memory, effectiveAddress(get(i.src1), i.imm!), i.memKind!));
        break;
      case 'store':
        writeValue(memory, effectiveAddress(get(i.src1), i.imm!), i.memKind!, get(i.src2));
        break;
      case 'branch': {
        const taken = branchTaken(i.opcode, get(i.src1), get(i.src2));
        branchOutcomes.push(taken);
        if (taken) {
          pc = i.target!;
          continue;
        }
        break;
      }
    }
    pc++;
  }
  return { regs, memory, executed, branchOutcomes };
}
