#!/usr/bin/env node
// Builds roms/*.bin from the octal transcriptions of the original program
// listings (third_party/virtualagc/*.binsource) and proves every bank against
// its checksum before writing anything.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { NUM_BANKS, BANK_SIZE, bankChecksum } from '../src/agc/rope.js';

/**
 * @param {string} text contents of a .binsource file
 * @returns {(number | null)[][]} per bank, the words in order; null marks a word the rope never used
 */
export function parseBinsource(text) {
  const banks = Array.from({ length: NUM_BANKS }, () => []);
  let current = null;
  for (const rawLine of text.split('\n')) {
    const line = rawLine.replace(/;.*/, '').trim();
    if (!line) continue;
    // Later banks carry proofing marks after the number: "BANK=42, V, V".
    const bank = line.match(/^BANK\s*=\s*([0-7]+)\b/);
    if (bank) {
      current = banks[parseInt(bank[1], 8)];
      if (!current) throw new Error(`Unknown bank in "${line}"`);
      continue;
    }
    if (line.includes('=')) continue; // other directives carry no data
    for (const token of line.split(/\s+/)) {
      if (token === '@') current.push(null);
      else if (/^[0-7]{5}$/.test(token)) current.push(parseInt(token, 8));
      else throw new Error(`Unexpected token "${token}"`);
    }
  }
  return banks;
}

export function buildRope(text) {
  const banks = parseBinsource(text);
  const out = new Uint8Array(NUM_BANKS * BANK_SIZE * 2);
  banks.forEach((words, b) => {
    if (words.length > BANK_SIZE) throw new Error(`Bank ${b.toString(8)} has ${words.length} words`);
    const sum = bankChecksum(words);
    if (sum !== b && sum !== (~b & 0o77777)) {
      throw new Error(`Bank ${b.toString(8)} fails its checksum (sums to ${sum.toString(8)})`);
    }
    words.forEach((w, i) => {
      const o = (b * BANK_SIZE + i) * 2;
      out[o] = (w ?? 0) >> 8;
      out[o + 1] = (w ?? 0) & 0xff;
    });
  });
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = new URL('..', import.meta.url);
  for (const name of ['Luminary099', 'Comanche055']) {
    const text = readFileSync(new URL(`third_party/virtualagc/${name}.binsource`, root), 'utf8');
    writeFileSync(new URL(`roms/${name}.bin`, root), buildRope(text));
    console.log(`roms/${name}.bin: ${NUM_BANKS} banks, all checksums good`);
  }
}
