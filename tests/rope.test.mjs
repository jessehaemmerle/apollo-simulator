import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseRope, bankChecksum, NUM_BANKS, BANK_SIZE } from '../src/agc/rope.js';
import { parseBinsource } from '../tools/build-ropes.mjs';

const root = new URL('..', import.meta.url);

test('parseBinsource reads octal words into the bank named by BANK=', () => {
  const banks = parseBinsource('; comment\nBANK=2\n00004 34054 @\nBANK=10, V(1)\n77777\n');
  assert.equal(banks[2][0], 0o00004);
  assert.equal(banks[2][1], 0o34054);
  assert.equal(banks[2][2], null);
  assert.equal(banks[8][0], 0o77777);
});

test('bankChecksum adds in ones-complement with end-around carry', () => {
  assert.equal(bankChecksum([0o37777, 0o00001]), 0o00001);
  assert.equal(bankChecksum([0o40000, 0o77776]), 0o77776);
  assert.equal(bankChecksum([0o00005, 0o77775]), 0o00003);
});

for (const name of ['Luminary099', 'Comanche055']) {
  test(`${name}: every bank sums to plus or minus its own bank number`, () => {
    const rope = parseRope(readFileSync(new URL(`roms/${name}.bin`, root)));
    assert.equal(rope.length, NUM_BANKS);
    for (let b = 0; b < NUM_BANKS; b++) {
      assert.equal(rope[b].length, BANK_SIZE);
      const sum = bankChecksum(rope[b]);
      assert.ok(sum === b || sum === (~b & 0o77777), `bank ${b.toString(8)} sums to ${sum.toString(8)}`);
    }
  });
}
