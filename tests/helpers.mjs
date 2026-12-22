import { readFileSync } from 'node:fs';
import { AGC, MCT_PER_SECOND } from '../src/agc/agc.js';
import { parseRope, NUM_BANKS, BANK_SIZE } from '../src/agc/rope.js';
import { DskyState } from '../src/agc/dsky-decode.js';
import { KEY } from '../src/agc/keys.js';

/** An AGC whose fixed memory holds `program` starting at address 4000 (the restart vector). */
export function machine(program, erasable = {}, fixed = []) {
  const rope = Array.from({ length: NUM_BANKS }, () => new Uint16Array(BANK_SIZE));
  // Every interrupt vector returns at once unless the program supplies its own routine.
  for (let vector = 4; vector <= 0o50; vector += 4) rope[2][vector] = 0o50017;
  program.forEach((w, i) => { rope[2][i] = w; });
  for (const [bank, offset, word] of fixed) rope[bank][offset] = word;
  const agc = new AGC(rope);
  for (const [addr, value] of Object.entries(erasable)) agc.poke(Number(addr), value);
  return agc;
}

/** Run whole instructions until the program counter reaches `address`. */
export function runTo(agc, address, limit = 2000) {
  for (let i = 0; i < limit; i++) {
    if (agc.Z === address && !agc.busy) return;
    agc.cycle();
  }
  throw new Error(`Z never reached ${address.toString(8)}; stuck at ${agc.Z.toString(8)}`);
}

/** The real flight software with a DSKY attached. */
export function spacecraft(name) {
  const rope = parseRope(readFileSync(new URL(`../roms/${name}.bin`, import.meta.url)));
  const agc = new AGC(rope);
  const dsky = new DskyState();
  agc.onChannel = (channel, value) => dsky.channelOut(channel, value);
  const seconds = (s) => agc.run(Math.round(s * MCT_PER_SECOND));
  const type = (keys) => {
    for (const ch of keys) {
      agc.pressKey(KEY[ch]);
      seconds(0.12);
    }
  };
  return { agc, dsky, seconds, type };
}
