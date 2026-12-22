#!/usr/bin/env node
// Builds roms/<Program>.symbols.json from the original AGC assembly sources.
//
// This is not an assembler: it only replays YUL's location counter over the
// sources (how many words each line occupies, and where BANK / BLOCK / SETLOC
// move to), which is enough to give every label its address. crossCheck()
// then proves the result against the rope binary.
//
// Addresses are YUL "pseudo-addresses", one number per memory cell:
//   0000-3777      erasable, ebank * 0400 + offset
//   4000-7777      fixed-fixed (banks 02 and 03)
//   10000 + bank * 2000 + offset   every other fixed bank (00, 01, 04..43)

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseRope } from '../src/agc/rope.js';

const ROOT = new URL('../', import.meta.url);
export const PROGRAMS = ['Luminary099', 'Comanche055'];

// Luminary099/MAIN.agc names two files differently from how the repository
// stores them.
const RENAMED_FILES = {
  'LAMBERT_AIMPOINT_GUIDANCE.agc': 'GENERAL_LAMBERT_AIMPOINT_GUIDANCE.agc',
  'TRIM_GIMBAL_CNTROL_SYSTEM.agc': 'TRIM_GIMBAL_CONTROL_SYSTEM.agc',
};

// Labels the transcription misspells. YUL labels have at most 8 characters;
// ANGLFIND.agc refers to this one as ZEROEROR, and the rope agrees with it.
const RENAMED_LABELS = {
  Comanche055: { ZEROERROR: 'ZEROEROR' },
};

const BANK_SIZE = 0o2000;
const FIXED_START = 0o4000;
const BANKED_START = 0o10000;
const MEMORY_END = BANKED_START + 0o44 * BANK_SIZE;

const fixedLoc = (bank, offset) =>
  (bank === 2 || bank === 3 ? bank * BANK_SIZE : BANKED_START + bank * BANK_SIZE) + offset;
const isFixed = (loc) => loc !== null && loc >= FIXED_START;
const bankOf = (loc) => (loc < BANKED_START ? loc : loc - BANKED_START) >> 10;
const offsetOf = (loc) => loc & (BANK_SIZE - 1);
const octal = (n, width) => n.toString(8).padStart(width, '0');

// Pseudo-ops that emit no words, and the ones that emit two. Everything else
// that has an opcode field is one word: basic and extracode instructions,
// constants, address constants, interpretive opcode lines (one or two
// opcodes packed in a word) and interpretive operand lines.
const NO_WORDS = new Set([
  'BANK', 'BLOCK', 'SETLOC', 'ERASE', 'EQUALS', '=', '=MINUS', 'MEMORY', 'CHECK=',
  'COUNT', 'COUNT*', 'EBANK=', 'SBANK=', 'SUBRO', 'BNKSUM',
]);
const TWO_WORDS = new Set(['2DEC', '2DEC*', '2OCT', '2CADR', '2BCADR', '2FCADR', '-2CADR']);
const NO_LABEL = new Set(['MEMORY', 'CHECK=']);

// The 12-bit address the CPU uses to reach a pseudo-address.
function cpuAddress(loc) {
  if (loc < 0o1400) return loc; // unswitched erasable
  if (loc < FIXED_START) return 0o1400 + (loc & 0o377); // switched erasable
  if (loc < BANKED_START) return loc; // fixed-fixed
  return 0o2000 + offsetOf(loc); // switched fixed
}

// What crossCheck() can encode: operand address -> word, null if the
// operand is of the wrong kind. Instructions hold the operand's CPU address
// in a 12-bit or 10-bit field (10 bits reach erasable only); the
// double-precision ones assemble as address + 1.
const instruction = (base, bits) => (loc) =>
  cpuAddress(loc) < 1 << bits ? base + cpuAddress(loc) : null;
// Address constants carry what instructions cannot show: the bank of a fixed
// symbol (CADR, superbanks 40-43 counting as 30-33) and the ebank of an
// erasable one (ECADR, and the downlink list entries built on it).
const cadr = (loc) =>
  isFixed(loc) ? (bankOf(loc) - (bankOf(loc) >= 0o40 ? 0o10 : 0)) * BANK_SIZE + offsetOf(loc) : null;
const ecadr = (extra, flip = 0) => (loc) => (isFixed(loc) ? null : (loc + extra) ^ flip);
const ENCODERS = {
  TC: instruction(0o00000, 12), TCR: instruction(0o00000, 12), CCS: instruction(0o10000, 10),
  TCF: instruction(0o10000, 12), DAS: instruction(0o20001, 10), LXCH: instruction(0o22000, 10),
  INCR: instruction(0o24000, 10), ADS: instruction(0o26000, 10), CA: instruction(0o30000, 12),
  CAF: instruction(0o30000, 12), CAE: instruction(0o30000, 12), CS: instruction(0o40000, 12),
  INDEX: instruction(0o50000, 12), NDX: instruction(0o50000, 12), DXCH: instruction(0o52001, 10),
  TS: instruction(0o54000, 10), XCH: instruction(0o56000, 10), AD: instruction(0o60000, 12),
  MASK: instruction(0o70000, 12),
  // Extracodes (the word after an EXTEND).
  DV: instruction(0o10000, 10), BZF: instruction(0o10000, 12), MSU: instruction(0o20000, 10),
  QXCH: instruction(0o22000, 10), AUG: instruction(0o24000, 10), DIM: instruction(0o26000, 10),
  DCA: instruction(0o30001, 12), DCS: instruction(0o40001, 12), SU: instruction(0o60000, 10),
  BZMF: instruction(0o60000, 12), MP: instruction(0o70000, 12),
  GENADR: cpuAddress, ADRES: cpuAddress, REMADR: cpuAddress, CADR: cadr, FCADR: cadr,
  ECADR: ecadr(0),
};
for (let n = 1; n <= 6; n++) {
  // Downlink list entries: n - 1 above an ECADR; the minus forms are complemented.
  ENCODERS[`${n}DNADR`] = ecadr((n - 1) << 11);
  ENCODERS[`-${n}DNADR`] = ecadr((n - 1) << 11, 0o77777);
}

// YUL number: octal unless it has a D suffix or an 8 or 9 in it.
function parseNumber(text) {
  if (/^[+-]?[0-7]+$/.test(text)) return parseInt(text, 8);
  if (/^[+-]?\d+D$/.test(text) || /^[+-]?\d*[89]\d*$/.test(text)) return parseInt(text, 10);
  return null;
}

// Column of the first non-blank character, with tabs at every 8 columns.
function indentOf(text) {
  let column = 0;
  for (const ch of text) {
    if (ch === '\t') column = (column + 8) & ~7;
    else if (ch === ' ') column++;
    else break;
  }
  return column;
}

function parseLine(text) {
  const code = text.split('#')[0];
  const fields = code.split(/\s+/).filter(Boolean);
  if (fields.length === 0) return null;
  let label = '';
  // Only a field in column 0 is a label. Fields like "+2" or "-1" left of
  // the opcode column are position markers written for the human reader.
  if (indentOf(code) < 8) {
    const first = fields.shift();
    if (indentOf(code) === 0 && !/^[+-]\d+D?$/.test(first)) label = first;
  }
  const [op = '', operand = '', ...mods] = fields;
  return { label, op, operand, mods };
}

/** Reads every source file of a program in assembly order (per MAIN.agc). */
export function loadSource(program) {
  const dir = new URL(`third_party/Apollo-11/${program}/`, ROOT);
  const read = (name) => readFileSync(new URL(name, dir), 'utf8').split(/\r?\n/);
  const files = read('MAIN.agc')
    .filter((line) => line.startsWith('$'))
    .map((line) => line.slice(1).split(/\s/)[0])
    .map((name) => RENAMED_FILES[name] ?? name);
  const renamed = RENAMED_LABELS[program] ?? {};
  const lines = [];
  files.forEach((name, file) => {
    read(name).forEach((text, i) => {
      const parsed = parseLine(text);
      if (!parsed) return;
      lines.push({ ...parsed, label: renamed[parsed.label] ?? parsed.label, file, line: i + 1 });
    });
  });
  return { program, files, lines };
}

// Value of "SYMBOL", "SYMBOL +n", "SYMBOL -n" or "SYMBOL + n"; null while
// the symbol is unknown. Like YUL, anything else after the symbol is taken
// for a remark.
function symbolOperand({ operand, mods }, lookup) {
  const symbol = lookup(operand);
  if (!symbol || symbol.value === null) return null;
  const text = mods[0] === '+' || mods[0] === '-' ? mods[0] + (mods[1] ?? '') : mods[0] ?? '';
  return { symbol, value: symbol.value + (parseNumber(text) ?? 0) };
}

/**
 * One pass of the location counter. `earlier` holds the symbols of the
 * previous pass, so that forward references (EQUALS chains, SETLOC to a tag)
 * resolve on a later pass. A location of null means "not known yet".
 */
function pass(source, earlier) {
  const symbols = new Map();
  const placed = []; // [line, location] for every line that emits words
  const used = new Array(0o44).fill(0); // high-water mark of each fixed bank
  const lookup = (name) => symbols.get(name) ?? earlier.get(name);
  let unresolved = 0;
  let loc = null;
  const relative = (distance) => (loc === null ? null : loc + distance);

  for (const ln of source.lines) {
    const { label, op, operand, mods } = ln;
    const number = parseNumber(operand);
    const signed = /^[+-]/.test(operand);
    let value = loc; // what a label on this line gets
    let numeric = false; // label defined as a bare number, not as a place in memory
    let constant = false; // label is not an address at all
    let words = 0;

    switch (op) {
      case 'BANK': {
        // BANK n resumes bank n where it was left; a bare BANK does the same
        // for the bank SETLOC has just landed in.
        const bank = operand ? number : isFixed(loc) ? bankOf(loc) : null;
        if (bank !== null) loc = fixedLoc(bank, used[bank]);
        value = loc;
        break;
      }
      case 'BLOCK':
        if (number !== 2 && number !== 3) throw new Error(`BLOCK ${operand} not supported`);
        value = loc = fixedLoc(number, used[number]);
        break;
      case 'SETLOC':
        if (number === null) loc = symbolOperand(ln, lookup)?.value ?? null;
        else loc = signed ? relative(number) : number;
        value = loc;
        break;
      case 'ERASE':
        // ERASE = 1 word, ERASE +n = n + 1 words, ERASE lo - hi names an
        // explicit range and leaves the location counter alone.
        if (mods[0] === '-') value = number;
        else words = (number ?? 0) + 1;
        break;
      case 'EQUALS':
      case '=':
        // No operand: here. +n / -n: relative to here. n: that address (or
        // just that number; YUL does not tell them apart). Else an alias.
        if (number !== null) {
          value = signed ? relative(number) : number;
          numeric = !signed;
        } else if (operand) {
          const target = symbolOperand(ln, lookup);
          value = target?.value ?? null;
          numeric = Boolean(target?.symbol.numeric);
        }
        break;
      case '=MINUS': {
        // A distance (operand minus here): a constant, not an address.
        const target = symbolOperand(ln, lookup);
        value = target && loc !== null ? target.value - loc : null;
        constant = true;
        break;
      }
      case '':
        break;
      default:
        if (!NO_WORDS.has(op)) words = TWO_WORDS.has(op) ? 2 : 1;
    }

    if (label && !NO_LABEL.has(op)) {
      if (value === null) unresolved++;
      const equated = op === 'EQUALS' || op === '=';
      symbols.set(label, { value, equated, numeric, constant, file: ln.file, line: ln.line });
    }
    if (words > 0) {
      if (loc === null) unresolved++;
      else placed.push([ln, loc]);
      loc = relative(words);
    }
    if (isFixed(loc) && bankOf(loc) < used.length) {
      used[bankOf(loc)] = Math.max(used[bankOf(loc)], offsetOf(loc));
    }
  }
  return { symbols, placed, used, unresolved };
}

/** Repeats the pass until every symbol has settled on a value. */
export function assemble(source) {
  let result = { symbols: new Map() };
  let before = '';
  for (let n = 0; n < 20; n++) {
    result = pass(source, result.symbols);
    const now = JSON.stringify([...result.symbols].map(([name, s]) => [name, s.value]));
    if (now === before) {
      if (result.unresolved) throw new Error(`${source.program}: ${result.unresolved} unresolved symbols`);
      return result;
    }
    before = now;
  }
  throw new Error(`${source.program}: symbol values did not settle`);
}

/**
 * Proves the location counter against the rope, two ways:
 *
 * 1. Every instruction or address constant in fixed memory whose operand is
 *    a symbol (optionally +n / -n) or a distance from its own location
 *    (TCF +2) is encoded and compared with the rope word at the address the
 *    location counter gave that line.
 * 2. In every bank the first word no source line claimed must be where YUL
 *    itself took over: it filled in up to two "TC to itself" words, then the
 *    bank's checksum word, and left the rest of the bank empty.
 */
export function crossCheck(program, source = loadSource(program), result = assemble(source)) {
  const rope = parseRope(readFileSync(new URL(`roms/${program}.bin`, ROOT)));
  const mismatches = [];
  const compare = (loc, expected, where) => {
    const actual = rope[bankOf(loc)][offsetOf(loc)];
    if (expected !== actual) mismatches.push({ ...where, bank: bankOf(loc), offset: offsetOf(loc), expected, actual });
  };

  let symbolic = 0;
  let relative = 0;
  for (const [ln, loc] of result.placed) {
    const encode = ENCODERS[ln.op];
    if (!encode || !isFixed(loc) || !ln.operand) continue;
    const where = { file: source.files[ln.file], line: ln.line, source: [ln.op, ln.operand, ...ln.mods].join(' ') };
    const number = parseNumber(ln.operand);
    if (number === null) {
      const target = symbolOperand(ln, (name) => result.symbols.get(name));
      compare(loc, target ? encode(target.value) : null, where);
      symbolic++;
    } else if (/^[+-]/.test(ln.operand)) {
      compare(loc, encode(loc + number), where);
      relative++;
    } // else a literal address, which has nothing to say about symbols
  }

  for (let bank = 0; bank < rope.length; bank++) {
    const end = fixedLoc(bank, BANK_SIZE - 1);
    const where = { file: null, line: 0, source: `end of bank ${octal(bank, 2)}` };
    let loc = fixedLoc(bank, result.used[bank]);
    for (let n = 0; n < 2 && loc < end; n++, loc++) compare(loc, cpuAddress(loc), where);
    for (loc++; loc <= end; loc++) compare(loc, 0, where); // loc++ steps over the checksum word
  }
  return { program, checked: symbolic + relative, symbolic, relative, banks: rope.length, mismatches };
}

/**
 * The contents of roms/<program>.symbols.json:
 *   files     source file names, in assembly order
 *   fixed     [bank, offset, label, index into files, line] sorted by address
 *   erasable  label -> ebank * 0400 + offset
 *   equated   the fixed labels that do not label a word of the program but
 *             were set with = / EQUALS (SETLOC tags, aliases)
 *   numeric   the erasable labels the source sets to a bare number: A EQUALS 0
 *             but also channel numbers, flag-bit numbers and push-down list
 *             offsets, which YUL does not tell apart from addresses
 */
export function buildSymbols(program, source = loadSource(program), result = assemble(source)) {
  const fixed = [];
  const erasable = {};
  const equated = [];
  const numeric = [];
  for (const [name, s] of result.symbols) {
    if (s.constant || s.value < 0 || s.value >= MEMORY_END) continue;
    if (isFixed(s.value)) {
      fixed.push([bankOf(s.value), offsetOf(s.value), name, s.file, s.line]);
      if (s.equated) equated.push(name);
    } else {
      erasable[name] = s.value;
      if (s.numeric) numeric.push(name);
    }
  }
  fixed.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[3] - b[3] || a[4] - b[4]);
  return { program, files: source.files, fixed, erasable, equated: equated.sort(), numeric: numeric.sort() };
}

function main() {
  let failed = false;
  for (const program of PROGRAMS) {
    const source = loadSource(program);
    const result = assemble(source);
    const symbols = buildSymbols(program, source, result);
    writeFileSync(new URL(`roms/${program}.symbols.json`, ROOT), JSON.stringify(symbols) + '\n');
    const check = crossCheck(program, source, result);
    console.log(
      `${program}: ${symbols.fixed.length} fixed labels (${symbols.equated.length} equated), ` +
        `${Object.keys(symbols.erasable).length} erasable symbols (${symbols.numeric.length} numeric); cross-check: ` +
        `${check.symbolic} symbol operands + ${check.relative} relative operands + ` +
        `${check.banks} bank ends, ${check.mismatches.length} mismatches`,
    );
    for (const m of check.mismatches) {
      failed = true;
      console.log(
        `  ${m.file ? `${m.file}:${m.line} ` : ''}"${m.source}" at ${octal(m.bank, 2)},${octal(0o2000 + m.offset, 4)}: ` +
          `expected ${m.expected === null ? 'no encoding' : octal(m.expected, 5)}, rope has ${octal(m.actual, 5)}`,
      );
    }
  }
  if (failed) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
