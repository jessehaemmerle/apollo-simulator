import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DskyState } from '../src/agc/dsky-decode.js';

const relay = (row, sign, left, right) => (row << 11) | (sign << 10) | (left << 5) | right;
const D = { 0: 21, 1: 3, 2: 25, 3: 27, 4: 15, 5: 30, 6: 28, 7: 19, 8: 29, 9: 31 };

test('a blank DSKY shows nothing', () => {
  const s = new DskyState().snapshot();
  assert.equal(s.prog, '  ');
  assert.equal(s.r1, '      ');
  assert.equal(s.lamps.compActy, false);
});

test('relay words 11, 10 and 9 carry PROG, VERB and NOUN', () => {
  const d = new DskyState();
  d.channelOut(0o10, relay(11, 0, D[6], D[3]));
  d.channelOut(0o10, relay(10, 0, D[1], D[6]));
  d.channelOut(0o10, relay(9, 0, D[6], D[8]));
  const s = d.snapshot();
  assert.deepEqual([s.prog, s.verb, s.noun], ['63', '16', '68']);
});

test('register 1 is spread over relay words 8, 7 and 6 with its sign bits', () => {
  const d = new DskyState();
  d.channelOut(0o10, relay(8, 0, 0, D[1]));
  d.channelOut(0o10, relay(7, 1, D[2], D[3]));
  d.channelOut(0o10, relay(6, 0, D[4], D[5]));
  assert.equal(d.snapshot().r1, '+12345');
  d.channelOut(0o10, relay(7, 0, D[2], D[3]));
  d.channelOut(0o10, relay(6, 1, D[4], D[5]));
  assert.equal(d.snapshot().r1, '-12345');
});

test('registers 2 and 3 share relay word 3', () => {
  const d = new DskyState();
  d.channelOut(0o10, relay(5, 1, D[0], D[9]));
  d.channelOut(0o10, relay(4, 0, D[8], D[7]));
  d.channelOut(0o10, relay(3, 0, D[6], D[5]));
  d.channelOut(0o10, relay(2, 0, D[4], D[3]));
  d.channelOut(0o10, relay(1, 1, D[2], D[1]));
  const s = d.snapshot();
  assert.equal(s.r2, '+09876');
  assert.equal(s.r3, '-54321');
});

test('relay word 12 and channel 11 drive the status lamps', () => {
  const d = new DskyState();
  d.channelOut(0o10, (12 << 11) | 0o400 | 0o40 | 0o10); // PROG, GIMBAL LOCK, NO ATT
  d.channelOut(0o11, 0o02 | 0o04);                      // COMP ACTY, UPLINK ACTY
  const { lamps } = d.snapshot();
  assert.equal(lamps.prog, true);
  assert.equal(lamps.gimbalLock, true);
  assert.equal(lamps.noAtt, true);
  assert.equal(lamps.tracker, false);
  assert.equal(lamps.compActy, true);
  assert.equal(lamps.uplinkActy, true);
});

test('the hardware lamp word lights RESTART, KEY REL and OPR ERR and blanks verb and noun on a flash', () => {
  const d = new DskyState();
  d.channelOut(0o10, relay(10, 0, D[1], D[6]));
  d.channelOut(0o163, 0o200 | 0o20 | 0o100 | 0o40);
  const s = d.snapshot();
  assert.equal(s.lamps.restart, true);
  assert.equal(s.lamps.keyRel, true);
  assert.equal(s.lamps.oprErr, true);
  assert.equal(s.verbNounBlank, true);
  assert.equal(s.verb, '16', 'the digits themselves stay latched');
});
