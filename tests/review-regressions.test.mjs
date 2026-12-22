// Regressions found by an independent review of the first complete version.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Mission } from '../src/mission/script.js';
import { MissionDsky } from '../src/mission/mission-dsky.js';
import { Descent } from '../src/mission/descent.js';
import { clockRegisters } from '../src/mission/format.js';
import { stateAt } from '../src/mission/model.js';
import { T, get } from '../src/mission/timeline.js';
import { Lab } from '../src/lab.js';
import { MCT_PER_SECOND } from '../src/agc/agc.js';

const NAMES = { V: 'VERB', N: 'NOUN', E: 'ENTR', R: 'RSET', K: 'KEY REL', P: 'PRO' };
const typed = (dsky, keys) => { for (const k of keys) dsky.press(NAMES[k] ?? k); };
const run = (m, seconds, dt = 0.25) => { for (let i = 0; i < seconds / dt; i++) m.advance(dt); };

for (const early of [78, 40, 15, 5]) {
  test(`letting Armstrong fly ${early} s before the decision point still lands`, () => {
    const m = new Mission(T.PDI + 615 - early);
    run(m, 1);
    m.choose('armstrong');
    run(m, 400);
    assert.equal(m.descent.state.outcome, 'landed', m.descent.state.verdict);
    assert.ok(m.descent.state.fuelPct > 0.8, `fuel left ${m.descent.state.fuelPct}`);
  });
}

test('a lit OPR ERR lamp does not stop a later, valid entry from counting', () => {
  const d = new MissionDsky();
  const inputs = [];
  d.onInput = (i) => inputs.push(i);
  d.press('5');                       // a stray digit: operator error
  assert.equal(d.lamps.oprErr, true);
  typed(d, 'V35E');
  assert.deepEqual(inputs, ['V35']);
});

test('after a played landing, program 12 shows the ascent and not the landed zeros', () => {
  const m = new Mission(T.PDI + 600);
  run(m, 20);
  m.choose('armstrong');
  run(m, 200);
  assert.equal(m.descent.state.outcome, 'landed');
  m.rate = 5000;
  let guard = 0;
  while (m.t < T.LM_LIFTOFF + 200 && guard++ < 100000) {
    m.advance(0.05);
    const step = m.activeStep;
    if (m.holding && step?.keys) typed(m.dsky, step.keys);
  }
  m.dsky.press('KEY REL');
  const s = m.dsky.snapshot();
  assert.deepEqual([s.prog, s.noun], ['12', '63']);
  assert.notEqual(s.r3, '+00000', 'altitude during the ascent');
});

test('the PROG alarm lamp is out once Eagle has landed', () => {
  const m = new Mission(T.PDI + 550);
  run(m, 70);
  assert.equal(m.dsky.lamps.prog, true, 'alarms 1201 and 1202 during the approach');
  m.choose('armstrong');
  run(m, 200);
  assert.equal(m.descent.state.outcome, 'landed');
  assert.equal(m.dsky.lamps.prog, false);
});

test('if nobody keys program 68, the computer does not sit in program 66 for the whole surface stay', () => {
  const m = new Mission(T.TOUCHDOWN + 1300);
  m.done.delete('p68');   // nobody keyed it; the optional step simply lapsed
  m.refresh();
  assert.notEqual(m.dsky.snapshot().prog, '66');
});

test('a second PRO does not use up the ignition hold that comes minutes later', () => {
  const m = new Mission(T.PDI - 310);
  typed(m.dsky, 'V37E63E');
  typed(m.dsky, 'P');                 // confirms noun 61
  typed(m.dsky, 'P');                 // nothing is waiting for this one
  assert.equal(m.done.has('pdi-n61'), true);
  assert.equal(m.done.has('pdi-go'), false);
});

test('noun 64 never shows more than two digits of redesignation time wrapping around', () => {
  const m = new Mission(T.PDI + 509);
  run(m, 1);
  const [r1] = m.nounValues('64');
  assert.match(r1, /^\+\d\d \d\d$/);
  assert.equal(r1.slice(1, 3), '99');
});

test('jumping into the last minutes of the approach does not replay a crash', () => {
  const m = new Mission(T.PDI + 300);
  let events = 0;
  m.onEvent = () => events++;
  m.jumpTo(T.PDI + 745);
  run(m, 2);
  assert.equal(m.verdictPending, false);
  assert.ok(m.t >= T.TOUCHDOWN);
});

test('skipAhead from a few seconds before an event goes to that event, not past it', () => {
  const m = new Mission(T.LOI1 - 130);     // the P40 hold is 10 s away
  m.skipAhead();
  assert.ok(m.t <= T.LOI1 - 120, `skipped to ${m.t - T.LOI1} s relative to LOI`);
});

test('the countdown clock carries one sign in all three registers', () => {
  assert.deepEqual(clockRegisters(-90), ['-00000', '-00001', '-03000']);
});

test('Columbia does not jump when the engine cuts off for the flight home', () => {
  const a = stateAt(T.TEI_OFF - 0.5).pos, b = stateAt(T.TEI_OFF + 0.5).pos;
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 10, `jump of ${Math.hypot(a.x - b.x, a.y - b.y)} km`);
});

test('verdicts are written with a German decimal comma', () => {
  const d = new Descent();
  while (d.state.t < 640) d.step(0.1);
  d.takeOver();
  d.rod(-8);
  while (!d.state.outcome) d.step(0.1);
  assert.doesNotMatch(d.state.verdict, /\d\.\d/);
});

test('a short tap on PRO still reaches the flight software', async () => {
  const lab = new Lab(async (path) => {
    const data = await readFile(new URL(`../${path}`, import.meta.url));
    return { ok: true, arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), json: async () => JSON.parse(data), text: async () => String(data) };
  });
  const c = await lab.computer('LM');
  const seconds = (s) => { for (let i = 0; i < s * 50; i++) lab.run('LM', 0.02); };
  const type = (keys) => { for (const k of keys) { lab.key('LM', NAMES[k] ?? k, true); seconds(0.12); lab.key('LM', NAMES[k] ?? k, false); } };
  seconds(3);
  type('R');
  type('V37E00E');
  seconds(2);
  type('V91E');                      // bank sums: PRO steps to the next bank
  seconds(8);
  const first = c.dsky.snapshot().r2;
  assert.match(first, /\d{5}/, 'a bank number is on display');
  lab.key('LM', 'PRO', true);
  lab.run('LM', 0.03);               // a 30 ms tap
  lab.key('LM', 'PRO', false);
  seconds(8);
  assert.notEqual(c.dsky.snapshot().r2, first, 'the display moved on to the next bank');
  assert.ok(MCT_PER_SECOND > 0);
});

test('where single listing files cannot be served, the excerpt comes from the bundled listings', async () => {
  const asked = [];
  const lab = new Lab(async (path) => {
    asked.push(path);
    if (path.endsWith('.agc')) return { ok: false, status: 404 };
    if (path.endsWith('.sources.json')) {
      const symbols = JSON.parse(await readFile(new URL('../roms/Luminary099.symbols.json', import.meta.url)));
      const files = {};
      for (const name of symbols.files) files[name] = String(await readFile(new URL(`../third_party/Apollo-11/Luminary099/${name}`, import.meta.url)));
      return { ok: true, json: async () => ({ files }) };
    }
    const data = await readFile(new URL(`../${path}`, import.meta.url));
    return { ok: true, arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), json: async () => JSON.parse(data) };
  });
  const c = await lab.computer('LM');
  const index = c.labels.findIndex(([, , label]) => label === 'T4RUPT');
  const excerpt = await lab.sourceAround('LM', index);
  assert.equal(excerpt.label, 'T4RUPT');
  assert.ok(excerpt.lines.some((line) => line.startsWith('T4RUPT')));
  await lab.sourceAround('LM', index + 1);
  assert.equal(asked.filter((p) => p.endsWith('.sources.json')).length, 1, 'the bundle is fetched once');
});
