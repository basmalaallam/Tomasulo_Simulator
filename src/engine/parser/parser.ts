import { ALIASES, OPCODES } from '../isa';
import type { Diagnostic, Instruction, Opcode, Program, RegKind, RegRef } from '../types';

/**
 * Assembly parser for the course MIPS syntax (Lectures 1-3 / project PDF):
 *
 *   LOOP:                      label on its own line
 *   LOOP: L.D F0, 0(R1)        label + instruction on one line
 *   ADDI R1, R0, #0            immediate with '#' (the '#' is optional)
 *   S.D F2, -8(R1)             memory operand offset(base)
 *   BNE R1, R2, LOOP           branch to label
 *   BNEZ R1, LOOP              branch if R1 != 0 (stored as BNE R1, R0, LOOP)
 *   ; comment   // comment     comments ('#' is reserved for immediates)
 *
 * Mnemonics and registers are case-insensitive; labels are case-insensitive
 * too (stored upper-case). Operands must be separated by commas.
 */

export interface ParseResult {
  ok: boolean;
  program: Program | null;
  diagnostics: Diagnostic[];
}

const LABEL_RE = /^([A-Za-z_][A-Za-z0-9_.]*)\s*:/;
const REG_RE = /^([RrFf])(\d{1,2})$/;
const IMM_RE = /^#?\s*([+-]?(?:0[xX][0-9a-fA-F]+|\d+))$/;
const MEM_RE = /^([+-]?(?:0[xX][0-9a-fA-F]+|\d+))?\s*\(\s*([A-Za-z]\d{1,2})\s*\)$/;
const LABEL_NAME_RE = /^[A-Za-z_][A-Za-z0-9_.]*$/;

function stripComment(line: string): string {
  let cut = line.length;
  const semi = line.indexOf(';');
  if (semi >= 0) cut = Math.min(cut, semi);
  const slash = line.indexOf('//');
  if (slash >= 0) cut = Math.min(cut, slash);
  return line.slice(0, cut);
}

function parseNumber(text: string): number {
  const neg = text.startsWith('-');
  const body = text.replace(/^[+-]/, '');
  // BigInt reads the digits exactly, so a value too large for a register is
  // rejected instead of being rounded (2^53 + 1 would become 2^53).
  const exact = BigInt(/^0x/i.test(body) ? body : body.replace(/^0+(?=\d)/, '')) * (neg ? -1n : 1n);
  if (exact > BigInt(Number.MAX_SAFE_INTEGER) || exact < -BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new LineError(`The number ${text} is too large: integers must be between -${Number.MAX_SAFE_INTEGER} and ${Number.MAX_SAFE_INTEGER} (2^53 - 1)`);
  }
  return Number(exact);
}

class LineError extends Error {}

function parseReg(text: string, expected: RegKind, what: string): RegRef {
  const m = REG_RE.exec(text.trim());
  if (!m) throw new LineError(`${what}: expected ${expected === 'R' ? 'an integer register (R0-R31)' : 'a floating-point register (F0-F31)'}, found "${text.trim()}"`);
  const kind = m[1].toUpperCase() as RegKind;
  const index = Number(m[2]);
  if (index > 31) throw new LineError(`${what}: register ${kind}${index} does not exist (valid range ${kind}0-${kind}31)`);
  if (kind !== expected) {
    throw new LineError(
      `${what}: ${kind}${index} is ${kind === 'R' ? 'an integer' : 'a floating-point'} register, but this operand requires ${expected === 'R' ? 'an integer (R)' : 'a floating-point (F)'} register`,
    );
  }
  return { kind, index };
}

function parseImm(text: string, what: string): number {
  const m = IMM_RE.exec(text.trim());
  if (!m) throw new LineError(`${what}: expected an immediate such as #8 or #-8, found "${text.trim()}"`);
  return parseNumber(m[1]);
}

function parseMem(text: string): { offset: number; base: RegRef } {
  const m = MEM_RE.exec(text.trim());
  if (!m) throw new LineError(`Memory operand: expected offset(base) such as 0(R1) or -8(R2), found "${text.trim()}"`);
  const offset = m[1] ? parseNumber(m[1]) : 0;
  const base = parseReg(m[2], 'R', 'Base register');
  return { offset, base };
}

function rn(r: RegRef): string {
  return `${r.kind}${r.index}`;
}

interface PendingBranch {
  instr: Instruction;
  label: string;
  line: number;
}

export function parseProgram(source: string): ParseResult {
  const diagnostics: Diagnostic[] = [];
  const instructions: Instruction[] = [];
  const labels: Record<string, number> = {};
  const labelLines: Record<string, number> = {};
  let pendingLabels: string[] = [];
  const branches: PendingBranch[] = [];

  const lines = source.replace(/\r\n?/g, '\n').split('\n');

  lines.forEach((raw, i) => {
    const lineNo = i + 1;
    let text = stripComment(raw).trim();
    // Labels (possibly several) at the start of the line.
    let lm: RegExpExecArray | null;
    while ((lm = LABEL_RE.exec(text))) {
      const name = lm[1].toUpperCase();
      if (OPCODES[name as Opcode] || ALIASES[name]) {
        diagnostics.push({ line: lineNo, severity: 'error', message: `"${lm[1]}" is an instruction mnemonic and cannot be used as a label` });
      } else if (labels[name] !== undefined || pendingLabels.includes(name)) {
        diagnostics.push({ line: lineNo, severity: 'error', message: `Duplicate label "${lm[1]}" (first defined on line ${labelLines[name]})` });
      } else {
        labelLines[name] = lineNo;
        pendingLabels.push(name);
      }
      text = text.slice(lm[0].length).trim();
    }
    if (!text) return;

    const sp = text.search(/\s/);
    const mnemonicRaw = sp < 0 ? text : text.slice(0, sp);
    const rest = sp < 0 ? '' : text.slice(sp + 1).trim();
    const upper = mnemonicRaw.toUpperCase();
    const opcode = (OPCODES[upper as Opcode] ? upper : ALIASES[upper]) as Opcode | undefined;
    if (!opcode) {
      diagnostics.push({
        line: lineNo,
        severity: 'error',
        message: `Unknown or unsupported instruction "${mnemonicRaw}". Supported: ${Object.keys(OPCODES).join(', ')}`,
      });
      return;
    }
    if (ALIASES[upper]) {
      diagnostics.push({ line: lineNo, severity: 'warning', message: `${upper} is treated as ADDI (alias)` });
    }
    const info = OPCODES[opcode];
    const ops = rest.length ? rest.split(',').map((s) => s.trim()) : [];
    if (ops.some((o) => o.length === 0)) {
      diagnostics.push({ line: lineNo, severity: 'error', message: 'Empty operand: check for a missing operand or an extra comma' });
      return;
    }

    const instr: Instruction = {
      pc: instructions.length,
      line: lineNo,
      text: '',
      opcode,
      cls: info.cls,
      latencyKey: info.latencyKey,
      labels: [],
      memKind: info.memKind,
    };

    try {
      const expect = (n: number, form: string) => {
        if (ops.length !== n) throw new LineError(`${opcode} expects ${n} operands (${form}), found ${ops.length}`);
      };
      switch (info.format) {
        case 'fp3': {
          expect(3, `${opcode} Fd, Fs, Ft`);
          instr.dest = parseReg(ops[0], 'F', 'Destination');
          instr.src1 = parseReg(ops[1], 'F', 'Source 1');
          instr.src2 = parseReg(ops[2], 'F', 'Source 2');
          instr.text = `${opcode} ${rn(instr.dest)}, ${rn(instr.src1)}, ${rn(instr.src2)}`;
          break;
        }
        case 'intImm': {
          expect(3, `${opcode} Rd, Rs, #imm`);
          instr.dest = parseReg(ops[0], 'R', 'Destination');
          instr.src1 = parseReg(ops[1], 'R', 'Source');
          instr.imm = parseImm(ops[2], 'Immediate');
          instr.text = `${opcode} ${rn(instr.dest)}, ${rn(instr.src1)}, #${instr.imm}`;
          break;
        }
        case 'load': {
          expect(2, `${opcode} ${info.dataReg}d, offset(Rbase)`);
          instr.dest = parseReg(ops[0], info.dataReg!, 'Destination');
          const { offset, base } = parseMem(ops[1]);
          instr.src1 = base;
          instr.imm = offset;
          instr.text = `${opcode} ${rn(instr.dest)}, ${offset}(${rn(base)})`;
          break;
        }
        case 'store': {
          expect(2, `${opcode} ${info.dataReg}s, offset(Rbase)`);
          instr.src2 = parseReg(ops[0], info.dataReg!, 'Source');
          const { offset, base } = parseMem(ops[1]);
          instr.src1 = base;
          instr.imm = offset;
          instr.text = `${opcode} ${rn(instr.src2)}, ${offset}(${rn(base)})`;
          break;
        }
        case 'branch': {
          expect(3, `${opcode} Rs, Rt, LABEL`);
          instr.src1 = parseReg(ops[0], 'R', 'Operand 1');
          instr.src2 = parseReg(ops[1], 'R', 'Operand 2');
          if (!LABEL_NAME_RE.test(ops[2])) throw new LineError(`Branch target must be a label name, found "${ops[2]}"`);
          instr.targetLabel = ops[2].toUpperCase();
          instr.text = `${opcode} ${rn(instr.src1)}, ${rn(instr.src2)}, ${instr.targetLabel}`;
          branches.push({ instr, label: instr.targetLabel, line: lineNo });
          break;
        }
        case 'branchZ': {
          // BNEZ Rs, LABEL is stored as BNE Rs, R0, LABEL (compare with zero).
          expect(2, `${opcode} Rs, LABEL`);
          instr.src1 = parseReg(ops[0], 'R', 'Operand');
          instr.src2 = { kind: 'R', index: 0 };
          if (!LABEL_NAME_RE.test(ops[1])) throw new LineError(`Branch target must be a label name, found "${ops[1]}"`);
          instr.targetLabel = ops[1].toUpperCase();
          instr.text = `${opcode} ${rn(instr.src1)}, ${instr.targetLabel}`;
          branches.push({ instr, label: instr.targetLabel, line: lineNo });
          break;
        }
      }
    } catch (e) {
      if (e instanceof LineError) {
        diagnostics.push({ line: lineNo, severity: 'error', message: e.message });
        return;
      }
      throw e;
    }

    if (instr.dest && instr.dest.kind === 'R' && instr.dest.index === 0) {
      diagnostics.push({ line: lineNo, severity: 'warning', message: 'Writes to R0 are discarded (R0 is hard-wired to zero)' });
    }

    for (const l of pendingLabels) labels[l] = instr.pc;
    instr.labels = pendingLabels;
    pendingLabels = [];
    instructions.push(instr);
  });

  // Labels at the very end point one past the last instruction (= program exit).
  for (const l of pendingLabels) labels[l] = instructions.length;

  for (const b of branches) {
    const t = labels[b.label];
    if (t === undefined) {
      diagnostics.push({ line: b.line, severity: 'error', message: `Undefined label "${b.label}"` });
    } else {
      b.instr.target = t;
    }
  }

  if (instructions.length === 0 && !diagnostics.some((d) => d.severity === 'error')) {
    diagnostics.push({ line: 1, severity: 'error', message: 'The program contains no instructions' });
  }

  diagnostics.sort((a, b) => a.line - b.line);
  const ok = !diagnostics.some((d) => d.severity === 'error');
  return { ok, program: ok ? { instructions, labels } : null, diagnostics };
}
