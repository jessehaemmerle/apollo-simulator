// Fixed ("core rope") memory image of an Apollo Guidance Computer.
//
// File layout of roms/*.bin: 36 banks in natural order (00..43 octal), 1024
// words each, every word stored big-endian in two bytes with the 15 data bits
// in bits 14..0. Words the rope never used are stored as 0.

export const NUM_BANKS = 36;
export const BANK_SIZE = 1024;

/**
 * @param {ArrayBuffer | Uint8Array} data contents of a roms/*.bin file
 * @returns {Uint16Array[]} one array of 1024 words per bank
 */
export function parseRope(data) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.length !== NUM_BANKS * BANK_SIZE * 2) {
    throw new Error(`Rope image has ${bytes.length} bytes, expected ${NUM_BANKS * BANK_SIZE * 2}`);
  }
  const banks = [];
  for (let b = 0; b < NUM_BANKS; b++) {
    const bank = new Uint16Array(BANK_SIZE);
    for (let i = 0; i < BANK_SIZE; i++) {
      const o = (b * BANK_SIZE + i) * 2;
      bank[i] = ((bytes[o] << 8) | bytes[o + 1]) & 0o77777;
    }
    banks.push(bank);
  }
  return banks;
}

/**
 * Sum the words of a bank the way the flight software's ROPECHK does:
 * 15-bit ones-complement addition where an overflow wraps around and carries
 * into the low end. A healthy bank sums to plus or minus its bank number.
 * @param {ArrayLike<number | null>} words
 */
export function bankChecksum(words) {
  let sum = 0;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w === null || w === undefined) continue;
    let a = sum & 0o40000 ? -(~sum & 0o37777) : sum;
    const b = w & 0o40000 ? -(~w & 0o37777) : w & 0o37777;
    a += b;
    if (a > 16383) a = a - 16384 + 1;
    else if (a < -16383) a = a + 16384 - 1;
    sum = a < 0 ? ~(-a) & 0o77777 : a;
  }
  return sum;
}
