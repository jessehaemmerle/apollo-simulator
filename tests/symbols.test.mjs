import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PROGRAMS, loadSource, assemble, buildSymbols, crossCheck } from '../tools/build-symbols.mjs';

const root = new URL('..', import.meta.url);
const readSymbols = (program) => JSON.parse(readFileSync(new URL(`roms/${program}.symbols.json`, root), 'utf8'));

for (const program of PROGRAMS) {
  const source = loadSource(program);
  const result = assemble(source);

  test(`${program}: symbols file is what the sources assemble to`, () => {
    const symbols = readSymbols(program);
    assert.deepEqual(symbols, buildSymbols(program, source, result), 'run node tools/build-symbols.mjs');
    assert.equal(symbols.program, program);
    assert.ok(symbols.fixed.length > 2000, `${symbols.fixed.length} fixed labels`);
    assert.ok(Object.keys(symbols.erasable).length > 1000);
    for (let i = 0; i < symbols.fixed.length; i++) {
      const [bank, offset, label, file, line] = symbols.fixed[i];
      assert.ok(bank >= 0 && bank < 36 && offset >= 0 && offset < 1024, label);
      assert.ok(symbols.files[file].endsWith('.agc') && line >= 1, label);
      if (i > 0) {
        const [prevBank, prevOffset] = symbols.fixed[i - 1];
        assert.ok(bank > prevBank || (bank === prevBank && offset >= prevOffset), `${label} is out of order`);
      }
    }
    for (const [label, address] of Object.entries(symbols.erasable)) {
      assert.ok(address >= 0 && address < 0o4000, label);
    }
  });

  test(`${program}: every encodable line and every bank end agrees with the rope`, () => {
    const check = crossCheck(program, source, result);
    assert.ok(check.symbolic >= 10000, `only ${check.symbolic} symbol operands checked`);
    assert.ok(check.relative >= 500, `only ${check.relative} relative operands checked`);
    assert.equal(check.banks, 36);
    assert.deepEqual(check.mismatches, []);
  });

  test(`${program}: the cross-check notices a location counter that is one word off`, () => {
    // Drop one instruction: everything behind it in its bank moves up a word.
    const instructions = source.lines.filter((ln) => ln.op === 'TC' && !ln.label);
    const victim = instructions[instructions.length >> 1];
    const broken = { ...source, lines: source.lines.filter((ln) => ln !== victim) };
    const check = crossCheck(program, broken, assemble(broken));
    assert.ok(check.mismatches.some((m) => m.file !== null), 'no instruction mismatch');
    assert.ok(check.mismatches.some((m) => m.file === null), 'no bank end mismatch');
  });
}

test('Luminary099: spot checks', () => {
  const { fixed, erasable, equated, numeric } = readSymbols('Luminary099');
  // The restart and interrupt vectors start at 4000, bank 02 offset 0.
  assert.ok(fixed.some(([bank, offset]) => bank === 2 && offset === 0));
  assert.equal(erasable.NEWJOB, 0o67); // "MUST BE AT LOC 67 DUE TO WIRING"
  assert.equal(erasable.TIME1, 0o25);
  assert.equal(erasable.A, 0);
  assert.equal(erasable.FAILREG, 0o375);
  assert.equal(erasable.MODREG, 0o1011);
  assert.equal(erasable.DSPTAB, 0o1023);
  assert.equal(erasable.SFAIL, 0o1357); // SELFERAS ERASE 1357 - 1377
  assert.equal(erasable.SMODE, 0o1362);
  assert.ok(numeric.includes('TIME1') && !numeric.includes('SMODE'));
  assert.ok(equated.includes('FFTAG1') && !equated.includes('GOPROG'));
});

test('Comanche055: spot checks', () => {
  const { fixed, erasable } = readSymbols('Comanche055');
  assert.equal(erasable.NEWJOB, 0o67);
  assert.equal(erasable.TIME1, 0o25);
  for (const name of ['FAILREG', 'SMODE', 'MODREG', 'DSPTAB']) assert.ok(name in erasable, name);
  // The transcription spells this label ZEROERROR; ANGLFIND's CADR ZEROEROR
  // is 40155 in the rope, bank 20 offset 0155.
  assert.deepEqual(fixed.find(([, , label]) => label === 'ZEROEROR')?.slice(0, 2), [0o20, 0o155]);
  assert.equal(fixed.find(([, , label]) => label === 'ZEROERROR'), undefined);
});
