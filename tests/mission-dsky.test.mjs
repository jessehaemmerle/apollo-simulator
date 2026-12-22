import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scaled, minSec, octal, clockRegisters } from '../src/mission/format.js';
import { MissionDsky } from '../src/mission/mission-dsky.js';

const typed = (d, keys) => {
  const names = { V: 'VERB', N: 'NOUN', E: 'ENTR', R: 'RSET', K: 'KEY REL', P: 'PRO', C: 'CLR' };
  for (const k of keys) d.press(names[k] ?? k);
};

test('scaled follows the decimal point of the listing scale', () => {
  assert.equal(scaled(5559.7, 'XXXX.X FT/SEC'), '+55597');
  assert.equal(scaled(-12.34, 'XXXX.X FT/SEC'), '-00123');
  assert.equal(scaled(49970, 'XXXXX. FEET'), '+49970');
  assert.equal(scaled(0.67, 'XXX.XX DEG'), '+00067');
  assert.equal(scaled(123456, 'XXXXX. FEET'), '+99999', 'pegs at full scale');
});

test('minSec shows minutes and seconds around a blank middle digit', () => {
  assert.equal(minSec(506), '+08 26');
  assert.equal(minSec(-35), '-00 35');
  assert.equal(minSec(99999), '+59 59');
});

test('octal and clock registers', () => {
  assert.equal(octal(0o1202), ' 01202');
  assert.deepEqual(clockRegisters(102 * 3600 + 45 * 60 + 40.25), ['+00102', '+00045', '+04025']);
});

const fresh = (nouns = {}) => {
  const d = new MissionDsky();
  d.nounValues = (noun) => nouns[noun] ?? null;
  d.tick(0.5);   // the lit part of the flash cycle
  return d;
};

test('with nothing running the display is blank', () => {
  const s = fresh().snapshot();
  assert.equal(s.verb, '  ');
  assert.equal(s.r1, '      ');
});

test('the program display shows through until the crew keys something', () => {
  const d = fresh({ '63': ['+55597', '-00020', '+49970'] });
  d.setProgram('63');
  d.programDisplay({ verb: '06', noun: '63' });
  const s = d.snapshot();
  assert.deepEqual([s.prog, s.verb, s.noun, s.r1, s.r3], ['63', '06', '63', '+55597', '+49970']);
});

test('keying a verb takes the display, and KEY REL hands it back', () => {
  const d = fresh({ '63': ['+1', '+2', '+3'], '36': ['+00102', '+00045', '+04025'] });
  d.programDisplay({ verb: '06', noun: '63' });
  typed(d, 'V16N36E');
  let s = d.snapshot();
  assert.deepEqual([s.verb, s.noun, s.r1], ['16', '36', '+00102']);
  typed(d, 'K');
  s = d.snapshot();
  assert.deepEqual([s.verb, s.noun], ['06', '63']);
});

test('digits appear as they are keyed', () => {
  const d = fresh();
  typed(d, 'V3');
  assert.equal(d.snapshot().verb, '3 ');
  typed(d, '7');
  assert.equal(d.snapshot().verb, '37');
});

test('V37E then a program number asks the mission for that program', () => {
  const d = fresh();
  const commands = [];
  d.onCommand = (c) => { commands.push(c); return true; };
  typed(d, 'V37E');
  assert.equal(d.snapshot().noun, '  ');
  typed(d, '63E');
  assert.deepEqual(commands, [{ type: 'program', prog: '63' }]);
});

test('PRO is passed on as a proceed', () => {
  const d = fresh();
  const commands = [];
  d.onCommand = (c) => { commands.push(c); return true; };
  typed(d, 'P');
  assert.deepEqual(commands, [{ type: 'proceed' }]);
});

test('a verb the mission does not know lights OPR ERR until RSET', () => {
  const d = fresh();
  d.onCommand = () => false;
  typed(d, 'V98E');
  assert.equal(d.snapshot().lamps.oprErr, true);
  typed(d, 'R');
  assert.equal(d.snapshot().lamps.oprErr, false);
});

test('a noun with no data behind it is an operator error', () => {
  const d = fresh();
  typed(d, 'V16N99E');
  assert.equal(d.snapshot().lamps.oprErr, true);
});

test('an alarm lights PROG, V05N09E shows the code and RSET puts the lamp out', () => {
  const d = fresh();
  d.alarm(0o1202);
  assert.equal(d.snapshot().lamps.prog, true);
  typed(d, 'V05N09E');
  assert.equal(d.snapshot().r1, ' 01202');
  typed(d, 'R');
  assert.equal(d.snapshot().lamps.prog, false);
  assert.equal(d.snapshot().r1, ' 01202', 'the code stays on display');
});

test('V35E runs the lamp test for five seconds', () => {
  const d = fresh();
  d.tick(100);
  typed(d, 'V35E');
  let s = d.snapshot();
  assert.equal(s.r2, '+88888');
  assert.equal(s.lamps.gimbalLock, true);
  d.tick(105.5);
  s = d.snapshot();
  assert.equal(s.r2, '      ');
  assert.equal(s.lamps.gimbalLock, false);
});

test('a flashing program display blinks verb and noun, and the KEY REL lamp asks for the display back', () => {
  const d = fresh({ '36': ['+0', '+0', '+0'] });
  d.tick(0.1);
  d.programDisplay({ verb: '99', noun: '62', flash: true });
  assert.equal(d.snapshot().verbNounBlank, true, 'dark quarter of the flash cycle');
  d.tick(0.5);
  assert.equal(d.snapshot().verbNounBlank, false);
  typed(d, 'V16N36E');
  d.programDisplay({ verb: '06', noun: '63' });
  d.tick(0.6);
  assert.equal(d.snapshot().lamps.keyRel, true);
});
