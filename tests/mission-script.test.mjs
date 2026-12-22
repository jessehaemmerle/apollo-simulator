import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Mission, STEPS } from '../src/mission/script.js';
import { T, get, MISSION_END, PHASES } from '../src/mission/timeline.js';

const typed = (m, keys) => {
  const names = { V: 'VERB', N: 'NOUN', E: 'ENTR', R: 'RSET', K: 'KEY REL', P: 'PRO' };
  for (const k of keys) m.dsky.press(names[k] ?? k);
};
const run = (m, seconds, dt = 0.5) => { for (let i = 0; i < seconds / dt; i++) m.advance(dt); };

test('during the launch the computer shows program 11 with velocity, climb rate and altitude', () => {
  const m = new Mission(120);
  m.advance(0.5);
  const s = m.dsky.snapshot();
  assert.deepEqual([s.prog, s.verb, s.noun], ['11', '06', '62']);
  assert.match(s.r1, /^\+0\d{4}$/);
});

test('the clock holds before PDI until the crew selects program 63', () => {
  const m = new Mission(T.PDI - 320);
  m.rate = 10;
  run(m, 20);
  assert.equal(m.t, T.PDI - 300);
  assert.equal(m.holding, true);
  assert.equal(m.activeStep.id, 'pdi-p63');
  typed(m, 'V37E63E');
  assert.equal(m.dsky.snapshot().prog, '63');
  run(m, 2);
  assert.ok(m.t > T.PDI - 300);
});

test('keying a program the flight plan does not call for is an operator error', () => {
  const m = new Mission(get(30, 0, 0));
  m.dsky.tick(0.5);
  typed(m, 'V37E63E');
  assert.equal(m.dsky.snapshot().lamps.oprErr, true);
});

test('the whole ignition sequence: confirm noun 61, then PRO on the flashing verb 99', () => {
  const m = new Mission(T.PDI - 310);
  m.rate = 10;
  typed(m, 'V37E63E');
  m.advance(0.1);
  assert.deepEqual([m.dsky.snapshot().verb, m.dsky.snapshot().noun], ['06', '61']);
  typed(m, 'P');
  run(m, 40);
  assert.equal(m.t, T.PDI - 1, 'holds one second before ignition');
  assert.equal(m.dsky.program.verb, '99');
  typed(m, 'P');
  m.rate = 1;
  run(m, 3);
  assert.ok(m.descent, 'the descent has begun');
  assert.equal(m.dsky.snapshot().noun, '63');
});

test('the 1202 alarm lights PROG during the descent and can be read out', () => {
  const m = new Mission(T.PDI + 310);
  run(m, 10);
  assert.equal(m.dsky.snapshot().lamps.prog, true);
  assert.equal(m.activeStep.id, 'alarm-read');
  typed(m, 'V05N09E');
  assert.equal(m.dsky.snapshot().r1, ' 01202');
  typed(m, 'R');
  typed(m, 'K');
  assert.equal(m.dsky.snapshot().lamps.prog, false);
  assert.equal(m.dsky.snapshot().noun, '63');
});

test('the approach holds for the decision, and letting Armstrong fly lands and moves on to the surface', () => {
  const m = new Mission(T.PDI + 600);
  run(m, 30);
  assert.equal(m.holding, true);
  assert.equal(m.activeStep.id, 'takeover');
  m.choose('armstrong');
  run(m, 200);
  assert.equal(m.descent.state.outcome, 'landed');
  assert.ok(m.t >= T.TOUCHDOWN);
  assert.equal(m.state.phase.id, 'surface');
});

test('leaving it to the autopilot ends in the boulders and offers another try', () => {
  const m = new Mission(T.PDI + 600);
  run(m, 20);
  m.choose('auto');
  run(m, 120);
  assert.equal(m.descent.state.outcome, 'damaged');
  assert.equal(m.verdictPending, true);
  assert.ok(m.t < T.TOUCHDOWN);
  m.retryLanding();
  assert.equal(m.verdictPending, false);
  assert.equal(m.descent.state.outcome, null);
});

test('a slow manual landing keeps the mission in the descent phase past the historical time', () => {
  const m = new Mission(T.PDI + 600);
  run(m, 20);
  m.choose('manual');
  m.descent.pitch(-m.descent.state.pitchDeg);
  m.descent.rod(Math.round(-m.descent.state.rodRate / 0.3048));   // hover
  run(m, 200);
  assert.equal(m.state.phase.id, 'descent');
  assert.ok(m.t < T.TOUCHDOWN);
});

test('the mission can be watched from start to finish at high speed with an automatic crew', () => {
  const m = new Mission();
  m.rate = 5000;
  let guard = 0;
  while (m.t < MISSION_END && guard++ < 200000) {
    m.advance(0.05);
    const step = m.activeStep;
    if (m.holding && step) {
      if (step.expect === 'CHOICE') m.choose('armstrong');
      else typed(m, step.keys);
    }
  }
  assert.equal(m.t, MISSION_END);
  const holds = STEPS.filter((s) => s.hold !== undefined);
  for (const s of holds) assert.ok(m.done.has(s.id), s.id);
});

test('every noun a program display uses has data in every phase where it is shown', () => {
  for (const p of PHASES) {
    for (let i = 0; i <= 40; i++) {
      const t = p.start + ((p.end - p.start) * i) / 40;
      const m = new Mission(t);
      for (const s of STEPS) if (s.hold !== undefined && s.at <= t) m.done.add(s.id);
      m.refresh();
      const { display } = m.programAndDisplay();
      if (display) assert.ok(m.dsky.valuesFor(display.noun), `noun ${display.noun} at ${t} (${p.id})`);
    }
  }
});

test('skipAhead moves to just before the next event and never backwards', () => {
  const m = new Mission(get(10, 0, 0));
  const before = m.t;
  m.skipAhead();
  assert.ok(m.t > before);
  assert.ok(m.t < T.LOI1);
});
