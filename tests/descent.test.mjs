import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Descent, BOULDER_FIELD, HISTORIC_TOUCHDOWN_X } from '../src/mission/descent.js';

const fly = (d, until, dt = 0.1) => { while (d.state.t < until && !d.state.outcome) d.step(dt); };

test('powered descent starts 15 km up at orbital speed in program 63', () => {
  const s = new Descent().state;
  assert.equal(s.prog, '63');
  assert.ok(Math.abs(s.h - 15240) < 1);
  assert.ok(Math.abs(s.vx - 1695) < 5);
  assert.equal(s.fuelPct, 100);
});

test('guidance switches to program 64 at high gate, about 2.3 km up', () => {
  const d = new Descent();
  const events = [];
  d.onEvent = (name) => events.push(name);
  fly(d, 510);
  assert.equal(d.state.prog, '64');
  assert.ok(events.includes('p64'));
  assert.ok(d.state.h > 1900 && d.state.h < 2600, `altitude ${d.state.h}`);
});

test('the program alarms come at their historical times', () => {
  const d = new Descent();
  const alarms = [];
  d.onAlarm = (code) => alarms.push([Math.round(d.state.t), code]);
  fly(d, 600);
  assert.deepEqual(alarms, [[317, 1202], [357, 1202], [554, 1201], [578, 1202]]);
});

test('left to the autopilot, Eagle comes down in the boulder field', () => {
  const d = new Descent();
  fly(d, 2000);
  assert.equal(d.state.outcome, 'damaged');
  assert.ok(d.state.x > BOULDER_FIELD.from && d.state.x < BOULDER_FIELD.to);
  assert.equal(d.state.h, 0);
});

test('taking over is refused before program 64', () => {
  const d = new Descent();
  fly(d, 300);
  assert.equal(d.takeOver(), false);
  assert.equal(d.state.manual, false);
});

test('flown the way Armstrong did, it lands beyond the boulders with seconds of fuel left', () => {
  const d = new Descent();
  const events = [];
  d.onEvent = (name) => events.push(name);
  fly(d, 615);
  assert.equal(d.takeOver(), true);
  d.setAutopilot(true);
  assert.equal(d.state.prog, '66');
  fly(d, 2000);
  assert.equal(d.state.outcome, 'landed');
  assert.ok(Math.abs(d.state.x - HISTORIC_TOUCHDOWN_X) < 60, `touched down at x=${d.state.x}`);
  assert.ok(d.state.t > 725 && d.state.t < 785, `touchdown at t=${d.state.t}`);
  assert.ok(d.state.fuelPct > 0.8 && d.state.fuelPct < 5, `fuel left ${d.state.fuelPct}%`);
  assert.ok(events.includes('fuel60') && events.includes('fuel30'));
  assert.ok(events.indexOf('contact') > events.indexOf('fuel30'));
});

test('one click of the rate-of-descent switch changes the commanded rate by one foot per second', () => {
  const d = new Descent();
  fly(d, 615);
  d.takeOver();
  const before = d.state.rodRate;
  d.rod(+1);
  assert.ok(Math.abs(d.state.rodRate - before - 0.3048) < 1e-9);
  d.rod(-2);
  assert.ok(Math.abs(d.state.rodRate - before + 0.3048) < 1e-9);
});

test('pitching forward speeds Eagle up, pitching back slows it down', () => {
  const forward = new Descent();
  fly(forward, 615);
  forward.takeOver();
  const v0 = forward.state.vx;
  forward.pitch(-forward.state.pitchDeg - 10);
  fly(forward, 625);
  assert.ok(forward.state.vx > v0);
  const back = new Descent();
  fly(back, 615);
  back.takeOver();
  back.pitch(15 - back.state.pitchDeg);
  fly(back, 625);
  assert.ok(back.state.vx < v0);
});

test('hovering until the tanks are dry ends in a crash', () => {
  const d = new Descent();
  fly(d, 615);
  d.takeOver();
  d.pitch(-d.state.pitchDeg);
  d.rod(Math.round(-d.state.rodRate / 0.3048));   // hold altitude
  fly(d, 5000);
  assert.equal(d.state.fuelPct, 0);
  assert.equal(d.state.outcome, 'crashed');
});

test('a gentle touchdown inside the boulder field still damages the lander', () => {
  const d = new Descent();
  fly(d, 640);
  d.takeOver();
  d.pitch(14 - d.state.pitchDeg);      // brake hard so it never leaves the boulders
  fly(d, 660);
  d.pitch(-d.state.pitchDeg);
  fly(d, 3000);
  assert.equal(d.state.outcome, 'damaged');
});
