// The handbook's content is checked against the listings and against the flight software itself:
// what it says about a key sequence is what the computer of 1969 does with it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { parseKeys, MAX_KEYS, CRAFT_INFO, PROGRAM_LIST, VERB_NOTES, NOUN_NOTES, ALARM_NOTES, BASICS, PROCEDURES, buildSections, searchSections } from '../src/manual.js';
import { extractReference } from '../tools/build-reference.mjs';
import { spacecraft } from './helpers.mjs';
import { Mission } from '../src/mission/script.js';
import { T } from '../src/mission/timeline.js';

const refs = { LM: extractReference('Luminary099'), CM: extractReference('Comanche055') };
const sources = Object.fromEntries(Object.entries(CRAFT_INFO).map(([craft, { program }]) => {
  const dir = new URL(`../third_party/Apollo-11/${program}/`, import.meta.url);
  const files = Object.fromEntries(readdirSync(dir).filter((f) => f.endsWith('.agc')).map((f) => [f, readFileSync(new URL(f, dir), 'utf8')]));
  return [craft, files];
}));
/** A listing as running text: comment lines joined, white space collapsed. */
const running = (text) => text.replace(/\n#/g, ' ').replace(/\s+/g, ' ');

// ---- key sequences ----
test('the shorthand, the legends and mixtures of both are read alike', () => {
  const want = { ok: true, names: ['VERB', '1', '6', 'NOUN', '3', '6', 'ENTR'], shorthand: 'V16N36E' };
  for (const text of ['V16N36E', 'v16n36e', ' v 16 n 36 e ', 'VERB 16 NOUN 36 ENTR', 'verb 16 noun 36 enter', 'Verb16Noun36Entr']) {
    assert.deepEqual(parseKeys(text), want, text);
  }
  assert.deepEqual(parseKeys('R C K P + -').names, ['RSET', 'CLR', 'KEY REL', 'PRO', '+', '-']);
  assert.deepEqual(parseKeys('RSET CLR KEY REL KEYREL PRO').names, ['RSET', 'CLR', 'KEY REL', 'KEY REL', 'PRO']);
  assert.equal(parseKeys('V25N36E +00102E +00033E +02000E').shorthand, 'V25N36E+00102E+00033E+02000E');
  assert.equal(parseKeys('V21N27E \u22121E').shorthand, 'V21N27E-1E', 'a typographic minus is the minus key');
});

test('anything else is refused, and the message names the offending part', () => {
  assert.match(parseKeys('V35X').error, /„X“ in „V35X“/);
  assert.match(parseKeys('VERB 35 GO').error, /„G“ in „GO“/);
  assert.match(parseKeys('V16;N36E').error, /„;“ in „V16;N36E“/);
  assert.match(parseKeys('?').error, /^„\?“ ist keine Taste/);
  assert.match(parseKeys('   ').error, /Gib eine Tastenfolge ein/);
  assert.match(parseKeys('1'.repeat(MAX_KEYS + 1)).error, new RegExp(`${MAX_KEYS + 1} Tasten`));
  assert.equal(parseKeys('1'.repeat(MAX_KEYS)).ok, true);
});

// ---- programs ----
for (const craft of ['LM', 'CM']) {
  const { title } = CRAFT_INFO[craft];
  const list = PROGRAM_LIST[craft];

  test(`${title}: every major mode verb 37 accepts is described, and no other is called selectable`, () => {
    const described = list.map((x) => x.n);
    assert.deepEqual(described, [...new Set(described)].sort(), 'numbers are unique and in order');
    for (const n of refs[craft].programs) assert.ok(described.includes(n), `P${n} is in PREMM1 but not in the handbook`);
  });

  test(`${title}: a program verb 37 does not accept is one the listing sets itself`, () => {
    for (const x of list.filter((y) => !refs[craft].programs.includes(y.n))) {
      assert.ok(x.how, `P${x.n} says how it is entered`);
      const file = x.src.match(/^[\w.-]+\.agc/)?.[0];
      assert.ok(sources[craft][file], `P${x.n}: ${file} is a file of the listing`);
      // NEWMODEX is followed by "MM nn"; the landing and abort programs load "DEC nn".
      assert.match(sources[craft][file], new RegExp(`\\s(MM|DEC)\\s+${x.n}\\b`), `P${x.n}: ${file} sets major mode ${x.n}`);
    }
  });

  test(`${title}: English program names are quotations from the listing`, () => {
    const all = running(Object.values(sources[craft]).join('\n'));
    for (const x of list) {
      for (const file of x.src.match(/[\w.-]+\.agc/g) ?? []) assert.ok(sources[craft][file], `P${x.n}: ${file} is a file of the listing`);
      if (x.en) assert.ok(all.includes(x.en), `P${x.n}: "${x.en}" is not in the listing`);
    }
  });

  test(`${title}: German notes are attached only where the listing's wording is the expected one`, () => {
    const used = (notes, wordingOf) => notes.filter((x) => wordingOf(x.n) !== undefined && x.when.test(wordingOf(x.n)));
    const ref = refs[craft];
    // Every note is for a number this program has, or for the other program's.
    for (const x of VERB_NOTES) assert.ok(/^\d\d$/.test(x.n));
    assert.ok(used(VERB_NOTES, (n) => ref.verbs[n]).length >= 30, 'most verb notes apply');
    assert.ok(used(NOUN_NOTES, (n) => ref.nouns[n]?.title).length >= 10, 'most noun notes apply');
    assert.ok(used(ALARM_NOTES, (n) => ref.alarms.find((a) => a.code === n)?.text).length >= 7, 'the alarm notes apply');
    if (craft === 'CM') {
      // Verb 57 and noun 63 mean something else in the command module: the lunar module's notes must stay away.
      const html = buildSections('CM', ref).flatMap((s) => s.entries).map((e) => e.html).join('');
      assert.ok(!html.includes('Landeradar'));
      assert.ok(!html.includes('Bremsphase: Geschwindigkeit'));
    }
  });
}

test('every note belongs to some verb, noun or alarm of at least one program', () => {
  const anywhere = (x, wordingOf) => ['LM', 'CM'].some((c) => wordingOf(refs[c], x.n) !== undefined && x.when.test(wordingOf(refs[c], x.n)));
  for (const x of VERB_NOTES) assert.ok(anywhere(x, (ref, n) => ref.verbs[n]), `verb ${x.n}`);
  for (const x of NOUN_NOTES) assert.ok(anywhere(x, (ref, n) => ref.nouns[n]?.title), `noun ${x.n}`);
  for (const x of ALARM_NOTES) assert.ok(anywhere(x, (ref, n) => ref.alarms.find((a) => a.code === n)?.text), `alarm ${x.n}`);
});

// ---- sections and search ----
test('the handbook has every verb, noun, alarm, checklist and option code of the listing', () => {
  for (const craft of ['LM', 'CM']) {
    const ref = refs[craft];
    const sections = Object.fromEntries(buildSections(craft, ref).map((s) => [s.id, s]));
    assert.deepEqual(Object.keys(sections), ['basics', 'procedures', 'verbs', 'nouns', 'programs', 'alarms', 'checklist', 'options']);
    assert.equal(sections.verbs.entries.length, Object.keys(ref.verbs).length);
    assert.equal(sections.nouns.entries.length, Object.keys(ref.nouns).length);
    assert.equal(sections.alarms.entries.length, ref.alarms.length);
    assert.equal(sections.checklist.entries.length, ref.checklist.length);
    assert.equal(sections.options.entries.length, ref.options.length);
    assert.equal(sections.programs.entries.length, PROGRAM_LIST[craft].length);
    assert.equal(sections.basics.entries.length, BASICS.length);
    const ids = Object.values(sections).flatMap((s) => s.entries.map((e) => e.id));
    assert.equal(new Set(ids).size, ids.length, 'entry ids are unique');
  }
  const lm = buildSections('LM', refs.LM), cm = buildSections('CM', refs.CM);
  assert.ok(lm.find((s) => s.id === 'procedures').entries.some((e) => e.id === 'proc-landing'));
  assert.ok(!cm.find((s) => s.id === 'procedures').entries.some((e) => e.id === 'proc-landing'), 'the landing is Eagle\'s');
});

test('searching by number or word finds entries across the sections', () => {
  const lm = buildSections('LM', refs.LM);
  const found = (query) => Object.fromEntries(searchSections(lm, query).map((g) => [g.section.id, g.entries.map((e) => e.id)]));

  const alarm = found('1202');
  assert.equal(alarm.alarms[0], 'alarm-01202-' + refs.LM.alarms.findIndex((a) => a.code === '01202'));
  assert.ok(alarm.procedures.includes('proc-alarms') && alarm.procedures.includes('proc-landing'));
  assert.deepEqual(found('01202').alarms, alarm.alarms);
  assert.deepEqual(Object.keys(alarm).slice(0, 1), ['alarms'], 'the section with the code itself comes first');

  assert.equal(found('V37').verbs[0], 'verb-37');
  assert.equal(found('v37').verbs[0], 'verb-37');
  assert.equal(found('verb 37').verbs[0], 'verb-37');
  assert.equal(found('N36').nouns[0], 'noun-36');
  assert.equal(found('P63').programs[0], 'prog-63');
  assert.equal(found('63').programs[0], 'prog-63');
  assert.equal(found('63').nouns[0], 'noun-63');
  assert.ok(found('Uhr').procedures.includes('proc-clock'));
  assert.ok(found('landing radar').verbs.includes('verb-57'), 'English wording, all words must match');
  assert.ok(found('RADAR landing').verbs.includes('verb-57'));
  assert.deepEqual(found('xyzzy'), {});
  assert.deepEqual(searchSections(lm, '   '), []);
  assert.ok(found('00014').checklist.length === 2);
  assert.ok(found('lockon').options.length === 1);
});

test('every key sequence in the handbook can be typed, and none contains raw markup', () => {
  for (const craft of ['LM', 'CM']) {
    const html = buildSections(craft, refs[craft]).flatMap((s) => [s.intro, ...s.entries.map((e) => e.html)]).join('\n');
    const sequences = [...html.matchAll(/data-keys="([^"]*)"/g)].map((m) => m[1]);
    assert.ok(sequences.length > 60, `${sequences.length} sequences`);
    for (const keys of sequences) {
      const parsed = parseKeys(keys);
      assert.ok(parsed.ok, keys);
      assert.equal(parsed.shorthand, keys, 'stored as shorthand');
    }
    // Listing text goes through escapeHtml: "DRIVE > 2 DEGREES" must not open a tag.
    assert.ok(!/>[^<]*[<>][^<]*<\//.test(html.replace(/<[a-z/][^>]*>/g, '\u0000')), 'no stray angle bracket');
    assert.ok(craft === 'LM' || html.includes('COARSE ALIGN ERROR - DRIVE &gt; 2 DEGREES'));
  }
});

test('the introduction to the DSKY is a short text: about 500 to 700 words', () => {
  const text = BASICS.map((b) => `${b.title} ${b.html}`).join(' ').replace(/<span class="sr-only">.*?<\/span><\/span>/g, ' ').replace(/<[^>]+>/g, ' ');
  const words = text.split(/\s+/).filter((w) => /[A-Za-zÄÖÜäöüß]/.test(w)).length;
  assert.ok(words >= 500 && words <= 760, `${words} words`);
});

// ---- procedures on the flight software ----
const matches = (actual, expected, path) => {
  for (const [key, want] of Object.entries(expected)) {
    if (key === 'lamps') matches(actual.lamps, want, `${path} lamp`);
    else if (want instanceof RegExp) assert.match(String(actual[key]), want, `${path} ${key}`);
    else assert.equal(actual[key], want, `${path} ${key}`);
  }
};

for (const craft of ['LM', 'CM']) {
  for (const procedure of PROCEDURES.filter((x) => (x.mode === 'live' || x.mode === 'both') && x.crafts.includes(craft))) {
    test(`${CRAFT_INFO[craft].title} does what the handbook says: ${procedure.title}`, () => {
      const { agc, dsky, seconds, type } = spacecraft(CRAFT_INFO[craft].program);
      const hold = (s) => { agc.setProceed(true); seconds(s); agc.setProceed(false); };
      const press = (keys) => { for (const ch of keys) { if (ch === 'P') hold(0.3); else type(ch); } };
      seconds(3);
      // Unless the procedure is about the state after power-on, start as the user most likely does: alarm acknowledged, P00.
      if (!procedure.fresh) {
        press('R');
        press('V37E00E');
        seconds(2.5);
      }
      procedure.steps.forEach((step, i) => {
        if (step.keys) press(step.keys);
        else if (step.hold) hold(step.seconds);
        seconds(step.after ?? 1.2);
        // A flashing lamp is lit if it is seen lit at some moment of the next second and a half.
        const seen = { ...dsky.snapshot(), lamps: { ...dsky.snapshot().lamps } };
        for (let t = 0; t < 1.5; t += 0.1) {
          seconds(0.1);
          for (const [name, on] of Object.entries(dsky.snapshot().lamps)) seen.lamps[name] ||= on;
        }
        if (step.expect) matches(seen, step.expect, `step ${i + 1} (${step.keys ?? step.hold ?? step.wait}):`);
      });
      assert.equal(agc.restarts, procedure.restarts ?? 0, 'hardware restarts along the way');
    });
  }
}

test('the flight software really flashes where the handbook says "blinkt"', () => {
  const { dsky, seconds, type } = spacecraft('Luminary099');
  const flashing = () => {
    let dark = 0, lit = 0;
    for (let t = 0; t < 2.6; t += 0.05) {
      seconds(0.05);
      if (dsky.snapshot().verbNounBlank) dark++; else lit++;
    }
    return dark > 0 && lit > 0;
  };
  seconds(3);
  type('RV37E00E');
  seconds(2.5);
  assert.equal(flashing(), false, 'idle');
  type('V37E');
  assert.equal(flashing(), true, 'V37 waits for the program number');
  type('00E');
  seconds(2.5);
  type('V25N36E');
  assert.equal(flashing(), true, 'a load waits for data');
  type('V34E');
  assert.equal(flashing(), false, 'V34 ends the load');
  type('V01N02E');
  assert.equal(flashing(), true, 'noun 02 waits for the address');
  type('25E');
  assert.equal(flashing(), false);
  type('V37E06E');
  seconds(2.5);
  assert.equal(flashing(), true, 'V50 N25 is a request');
});

test('what the introduction says about OPR ERR and KEY REL is what Luminary does', () => {
  const { dsky, seconds, type } = spacecraft('Luminary099');
  const seen = (lamp, span = 1.5) => {
    let on = false;
    for (let t = 0; t < span; t += 0.05) {
      seconds(0.05);
      on ||= dsky.snapshot().lamps[lamp];
    }
    return on;
  };
  seconds(3);
  type('RV37E00E');
  seconds(2.5);
  type('V98E');
  assert.equal(seen('oprErr'), true, 'a verb that does not exist');
  type('R');
  assert.equal(seen('oprErr'), false, 'RSET');
  type('V37E99E');
  assert.equal(seen('oprErr'), true, 'a program that does not exist');
  type('R');
  type('V21N02E1362E8');
  assert.equal(seen('oprErr'), true, 'an 8 in an octal number');
  type('RV34E');
  type('V21N36E+12E');
  assert.equal(seen('oprErr'), true, 'ENTR before the fifth digit of a decimal number');
  type('RV34E');
  // A monitor goes on behind another display: KEY REL lights and the key brings the monitor back.
  type('V16N36E');
  seconds(1.5);
  type('V05N09E');
  assert.equal(seen('keyRel'), true);
  assert.equal(dsky.snapshot().noun, '09');
  type('K');
  seconds(1.5);
  assert.deepEqual([dsky.snapshot().verb, dsky.snapshot().noun], ['16', '36']);
  // A verb alone keeps the noun that is on the display.
  type('V06E');
  seconds(1);
  assert.deepEqual([dsky.snapshot().verb, dsky.snapshot().noun], ['06', '36']);
});

// ---- the landing on the mission model ----
test('the mission replay accepts the landing as the handbook lists it', () => {
  const landing = PROCEDURES.find((x) => x.id === 'landing');
  assert.equal(landing.mode, 'mission');
  const m = new Mission(T.PDI - 320);
  const names = { V: 'VERB', N: 'NOUN', E: 'ENTR', R: 'RSET', K: 'KEY REL', P: 'PRO' };
  const press = (keys) => { for (const ch of keys) m.dsky.press(names[ch] ?? ch); };
  const run = (seconds, dt = 0.5) => { for (let i = 0; i < seconds / dt; i++) m.advance(dt); };
  const steps = [...landing.steps];
  const step = (label) => {
    const s = steps.shift();
    press(s.keys);
    m.advance(0.1);
    matches(m.dsky.snapshot(), { ...s.expect, lamps: { ...s.expect.lamps, oprErr: false } }, `${label} (${s.keys}):`);
    assert.equal(m.dsky.lamps.oprErr, false, `${label}: no operator error`);
  };
  m.rate = 10;
  run(20);
  step('P63');                       // V37E63E
  run(8);
  step('noun 61');                   // PRO
  run(40);
  assert.equal(m.dsky.program.verb, '99', 'verb 99 asks for the engine');
  step('verb 99');                   // PRO
  m.rate = 1;
  m.jumpTo(T.PDI + 295);
  run(2);
  step('radar');                     // V57E
  step('noun 68');                   // V16N68E
  run(25);
  assert.equal(m.dsky.lamps.prog, true, 'the 1202 alarm has come');
  step('alarm');                     // V05N09E
  step('reset and release');         // R, K
  m.jumpTo(T.TOUCHDOWN + 10);
  run(2);
  step('P68');                       // V37E68E
  assert.equal(steps.length, 0);
});

// The closed-loop landing is flown in tests/landing-sim.test.mjs and, through the page, in the smoke test.
test('the handbook describes the real landing for Eagle only, in its own mode', () => {
  const real = PROCEDURES.find((x) => x.id === 'real-landing');
  assert.equal(real.mode, 'landing');
  assert.deepEqual(real.crafts, ['LM']);
  assert.deepEqual(real.steps.filter((s) => s.keys).map((s) => s.keys), ['P', 'E', 'P', 'V57E', 'V37E68E', 'P']);
});
