import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spacecraft } from './helpers.mjs';

for (const name of ['Luminary099', 'Comanche055']) {
  test(`${name}: lamp test V35E lights every segment and warning lamp`, () => {
    const { dsky, seconds, type } = spacecraft(name);
    seconds(3);
    type('V35E');
    seconds(2);
    const s = dsky.snapshot();
    assert.equal(s.prog, '88');
    assert.equal(s.verb, '88');
    assert.equal(s.noun, '88');
    assert.equal(s.r1, '+88888');
    assert.equal(s.r2, '+88888');
    assert.equal(s.r3, '+88888');
    for (const lamp of ['oprErr', 'keyRel', 'temp', 'gimbalLock', 'prog', 'tracker', 'noAtt', 'uplinkActy']) {
      assert.equal(dsky.lit(lamp), true, lamp);
    }
  });

  test(`${name}: V16N36E shows the mission clock counting in real time`, () => {
    const { dsky, seconds, type } = spacecraft(name);
    seconds(3);
    type('V16N36E');
    seconds(4);
    const first = dsky.snapshot();
    assert.equal(first.verb, '16');
    assert.equal(first.noun, '36');
    assert.equal(first.r1, '+00000', 'hours');
    assert.equal(first.r2, '+00000', 'minutes');
    const t0 = Number(first.r3.slice(1)) / 100;
    assert.ok(t0 > 6 && t0 < 9, `seconds register reads ${first.r3}`);
    seconds(10);
    const t1 = Number(dsky.snapshot().r3.slice(1)) / 100;
    assert.ok(Math.abs(t1 - t0 - 10) <= 1.01, `clock advanced ${t1 - t0} s in 10 s`);
  });

  test(`${name}: V37E00E selects program 00 without an alarm`, () => {
    const { dsky, seconds, type } = spacecraft(name);
    seconds(3);
    type('V37E00E');
    seconds(3);
    const s = dsky.snapshot();
    assert.equal(s.prog, '00');
    assert.equal(s.lamps.oprErr, false);
  });

  test(`${name}: a cold start raises alarm 1107 and RSET clears it`, () => {
    const { dsky, seconds, type } = spacecraft(name);
    seconds(3);
    assert.equal(dsky.snapshot().lamps.prog, true, 'PROG lamp after power-on with empty erasable memory');
    assert.equal(dsky.snapshot().lamps.restart, true, 'RESTART lamp');
    type('V05N09E');
    seconds(1);
    assert.equal(dsky.snapshot().r1, ' 01107');
    type('R');
    seconds(1);
    assert.equal(dsky.snapshot().lamps.prog, false);
    assert.equal(dsky.snapshot().lamps.restart, false);
  });

  test(`${name}: a spare verb flashes OPR ERR and RSET clears it`, () => {
    const { dsky, seconds, type } = spacecraft(name);
    const seenWithin = (span) => {
      let seen = false;
      for (let t = 0; t < span; t += 0.1) {
        seconds(0.1);
        seen ||= dsky.snapshot().lamps.oprErr;
      }
      return seen;
    };
    seconds(3);
    type('V98E');
    assert.equal(seenWithin(1.5), true);
    type('R');
    assert.equal(seenWithin(1.5), false);
  });

  test(`${name}: the built-in self-check runs for half a minute without an alarm`, () => {
    const { agc, dsky, seconds, type } = spacecraft(name);
    seconds(3);
    type('R');
    type('V37E00E');
    seconds(2);
    type('V21N27E10E');   // SMODE = 10 octal: run every self-check option, over and over
    seconds(30);
    const s = dsky.snapshot();
    assert.equal(s.lamps.prog, false, 'PROG alarm lamp');
    assert.equal(s.lamps.restart, false, 'RESTART lamp');
    type('V05N09E');
    seconds(1);
    assert.equal(dsky.snapshot().r1, ' 00000', 'no alarm code stored');
    assert.equal(agc.restarts, 0, 'no hardware restart');
    // Addresses from the symbol table built out of the assembly sources.
    assert.equal(agc.peek(0o1362), 0o10, 'SMODE still asks for the self-check');
    assert.equal(agc.peek(0o1365), 0, 'ERCOUNT: the self-check counted no errors');
    const passes = agc.peek(0o1366) + agc.peek(0o1367) + agc.peek(0o1370);
    assert.ok(passes > 0, 'SCOUNT: the self-check completed passes');
  });
}
