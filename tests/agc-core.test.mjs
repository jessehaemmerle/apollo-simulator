import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addSP16, overflowCorrected, signExtend, MCT_PER_SECOND } from '../src/agc/agc.js';
import { machine, runTo } from './helpers.mjs';

const INHINT = 0o00004, EXTEND = 0o00006, RETURN = 0o00002;
const TC = (k) => k, TCF = (k) => 0o10000 | k, CCS = (k) => 0o10000 | k;
const CA = (k) => 0o30000 | k, CS = (k) => 0o40000 | k, AD = (k) => 0o60000 | k;
const TS = (k) => 0o54000 | k, XCH = (k) => 0o56000 | k, INDEX = (k) => 0o50000 | k;
const MP = (k) => 0o70000 | k, DV = (k) => 0o10000 | k, SU = (k) => 0o60000 | k;
const BZF = (k) => 0o10000 | k, BZMF = (k) => 0o60000 | k, WRITE = (ch) => 0o01000 | ch;
const DXCH = (k) => 0o52001 | k, INCR = (k) => 0o24000 | k, MASK = (k) => 0o70000 | k;

test('addSP16 carries end-around so that -1 + 1 gives minus zero', () => {
  assert.equal(addSP16(signExtend(0o77776), signExtend(0o00001)), 0o177777);
  assert.equal(addSP16(signExtend(0o00002), signExtend(0o77776)), 0o000001);
});

test('overflowCorrected keeps the sign of an overflowed 16-bit sum', () => {
  assert.equal(overflowCorrected(0o040000), 0o00000); // +overflow: sign bit is 0
  assert.equal(overflowCorrected(0o137777), 0o77777); // -overflow: sign bit is 1
});

test('CA loads a word sign-extended into the 16-bit accumulator', () => {
  const agc = machine([INHINT, CA(0o100), CA(0o101)], { 0o100: 0o12345, 0o101: 0o77776 });
  runTo(agc, 0o4002);
  assert.equal(agc.A, 0o12345);
  runTo(agc, 0o4003);
  assert.equal(agc.A, 0o177776);
});

test('CS loads the ones-complement negative', () => {
  const agc = machine([INHINT, CS(0o100)], { 0o100: 0o00005 });
  runTo(agc, 0o4002);
  assert.equal(agc.A, 0o177772);
});

test('AD overflow is kept in A; TS then stores the wrapped sum, skips and leaves +1', () => {
  const agc = machine([INHINT, CA(0o100), AD(0o100), TS(0o102), 0, 0], { 0o100: 0o37777 });
  runTo(agc, 0o4003);
  assert.equal(agc.A, 0o077776, 'overflowed accumulator keeps both sign bits distinct');
  runTo(agc, 0o4005);
  assert.equal(agc.peek(0o102), 0o37776);
  assert.equal(agc.A, 0o000001);
});

test('CCS branches four ways and leaves the diminished absolute value', () => {
  const cases = [[0o00005, 0, 4], [0o00000, 1, 0], [0o77772, 2, 4], [0o77777, 3, 0]];
  for (const [value, skip, dabs] of cases) {
    const agc = machine([INHINT, CCS(0o100)], { 0o100: value });
    runTo(agc, 0o4002 + skip);
    assert.equal(agc.A, dabs, `CCS of ${value.toString(8)}`);
  }
});

test('TC saves the return address in Q and RETURN comes back', () => {
  const program = [INHINT, TC(0o4010), CA(0o100)];
  program[8] = RETURN;
  const agc = machine(program);
  runTo(agc, 0o4010);
  assert.equal(agc.peek(2), 0o4002);
  runTo(agc, 0o4002);
});

test('INDEX adds its operand to the next instruction before it executes', () => {
  const agc = machine([INHINT, INDEX(0o100), CA(0o200)], { 0o100: 3, 0o203: 0o4242 });
  runTo(agc, 0o4003);
  assert.equal(agc.A, 0o4242);
});

test('MP gives a double-precision product in A and L', () => {
  const agc = machine([INHINT, CA(0o100), EXTEND, MP(0o101)], { 0o100: 0o20000, 0o101: 0o20000 });
  runTo(agc, 0o4004);
  assert.equal(agc.A, 0o10000); // 1/2 * 1/2 = 1/4
  assert.equal(agc.peek(1), 0);
});

test('DV divides the double word A,L and leaves the remainder in L', () => {
  // (1/4, 0) / (1/2) = 1/2 as a fraction: quotient 20000 octal, remainder 0
  const agc = machine([INHINT, CA(0o100), EXTEND, DV(0o101)], { 0o100: 0o10000, 0o101: 0o20000 });
  runTo(agc, 0o4004);
  assert.equal(agc.A, 0o20000);
  assert.equal(agc.peek(1), 0);
});

test('SU subtracts; BZF jumps on zero and BZMF on zero or minus', () => {
  const agc = machine([INHINT, CA(0o100), EXTEND, SU(0o100), EXTEND, BZF(0o4020)], { 0o100: 7 });
  runTo(agc, 0o4020);
  const neg = machine([INHINT, CS(0o100), EXTEND, BZMF(0o4030)], { 0o100: 7 });
  runTo(neg, 0o4030);
  const pos = machine([INHINT, CA(0o100), EXTEND, BZMF(0o4030), 0], { 0o100: 7 });
  runTo(pos, 0o4004);
});

test('DXCH swaps A,L with a double word', () => {
  const agc = machine([INHINT, CA(0o102), DXCH(0o100)], { 0o100: 0o11111, 0o101: 0o22222, 0o102: 0o33333 });
  runTo(agc, 0o4003);
  assert.equal(agc.A, 0o11111);
  assert.equal(agc.peek(1), 0o22222);
  assert.equal(agc.peek(0o100), 0o33333);
  assert.equal(agc.peek(0o101), 0);
});

test('the editing registers shift what is written to them', () => {
  const agc = machine([INHINT, CA(0o100), TS(0o20), CA(0o100), TS(0o21), CA(0o100), TS(0o22), CA(0o100), TS(0o23)],
    { 0o100: 0o40001 });
  runTo(agc, 0o4011);
  assert.equal(agc.peek(0o20), 0o60000, 'CYR cycles right');
  assert.equal(agc.peek(0o21), 0o60000, 'SR shifts right keeping the sign');
  assert.equal(agc.peek(0o22), 0o00003, 'CYL cycles left');
  assert.equal(agc.peek(0o23), 0o00000, 'EDOP keeps bits 14..8 shifted down');
});

test('writing BB sets the erasable and fixed bank registers together', () => {
  const agc = machine([INHINT, CA(0o100), TS(6)], { 0o100: 0o24003 });
  runTo(agc, 0o4003);
  assert.equal(agc.peek(4), 0o24000, 'FB');
  assert.equal(agc.peek(3), 0o01400, 'EB');
});

test('switched fixed memory follows FB', () => {
  const agc = machine([INHINT, CA(0o100), TS(4), CA(0o2005)], { 0o100: 0o12 << 10 }, [[0o12, 5, 0o1234]]);
  runTo(agc, 0o4004);
  assert.equal(agc.A, 0o1234);
});

test('MASK ands A with memory', () => {
  const agc = machine([INHINT, CA(0o100), MASK(0o101)], { 0o100: 0o12345, 0o101: 0o00707 });
  runTo(agc, 0o4003);
  assert.equal(agc.A, 0o00305);
});

test('WRITE sends the accumulator to an output channel', () => {
  const seen = [];
  const agc = machine([INHINT, CA(0o100), EXTEND, WRITE(0o10)], { 0o100: 0o54321 });
  agc.onChannel = (ch, v) => seen.push([ch, v]);
  runTo(agc, 0o4004);
  assert.deepEqual(seen.filter(([ch]) => ch === 0o10), [[0o10, 0o54321]]);
});

test('TIME1 counts hundredths of a second', () => {
  const agc = machine([INHINT, TCF(0o4001)]);
  agc.run(MCT_PER_SECOND);
  assert.equal(agc.peek(0o25), 100);
});

test('a TIME3 overflow interrupts through the T3RUPT vector and RESUME returns', () => {
  const program = [0o00003 /* RELINT */, INCR(0o100), TCF(0o4001)];
  program[0o14] = INCR(0o101);        // T3RUPT vector at 4014
  program[0o15] = 0o50017;            // RESUME
  const agc = machine(program, { 0o26: 0o37777 });
  agc.run(2000);
  assert.equal(agc.peek(0o101), 1, 'interrupt routine ran once');
  assert.ok(agc.peek(0o100) > 10, 'main loop kept running afterwards');
});

test('a key press raises KEYRUPT1 with the key code on channel 15', () => {
  const program = [0o00003, TCF(0o4001)];
  program[0o24] = EXTEND;             // KEYRUPT1 vector at 4024
  program[0o25] = 0o00015;            // READ 15
  program[0o26] = TS(0o100);
  program[0o27] = 0o50017;
  const agc = machine(program);
  agc.run(10);
  agc.pressKey(0o34);
  agc.run(50);
  assert.equal(agc.peek(0o100), 0o34);
});

test('interrupts wait while they are inhibited', () => {
  const program = [INHINT, TCF(0o4001)];
  program[0o24] = INCR(0o100);
  program[0o25] = 0o50017;
  const agc = machine(program);
  agc.run(10);
  agc.pressKey(1);
  agc.run(200);
  assert.equal(agc.peek(0o100), 0);
});
