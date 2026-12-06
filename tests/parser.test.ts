import { describe, expect, it } from 'vitest';
import { parseProgram } from '../src/engine/parser/parser';
import { EXAMPLES } from '../src/data/programs';

const OFFICIAL = EXAMPLES.find((e) => e.id === 'official')!.code;

describe('assembly parser', () => {
  it('parses the official project example with its label', () => {
    const r = parseProgram(OFFICIAL);
    expect(r.ok).toBe(true);
    const p = r.program!;
    expect(p.instructions).toHaveLength(8);
    expect(p.labels.LOOP).toBe(2);
    const bne = p.instructions[7];
    expect(bne.opcode).toBe('BNE');
    expect(bne.target).toBe(2);
    expect(p.instructions[2].text).toBe('L.D F0, 0(R1)');
    expect(p.instructions[2].labels).toEqual(['LOOP']);
    expect(p.instructions[0].imm).toBe(0);
    expect(p.instructions[1].imm).toBe(32);
  });

  it('supports labels on the same line, comments, lower case and optional #', () => {
    const r = parseProgram(`loop: add.d f2, f2, f4  ; comment\n  subi r1, r1, 1 // other comment\n bne r1, r0, Loop`);
    expect(r.ok).toBe(true);
    const ins = r.program!.instructions;
    expect(ins[0].opcode).toBe('ADD.D');
    expect(ins[1].imm).toBe(1);
    expect(ins[2].target).toBe(0);
  });

  it('parses memory operands with negative and missing offsets', () => {
    const r = parseProgram('S.D F2, -8(R3)\nLW R4, (R5)\nLD R6, 0x10(R2)');
    expect(r.ok).toBe(true);
    const [sd, lw, ld] = r.program!.instructions;
    expect(sd.imm).toBe(-8);
    expect(sd.src1).toEqual({ kind: 'R', index: 3 });
    expect(sd.src2).toEqual({ kind: 'F', index: 2 });
    expect(lw.imm).toBe(0);
    expect(ld.imm).toBe(16);
    expect(ld.memKind).toBe('dword');
  });

  it('parses BEQZ / BNEZ (compare with zero)', () => {
    const r = parseProgram('LOOP: SUBI R1, R1, 1\nBNEZ R1, LOOP\nBEQZ R2, LOOP');
    expect(r.ok).toBe(true);
    const bnez = r.program!.instructions[1];
    expect(bnez.opcode).toBe('BNEZ');
    expect(bnez.text).toBe('BNEZ R1, LOOP');
    expect(bnez.src2).toEqual({ kind: 'R', index: 0 });
    expect(bnez.target).toBe(0);
    expect(parseProgram('BNEZ R1, R2, LOOP\nLOOP:').ok).toBe(false);
  });

  it('accepts immediates with or without # and negative values', () => {
    const r = parseProgram('ADDI R1, R0, #-5\nSUBI R2, R1, -3');
    expect(r.ok).toBe(true);
    expect(r.program!.instructions[0].imm).toBe(-5);
    expect(r.program!.instructions[1].imm).toBe(-3);
  });

  it('rejects single-precision (.S) instructions (not required)', () => {
    expect(parseProgram('ADD.S F1, F2, F3').ok).toBe(false);
    expect(parseProgram('L.S F1, 0(R2)').ok).toBe(false);
  });

  it('parses every required instruction', () => {
    const src = [
      'ADDI R1, R0, 8', 'SUBI R2, R1, 1', 'ADD.D F0, F2, F4', 'SUB.D F0, F2, F4', 'MUL.D F0, F2, F4', 'DIV.D F0, F2, F4',
      'LW R3, 0(R1)', 'LD R3, 0(R1)', 'L.D F1, 0(R1)', 'SW R3, 0(R1)', 'SD R3, 0(R1)', 'S.D F1, 0(R1)',
      'X: BNE R1, R2, X', 'BEQ R1, R2, X', 'BNEZ R1, X', 'BEQZ R1, X',
    ].join('\n');
    const r = parseProgram(src);
    expect(r.ok).toBe(true);
    expect(r.program!.instructions).toHaveLength(16);
  });

  it('distinguishes integer and floating-point registers', () => {
    const r = parseProgram('ADD.D F2, R1, F4');
    expect(r.ok).toBe(false);
    expect(r.diagnostics[0].message).toMatch(/integer register/);
    expect(parseProgram('ADDI F1, R0, #1').ok).toBe(false);
    expect(parseProgram('L.D R1, 0(R2)').ok).toBe(false);
    expect(parseProgram('LW F1, 0(R2)').ok).toBe(false);
    expect(parseProgram('L.D F1, 0(F2)').ok).toBe(false);
  });

  it('reports errors with line numbers', () => {
    const r = parseProgram('ADDI R1, R0, #1\nFOO R1, R2\nADD.D F1, F2\nBNE R1, R0, NOWHERE\nL.D F0, 8[R1]\nADDI R40, R0, #1');
    expect(r.ok).toBe(false);
    const lines = r.diagnostics.filter((d) => d.severity === 'error').map((d) => d.line);
    expect(lines).toEqual([2, 3, 4, 5, 6]);
    expect(r.diagnostics.find((d) => d.line === 4)!.message).toMatch(/Undefined label/);
  });

  it('rejects duplicate labels and empty programs', () => {
    expect(parseProgram('A:\nADDI R1, R0, #1\nA: ADDI R2, R0, #1').ok).toBe(false);
    expect(parseProgram('; only a comment').ok).toBe(false);
  });

  it('warns about writes to R0 and maps DADDUI to ADDI', () => {
    const r = parseProgram('ADDI R0, R0, #5\nDADDUI R1, R1, #-8');
    expect(r.ok).toBe(true);
    expect(r.diagnostics.filter((d) => d.severity === 'warning')).toHaveLength(2);
    expect(r.program!.instructions[1].opcode).toBe('ADDI');
    expect(r.program!.instructions[1].imm).toBe(-8);
  });

  it('allows a label at the end of the program (branch to exit)', () => {
    const r = parseProgram('BEQ R0, R0, END\nADDI R1, R0, #1\nEND:');
    expect(r.ok).toBe(true);
    expect(r.program!.instructions[0].target).toBe(2);
  });

  it('parses every built-in example', () => {
    for (const ex of EXAMPLES) expect(parseProgram(ex.code).ok, ex.id).toBe(true);
  });
});
