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

// ---- the code tables at the end of the same listing section, and the V37 program table ----
const alarm = (ref, code) => ref.alarms.filter((a) => a.code === code);

test('alarm codes carry the listing wording, their abort mark and who sets them', () => {
  assert.deepEqual(alarm(lm, '01202'), [{ code: '01202', mark: '*', text: 'EXECUTIVE OVERFLOW - NO CORE SETS', setBy: 'EXEC' }]);
  assert.deepEqual(alarm(lm, '01201'), [{ code: '01201', mark: '*', text: 'EXECUTIVE OVERFLOW - NO VAC AREAS', setBy: 'EXEC' }]);
  assert.deepEqual(alarm(cm, '01202'), [{ code: '01202', mark: '*', text: 'EXECUTIVE OVERFLOW-NO CORE SETS', setBy: 'EXEC', routine: 'BAILOUT' }]);
  assert.deepEqual(alarm(cm, '01102'), [{ code: '01102', mark: '', text: 'CMC SELF TEST ERROR', setBy: '', routine: 'ALARM2' }]);
  assert.deepEqual(alarm(lm, '00514'), [{ code: '00514', mark: 'P', text: 'RR GOES OUT OF AUTO MODE WHILE IN USE', setBy: 'P20' }]);
});

test('alarm descriptions that run over several lines are joined', () => {
  assert.deepEqual(alarm(lm, '01107'), [{ code: '01107', mark: '', text: 'PHASE TABLE FAILURE. ASSUME ERASABLE MEMORY IS SUSPECT.', setBy: 'RESTART' }]);
  assert.equal(alarm(cm, '01107')[0].text, 'PHASE TABLE FAILURE. ASSUME ERASABLE MEMORY IS DESTROYED');
  assert.deepEqual(alarm(lm, '00206'), [{ code: '00206', mark: '', text: 'ZERO ENCODE NOT ALLOWED WITH COARSE ALIGN + GIMBAL LOC', setBy: 'IMU MODE SWITCHING' }]);
  assert.equal(alarm(lm, '00401')[0].setBy, 'INF ALIGN, IMU-2, FINDCDUW');
  assert.equal(alarm(lm, '01204')[0].text, 'WAITLIST, VARDELAY, FIXDELAY, OR LONGCALL CALLED WITH ZERO OR NEGATIVE DELTA-TIME');
  assert.equal(alarm(lm, '01407')[0].text, 'VG INCREASING (DELTA-V ACCUMULATED .GT. 90 DEGREES AWAY FROM DESIRED THRUST VECTOR.)');
  assert.equal(alarm(lm, '01407')[0].setBy, 'S40.8');
  assert.deepEqual(alarm(lm, '01601'), [{ code: '01601', mark: '', text: 'BAD IMU TORQUE', setBy: 'OPT PRE ALIGN CALIB, IMU 4 (LEM)' }]);
  assert.equal(alarm(cm, '00115')[0].text, 'OPTICS TORQUE REQUESTWITH SWITCH NOT AT CGC');
});

test('an alarm code the listing gives twice stays two entries', () => {
  assert.deepEqual(alarm(lm, '01406').map((a) => [a.mark, a.setBy]), [['', 'DESCENT GUIDANCE EQS.'], ['**', 'IGNITION ALGORITHM']]);
});

test('every line of the alarm tables that starts with a code is accounted for', () => {
  // Counted in the listings: lines "# nnnnn" in the alarm section, less the continuation lines that repeat their code.
  assert.equal(lm.alarms.length, 87);
  assert.equal(cm.alarms.length, 75);
  for (const ref of [lm, cm]) {
    for (const a of ref.alarms) {
      assert.match(a.code, /^[0-7]{5}$/);
      assert.ok(a.text.length > 5, `${a.code}: ${a.text}`);
      assert.ok(['', '*', '**', 'P'].includes(a.mark), `${a.code}: ${a.mark}`);
    }
  }
  assert.match(lm.alarmLegend['*'], /SOFTWARE RESTART/);
  assert.match(lm.alarmLegend['**'], /PROGRAM GOING TO R00/);
  assert.match(lm.alarmLegend.P, /PRIORITY ALARM/);
  assert.match(cm.alarmLegend['*'], /ABORT TYPE/);
});

test('checklist codes for V50 N25', () => {
  assert.deepEqual(lm.checklist.filter((c) => c.code === '00014'), [
    { code: '00014', action: 'PROCEED', text: 'DO IMU FINE ALIGN ROUTINE', programs: 'P51, P63, P57' },
    { code: '00014', action: 'ENTER', text: 'DO LANDING SITE DETERMINATION (N89DISP)', programs: 'P57OPTION2' },
  ]);
  assert.deepEqual(lm.checklist.find((c) => c.code === '00203'),
    { code: '00203', action: 'SWITCH', text: 'GUID CONTROL TO GNC, MODE TO AUTO... ALSO THR CONT TO AUTO', programs: 'P12, P42, P71, P40, P63, P70' });
  assert.deepEqual(lm.checklist.find((c) => c.code === '00500'), { code: '00500', action: 'SWITCH', text: 'LR ANTENNA TO POSITION 1', programs: 'P63' });
  assert.deepEqual(cm.checklist.find((c) => c.code === '00062'), { code: '00062', action: 'SWITCH', text: 'AGC POWER DOWN', programs: '' });
  assert.equal(lm.checklist.length, 9);
  assert.equal(cm.checklist.length, 9);
  assert.deepEqual(Object.keys(lm.checklistLegend), ['SWITCH', 'PERFORM', 'KEY IN']);
  assert.equal(cm.checklistLegend.PERFORM, 'DENOTES START OR END OF A TASK');
});

test('option codes for V04 N06', () => {
  assert.deepEqual(lm.options.find((o) => o.code === '00001'),
    { code: '00001', purpose: 'SPECIFY IMU ORIENTATION', input: '1=PREF 2=NOM 3=REFSMMAT 4=LAND SITE', programs: 'P52', applicability: 'ALL' });
  assert.deepEqual(cm.options.find((o) => o.code === '00007'),
    { code: '00007', purpose: 'SPECIFY PROPULSION SYSTEM', input: '1=SPS 2=RCS', programs: 'P37', applicability: 'COLOSSUS' });
  assert.equal(cm.options.find((o) => o.code === '00012').input, '1=NO ORBIT CHANGE 2=CHANGE ORBIT TO PASS OVER LM');
  assert.equal(lm.options.length, 8);
  assert.equal(cm.options.length, 10);
  assert.match(lm.optionNote, /^THE SPECIFIED OPTION CODES .* THE OPTION HE DESIRES\.$/);
});

test('the major modes that verb 37 accepts come from the PREMM1 table', () => {
  // NOV37MM in Luminary is "DEC 29": thirty major modes besides P00.
  assert.equal(lm.programs.length, 31);
  assert.deepEqual(lm.programs.slice(0, 5), ['00', '06', '12', '20', '21']);
  for (const p of ['63', '68', '57', '31']) assert.ok(lm.programs.includes(p), p);
  for (const p of ['64', '66', '70', '11']) assert.ok(!lm.programs.includes(p), p);   // entered by the program itself or by the abort buttons
  assert.equal(cm.programs.length, 34);
  for (const p of ['01', '17', '23', '37', '61', '62', '77']) assert.ok(cm.programs.includes(p), p);
  for (const p of ['02', '11', '63', '67']) assert.ok(!cm.programs.includes(p), p);
});
