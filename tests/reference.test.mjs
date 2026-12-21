import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractReference } from '../tools/build-reference.mjs';

const lm = extractReference('Luminary099');
const cm = extractReference('Comanche055');

test('verb descriptions come straight from the program listing', () => {
  assert.equal(lm.verbs['35'], 'TEST LIGHTS');
  assert.equal(cm.verbs['37'], 'CHANGE PROGRAM (MAJOR MODE)');
  assert.match(lm.verbs['16'], /^MONITOR DECIMAL/);
  assert.equal(lm.verbs['99'], 'PLEASE ENABLE ENGINE');
});

test('noun 36 is the clock with hours, minutes and seconds', () => {
  const n = cm.nouns['36'];
  assert.equal(n.title, 'TIME OF AGC CLOCK');
  assert.deepEqual(n.components.map((c) => c.scale), ['00XXX. HRS', '000XX. MIN', '0XX.XX SEC']);
});

test('mixed nouns name each of their components', () => {
  const n = cm.nouns['62'];
  assert.deepEqual(n.components.map((c) => c.name),
    ['INERTIAL VEL MAG (VI)', 'ALT RATE CHANGE (HDOT)', 'ALT ABOVE PAD RADIUS (H)']);
  assert.equal(n.components[2].scale, 'XXXX.X NAUT MI');
  const lmN63 = lm.nouns['63'];
  assert.equal(lmN63.components.length, 3);
  assert.match(lmN63.components[0].name, /VELOCITY/);
});

test('both programs document dozens of verbs and nouns', () => {
  for (const ref of [lm, cm]) {
    assert.ok(Object.keys(ref.verbs).length > 60);
    assert.ok(Object.keys(ref.nouns).length > 60);
  }
});
