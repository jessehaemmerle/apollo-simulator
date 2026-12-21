import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PHASES, EVENTS, get, phaseAt, formatGet, MISSION_END } from '../src/mission/timeline.js';
import { stateAt, R_EARTH, R_MOON } from '../src/mission/model.js';

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

test('formatGet writes ground elapsed time as hhh:mm:ss', () => {
  assert.equal(formatGet(get(102, 45, 40)), '102:45:40');
  assert.equal(formatGet(0), '000:00:00');
  assert.equal(formatGet(-10), '-000:00:10');
});

test('the phases tile the mission without gaps, in order', () => {
  assert.equal(PHASES[0].start, -600);
  for (let i = 1; i < PHASES.length; i++) assert.equal(PHASES[i].start, PHASES[i - 1].end, PHASES[i].id);
  assert.equal(PHASES.at(-1).end, MISSION_END);
  assert.equal(phaseAt(get(102, 40, 0)).id, 'descent');
  assert.equal(phaseAt(get(50, 0, 0)).id, 'translunar');
});

test('events are sorted and carry the famous moments at their historical times', () => {
  for (let i = 1; i < EVENTS.length; i++) assert.ok(EVENTS[i].t >= EVENTS[i - 1].t, EVENTS[i].title);
  const at = (needle) => EVENTS.find((e) => e.id === needle).t;
  assert.equal(at('liftoff'), 0);
  assert.equal(at('touchdown'), get(102, 45, 40));
  assert.equal(at('first-step'), get(109, 24, 15));
  assert.equal(at('splashdown'), get(195, 18, 35));
});

test('on the pad the spacecraft sits on the surface of the Earth', () => {
  const s = stateAt(-60);
  assert.ok(Math.abs(Math.hypot(s.pos.x, s.pos.y) - R_EARTH) < 1);
  assert.equal(s.altitudeKm, 0);
});

test('parking orbit is about 185 km up at about 7.8 km/s', () => {
  const s = stateAt(get(1, 30, 0));
  assert.ok(Math.abs(s.altitudeKm - 185) < 15, `altitude ${s.altitudeKm}`);
  assert.ok(Math.abs(s.speedKms - 7.79) < 0.1, `speed ${s.speedKms}`);
});

test('after TLI the Earth falls away monotonically until lunar orbit', () => {
  let last = 0;
  for (let t = get(2, 51, 0); t < get(75, 40, 0); t += 3600) {
    const d = stateAt(t).earthDistanceKm;
    assert.ok(d > last, `at ${formatGet(t)}`);
    last = d;
  }
  assert.ok(stateAt(get(2, 51, 0)).speedKms > 10.5);
});

test('at lunar orbit insertion the spacecraft is 111 km above the Moon', () => {
  const s = stateAt(get(75, 50, 0));
  assert.ok(Math.abs(dist(s.pos, s.moonPos) - (R_MOON + 111)) < 60, `moon distance ${dist(s.pos, s.moonPos)}`);
});

test('entering the lunar sphere of influence the Moon is tens of thousands of km away', () => {
  const s = stateAt(get(61, 39, 55));
  assert.ok(s.moonDistanceKm > 40000 && s.moonDistanceKm < 90000, `moon distance ${s.moonDistanceKm}`);
});

test('position is continuous across every phase boundary', () => {
  for (const p of PHASES.slice(1)) {
    const a = stateAt(p.start - 0.5).pos, b = stateAt(p.start + 0.5).pos;
    assert.ok(dist(a, b) < 400, `${p.id}: jump of ${dist(a, b).toFixed(0)} km`);
  }
});

test('on the lunar surface Eagle rests at the Moon radius while Columbia keeps orbiting', () => {
  const s = stateAt(get(110, 0, 0));
  assert.ok(Math.abs(dist(s.lmPos, s.moonPos) - R_MOON) < 1);
  assert.ok(Math.abs(dist(s.pos, s.moonPos) - (R_MOON + 111)) < 15);
});

test('entry interface is 122 km up at about 11 km/s and the flight ends in the Pacific', () => {
  const ei = stateAt(get(195, 3, 6));
  assert.ok(Math.abs(ei.altitudeKm - 122) < 10, `EI altitude ${ei.altitudeKm}`);
  assert.ok(Math.abs(ei.speedKms - 11.03) < 0.15, `EI speed ${ei.speedKms}`);
  const end = stateAt(get(195, 18, 35));
  assert.equal(end.altitudeKm, 0);
});

test('the coasting spacecraft never jumps: neighbouring samples stay close together', () => {
  for (const [from, to] of [[get(2, 50, 3) + 1, get(75, 49, 49)], [get(135, 26, 14), get(195, 3, 5)]]) {
    let last = stateAt(from).pos;
    for (let t = from + 20; t < to; t += 20) {
      const p = stateAt(t).pos;
      assert.ok(dist(p, last) < 400, `jump of ${dist(p, last).toFixed(0)} km at ${formatGet(t)}`);
      last = p;
    }
  }
});

test('the return path meets entry interface at its altitude instead of jumping there', () => {
  const before = stateAt(get(195, 3, 5));
  assert.ok(Math.abs(before.altitudeKm - 122) < 15, `altitude one second before entry: ${before.altitudeKm}`);
  assert.ok(Math.abs(before.speedKms - 11.03) < 0.15, `speed ${before.speedKms}`);
});

const moonAngle = (p, moon) => Math.atan2(p.y - moon.y, p.x - moon.x);
const revolutions = (from, to, pick) => {
  let total = 0, last = null;
  for (let t = from; t <= to; t += 5) {
    const s = stateAt(t);
    const a = moonAngle(pick(s), s.moonPos);
    if (last !== null) total += Math.atan2(Math.sin(a - last), Math.cos(a - last));
    last = a;
  }
  return Math.abs(total) / (2 * Math.PI);
};

test('during the rendezvous Eagle circles the Moon about as often as Columbia, not a dozen times', () => {
  const from = get(124, 29, 15), to = get(128, 3, 0) - 1;
  const eagle = revolutions(from, to, (s) => s.lmPos), columbia = revolutions(from, to, (s) => s.pos);
  assert.ok(Math.abs(eagle - columbia) < 0.5, `Eagle ${eagle.toFixed(2)} revolutions, Columbia ${columbia.toFixed(2)}`);
});

test('Eagle reaches orbit behind and below Columbia and closes the gap until docking', () => {
  const gap = (t) => { const s = stateAt(t); return dist(s.pos, s.lmPos); };
  const insertion = stateAt(get(124, 29, 15) + 1);
  const lead = Math.atan2(Math.sin(moonAngle(insertion.lmPos, insertion.moonPos) - moonAngle(insertion.pos, insertion.moonPos)),
    Math.cos(moonAngle(insertion.lmPos, insertion.moonPos) - moonAngle(insertion.pos, insertion.moonPos)));
  // Both fly towards decreasing angle, so "behind" is a larger angle.
  assert.ok(lead > 0.15 && lead < 0.45, `Eagle trails by ${(lead * 180 / Math.PI).toFixed(1)} degrees`);
  assert.ok(insertion.lmAltitudeKm < 30);
  assert.ok(gap(get(126, 0, 0)) < gap(get(124, 40, 0)));
  assert.ok(gap(get(128, 2, 59)) < 5, `gap one second before docking: ${gap(get(128, 2, 59))} km`);
});

test('Eagle never jumps either', () => {
  let last = stateAt(get(100, 12, 0)).lmPos;
  for (let t = get(100, 12, 0) + 10; t < get(130, 9, 0); t += 10) {
    const p = stateAt(t).lmPos;
    assert.ok(dist(p, last) < 60, `jump of ${dist(p, last).toFixed(0)} km at ${formatGet(t)}`);
    last = p;
  }
});
