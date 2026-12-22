// The powered descent flown by Luminary 099 against simulated hardware:
// unit tests of the hardware models, then one flight from fifteen minutes
// before ignition to the surface, driven through LandingSim the way a crew
// (or a user interface) would drive it.
//
// The flight in the default suite takes about 15 s of wall time. Two more
// complete flights (a manual landing in program 66 and the program alarms of
// the real mission) run only with LANDING_FULL=1; they add about 30 s.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { REG, MCT_PER_SECOND } from '../src/agc/agc.js';
import { LandingSim, ERASABLE, STEP_SECONDS } from '../src/sim/landing-sim.js';
import { Imu, gimbalMatrix, gimbalAngles, GYRO_PULSE_RAD, CDU_COUNTS_PER_REV } from '../src/sim/imu.js';
import { LmVehicle, RCS_JETS, RCS_THRUST_N, RCS_ARM_M, jetPosition, inertia, pivotToCg,
  DPS_RATED_N, DPS_MAX_N, NEWTONS_PER_THROTTLE_PULSE } from '../src/sim/lm-vehicle.js';
import { LandingRadar, antennaToBody, LR_SELECT, CH33, RANGE_LOW_FT_PER_COUNT, RANGE_HIGH_FT_PER_COUNT,
  VX_FT_PER_COUNT, VY_FT_PER_COUNT, VZ_FT_PER_COUNT, VELOCITY_BIAS_COUNTS } from '../src/sim/landing-radar.js';
import { add, scale, dot, cross, norm, unit, sub, mulMV, mulTV, mulMM, transpose, frameY } from '../src/sim/vec.js';
import { buildPadLoad, serialize, PAD_ADDRESS } from '../tools/build-padload.mjs';

const file = (path) => readFileSync(new URL(`../${path}`, import.meta.url));
const padLoad = JSON.parse(file('roms/Luminary099.pdi.json'));
const rope = file('roms/Luminary099.bin');
const symbols = JSON.parse(file('roms/Luminary099.symbols.json'));
const FULL = process.env.LANDING_FULL === '1';
const FOOT = 0.3048, DEG = Math.PI / 180;
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];

// ---- pad load -----------------------------------------------------------------

test('pad load: the committed JSON is what the tool builds from the scenario excerpt', () => {
  const text = file('third_party/nassp/Apollo-11-PDI-T-15m.eagle.scn').toString('utf8');
  assert.equal(serialize(buildPadLoad(text)), file('roms/Luminary099.pdi.json').toString('utf8'));
});

test('pad load: erasable addresses used for telemetry and frames agree with the symbol table', () => {
  for (const [name, address] of Object.entries({ ...ERASABLE, ...PAD_ADDRESS })) {
    assert.equal(address, symbols.erasable[name], name);
  }
});

test('pad load: the true state is consistent with the computer\'s own', () => {
  const { truth, imu, agc } = padLoad;
  const altitude = norm(truth.positionBrcs) - truth.surfaceRadius;
  assert.ok(altitude > 30000 && altitude < 35000, `descent orbit, ${altitude.toFixed(0)} m above the site radius`);
  assert.ok(Math.abs(norm(truth.velocityBrcs) - 1681) < 3, `orbital speed ${norm(truth.velocityBrcs).toFixed(1)} m/s`);
  // The gimbal angles of the scenario's IMU are what the computer's CDU counters hold.
  [REG.CDUX, REG.CDUY, REG.CDUZ].forEach((register, i) => {
    const counts = (imu.gimbalRad[i] / (2 * Math.PI)) * CDU_COUNTS_PER_REV;
    assert.ok(Math.abs(counts - agc.erasable[register]) <= 1, `CDU ${i}: ${counts.toFixed(2)} vs ${agc.erasable[register]}`);
  });
  // The platform's true orientation differs from REFSMMAT by a misalignment of about an arc minute.
  const single = (w) => (w & 0o40000 ? -(~w & 0o37777) : w);
  const refsmmat = Array.from({ length: 9 }, (_, k) => {
    const a = PAD_ADDRESS.REFSMMAT + 2 * k;
    return (single(agc.erasable[a]) * 16384 + single(agc.erasable[a + 1])) / 2 ** 27;
  });
  const error = mulMM(truth.stableMemberBrcs, transpose(refsmmat));
  const angle = Math.hypot(error[5] - error[7], error[6] - error[2], error[1] - error[3]) / 2;
  assert.ok(angle < 0.001, `platform misalignment ${(angle / DEG * 3600).toFixed(0)} arc seconds`);
  assert.ok(Math.abs(norm(truth.moonRateBrcs) - 2.6617e-6) < 1e-9, 'the Moon turns once in 27.3 days');
});

// ---- inertial platform ---------------------------------------------------------

test('IMU: gimbal angles and matrix are inverse to each other', () => {
  for (const angles of [[0.3, -1.2, 0.4], [3.12, 1.858, 0.0219], [-2, 2.5, -0.7]]) {
    gimbalAngles(gimbalMatrix(angles)).forEach((a, i) => assert.ok(Math.abs(a - angles[i]) < 1e-12));
  }
});

test('IMU: turning the vehicle about the inner gimbal axis counts CDUY only', () => {
  const imu = new Imu({ stableMember: IDENTITY, cduCounts: [0, 0, 0] });
  const pulses = { [REG.CDUX]: 0, [REG.CDUY]: 0, [REG.CDUZ]: 0 };
  const count = (register, kind) => { pulses[register] += kind === 'PCDU' ? 1 : -1; };
  // Body turned by +10 degrees about Y: v_body = frameY(10 deg) v_inertial, so body-to-inertial is its transpose.
  for (let step = 1; step <= 1000; step++) {
    imu.step(0.003, transpose(frameY(step * 0.01 * DEG)), [0, 0, 0], count);
  }
  assert.ok(Math.abs(pulses[REG.CDUY] - (10 / 360) * CDU_COUNTS_PER_REV) <= 1, `${pulses[REG.CDUY]} counts for 10 degrees`);
  assert.equal(pulses[REG.CDUX], 0);
  assert.equal(pulses[REG.CDUZ], 0);
  assert.ok(Math.abs(imu.gimbals[1] - 10 * DEG) < 1e-9);
});

test('IMU: the CDU counters cannot follow faster than 6400 counts a second', () => {
  const imu = new Imu({ stableMember: IDENTITY, cduCounts: [0, 0, 0] });
  let n = 0;
  imu.step(0.003, transpose(frameY(90 * DEG)), [0, 0, 0], () => { n++; });
  assert.ok(n <= 21, `${n} counts in 3 ms`);
});

test('IMU: accelerometers count one pulse per cm/s along the stable member axes', () => {
  const imu = new Imu({ stableMember: IDENTITY, cduCounts: [0, 0, 0] });
  const pulses = { [REG.PIPAX]: 0, [REG.PIPAY]: 0, [REG.PIPAZ]: 0 };
  const count = (register, kind) => { if (register in pulses) pulses[register] += kind === 'PINC' ? 1 : -1; };
  // 10 s at 1 m/s^2 along +X and -0.5 m/s^2 along Z, with the body turned any which way.
  for (let i = 0; i < 3333; i++) imu.step(0.003, transpose(frameY(1)), [1, 0, -0.5], count);
  assert.ok(Math.abs(pulses[REG.PIPAX] - 999.9) <= 1, `${pulses[REG.PIPAX]} pulses for 9.999 m/s`);
  assert.equal(pulses[REG.PIPAY], 0);
  assert.ok(Math.abs(pulses[REG.PIPAZ] + 499.95) <= 1);
});

test('IMU: gyro torquing pulses turn the platform by 2^-21 revolution each', () => {
  const imu = new Imu({ stableMember: IDENTITY, cduCounts: [0, 0, 0] });
  const CH14_ENABLE = 0o40, GYRO_Y = 0o200, MINUS = 0o400;
  for (let i = 0; i < 10000; i++) imu.gyroPulse(CH14_ENABLE | GYRO_Y);
  const z = imu.stableMember.slice(6, 9);
  assert.ok(Math.abs(Math.atan2(z[0], z[2]) - 10000 * GYRO_PULSE_RAD) < 1e-7, 'Z axis turned about +Y');
  for (let i = 0; i < 10000; i++) imu.gyroPulse(CH14_ENABLE | GYRO_Y | MINUS);
  assert.ok(Math.abs(imu.stableMember[6]) < 1e-7, 'and back');
  imu.gyroPulse(GYRO_Y);
  assert.ok(Math.abs(imu.stableMember[6]) < 1e-7, 'no torque without the gyro enable bit');
});

// ---- landing radar --------------------------------------------------------------

test('landing radar: scale factors are those the flight software converts with', () => {
  // CONTROLLED_CONSTANTS: HSCAL "SCALES 1.079 FT/BIT TO 2(22)M"; VZSCAL, VYSCAL, VXSCAL scale the sum of
  // five samples of ft/s per bit to m/cs at 2^18 with the low word at 2^-28, a factor 2^10 / 5.
  assert.ok(Math.abs(RANGE_LOW_FT_PER_COUNT * FOOT - 0.3288792) < 1e-6);
  const velocityScale = (ftPerCount) => (ftPerCount * FOOT / 100) * 1024 / 5;
  assert.ok(Math.abs(velocityScale(VZ_FT_PER_COUNT) - 0.5410829105) < 1e-9);
  assert.ok(Math.abs(velocityScale(VY_FT_PER_COUNT) - 0.7565672446) < 1e-9);
  assert.ok(Math.abs(velocityScale(VX_FT_PER_COUNT) - -0.4020043770) < 1e-9);
  assert.equal(VELOCITY_BIAS_COUNTS, 12288);   // LVELBIAS DEC -12288
});

test('landing radar: range and velocity words for a known geometry', () => {
  const radius = 1735418;
  const radar = new LandingRadar();
  const toBody = antennaToBody(24);
  const beam = mulMV(toBody, [-0.4687018041 * 2, 0, -0.1741224271 * 2]);
  assert.ok(Math.abs(norm(beam) - 1) < 1e-6);
  assert.ok(Math.abs(Math.acos(-beam[0]) / DEG - 44.4) < 0.2, 'in position 1 the range beam is 44 degrees off -X');
  assert.ok(beam[2] < 0, 'towards -Z');

  // Antenna 3000 m up with the range beam pointing straight down; velocity given along the antenna axes.
  const velocityAntenna = [-30, 12, 200];
  const place = (height) => radar.step(0.003, scale(beam, -(radius + height)), mulMV(toBody, velocityAntenna.map((v) => v * FOOT)), IDENTITY, radius);
  place(3000);
  assert.ok(Math.abs(radar.rangeFt - 3000 / FOOT) < 0.01);
  assert.equal(radar.read(LR_SELECT.RANGE), Math.trunc(3000 / FOOT / RANGE_HIGH_FT_PER_COUNT));
  assert.equal(radar.read(LR_SELECT.VX), Math.trunc(12288 + 30 / 0.644), 'the X velocity counts backwards');
  assert.equal(radar.read(LR_SELECT.VY), Math.trunc(12288 + 12 / 1.212));
  assert.equal(radar.read(LR_SELECT.VZ), Math.trunc(12288 + 200 / 0.8668));
  // Channel 33 is active low: position 1, both data-good discretes present, high scale.
  assert.equal(radar.channel33() & (CH33.POS1 | CH33.RANGE_GOOD | CH33.VELOCITY_GOOD), 0);
  assert.ok(radar.channel33() & CH33.POS2);
  assert.ok(radar.channel33() & CH33.RANGE_LOW);

  place(500);
  assert.equal(radar.read(LR_SELECT.RANGE), Math.trunc(500 / FOOT / RANGE_LOW_FT_PER_COUNT));
  assert.equal(radar.channel33() & CH33.RANGE_LOW, 0, 'low scale below 2500 ft');

  place(20000);
  assert.ok(radar.channel33() & CH33.RANGE_GOOD, 'no lock beyond 50 000 ft of slant range');
  assert.ok(radar.channel33() & CH33.VELOCITY_GOOD);
});

test('landing radar: the antenna goes to position 2 on the computer\'s command and stays there', () => {
  const radar = new LandingRadar();
  const step = () => radar.step(0.5, [1750000, 0, 0], [0, 0, 0], IDENTITY, 1735418);
  radar.channel12(0o10000);
  for (let i = 0; i < 10; i++) step();
  assert.ok(radar.antennaAngleDeg > 0 && radar.antennaAngleDeg < 24, 'on its way after 5 s');
  assert.ok(radar.channel33() & CH33.POS1 && radar.channel33() & CH33.POS2, 'neither position indicated while moving');
  for (let i = 0; i < 12; i++) step();
  assert.equal(radar.antennaAngleDeg, 0);
  assert.equal(radar.channel33() & CH33.POS2, 0);
  radar.channel12(0);
  step();
  assert.equal(radar.antennaAngleDeg, 0);
});

// ---- vehicle, engine, jets --------------------------------------------------------

function lander(extra = {}) {
  return new LmVehicle({ position: [1750000, 0, 0], velocity: [0, 0, 0], attitude: [1, 0, 0, 0], rate: [0, 0, 0],
    dryMass: 6800, descentPropellant: 8200, descentCapacity: 8360, rcsPropellant: 220, rcsCapacity: 266,
    moonRate: [0, 0, 2.66e-6], surfaceRadius: 1735418, ...extra });
}

test('descent engine: throttle pulses from the computer add to the manual setting', () => {
  const lm = lander();
  for (let i = 0; i < 1000; i++) lm.throttlePulse(1);
  assert.equal(lm.commandedThrottle, 0.1, 'nothing happens while the engine is not armed');
  lm.armed = true;
  for (let i = 0; i < 1000; i++) lm.throttlePulse(1);
  // 1000 pulses are 12 532 N (SCALEFAC), on top of the 10 % minimum.
  assert.ok(Math.abs(lm.commandedThrottle - (0.1 + (1000 * NEWTONS_PER_THROTTLE_PULSE) / DPS_RATED_N)) < 1e-12);
  assert.ok(Math.abs(NEWTONS_PER_THROTTLE_PULSE - 12.532) < 0.001);
  for (let i = 0; i < 300; i++) lm.throttlePulse(-1);
  assert.ok(Math.abs(lm.commandedThrottle - (0.1 + (700 * NEWTONS_PER_THROTTLE_PULSE) / DPS_RATED_N)) < 1e-12);
  for (let i = 0; i < 4096; i++) lm.throttlePulse(1);   // FLATOUT sends 4096
  assert.equal(lm.commandedThrottle, 1, 'saturates');
  lm.autoThrottle = false;
  assert.equal(lm.commandedThrottle, 0.1, 'manual throttle ignores the computer');
  lm.manualThrottle = 0.5;
  assert.ok(Math.abs(lm.commandedThrottle - 0.55) < 1e-12);
});

test('descent engine: thrust builds up after the on command and stops at the fixed throttle point', () => {
  const lm = lander();
  lm.armed = true;
  lm.engineCommand = true;
  for (let i = 0; i < 1000; i++) lm.step(0.003);
  assert.ok(Math.abs(lm.thrust - 0.1 * DPS_RATED_N) < 5, `10 % after 3 s: ${lm.thrust.toFixed(0)} N`);
  for (let i = 0; i < 4096; i++) lm.throttlePulse(1);
  for (let i = 0; i < 1000; i++) lm.step(0.003);
  assert.ok(Math.abs(lm.thrust - DPS_MAX_N) < 1, `full throttle is ${lm.thrust.toFixed(0)} N`);
  const before = lm.descentPropellant;
  for (let i = 0; i < 1000; i++) lm.step(0.003);
  assert.ok(Math.abs((before - lm.descentPropellant) / 3 - DPS_MAX_N / 2955.88868) < 0.01, 'flow is thrust over exhaust velocity');
  lm.engineStop = true;
  for (let i = 0; i < 400; i++) lm.step(0.003);
  assert.equal(lm.thrust, 0);
});

test('descent engine: a positive trim gimbal angle gives a negative angular acceleration', () => {
  // AOSTASK_AND_AOSJOB, LOOP3: "POSITIVE ROTATION, NEGATIVE Q(R)ACCDOT"; pitch trim acts about Y (Q), roll trim about Z (R).
  for (const [gimbal, axis] of [[[0.02, 0], 1], [[0, 0.02], 2]]) {
    const lm = lander({ gimbal });
    lm.armed = true;
    lm.gimbalEnabled = false;
    lm.engineCommand = true;
    for (let i = 0; i < 2000; i++) lm.step(0.003);
    assert.ok(lm.w[axis] < -1e-4, `rate about axis ${axis} is ${lm.w[axis]}`);
    assert.ok(Math.abs(lm.w[3 - axis]) < 1e-6);
  }
});

test('reaction control: every jet policy of the autopilot turns or pushes the way the autopilot assumes', () => {
  const cg = pivotToCg(10000);
  const effect = (channel, code) => {
    let force = [0, 0, 0], torque = [0, 0, 0];
    for (const jet of RCS_JETS) {
      if (jet.channel !== channel || !(code & (1 << (jet.bit - 1)))) continue;
      force = add(force, scale(jet.force, RCS_THRUST_N));
      torque = add(torque, cross(jetPosition(jet, cg), scale(jet.force, RCS_THRUST_N)));
    }
    return { force, torque };
  };
  const u = unit([0, 1, 1]), v = unit([0, -1, 1]);   // ROT-TOUV: U = Q + R, V = R - Q
  const couple = 2 * RCS_THRUST_N * RCS_ARM_M * Math.SQRT2;
  // Q_R-AXIS_RCS_AUTOPILOT, table ALLJETS: "-U 6 13", "-V 2 9", "+U 5 14", "+V 1 10".
  for (const [code, axis, other, sign] of [[0o110, u, v, -1], [0o022, v, u, -1], [0o204, u, v, 1], [0o041, v, u, 1]]) {
    const { force, torque } = effect(5, code);
    assert.ok(Math.abs(dot(torque, axis) - sign * couple) < 1e-6, `code ${code.toString(8)}`);
    assert.ok(Math.abs(dot(torque, other)) < 1e-6 && Math.abs(torque[0]) < 1e-6, 'no cross-coupling');
    assert.ok(norm(force) < 1e-9, 'a pure couple');
  }
  // Table TYPEPOLY: "-X 1 5 9 13", "+X 2 6 10 14".
  for (const [code, sign] of [[0o125, -1], [0o252, 1]]) {
    const { force, torque } = effect(5, code);
    assert.ok(Math.abs(force[0] - sign * 4 * RCS_THRUST_N) < 1e-9);
    assert.ok(norm(torque) < 1e-6);
  }
  // P-AXIS_RCS_AUTOPILOT: "+P 7,15 4,12; -P 8,16 3,11" (channel 6 bits from RCS_FAILURE_MONITOR, 6FAILTAB).
  const bit = (n) => 1 << (RCS_JETS.find((j) => j.jet === n).bit - 1);
  for (const [a, b, sign] of [[7, 15, 1], [4, 12, 1], [8, 16, -1], [3, 11, -1]]) {
    const { force, torque } = effect(6, bit(a) | bit(b));
    assert.ok(Math.abs(torque[0] - sign * 2 * RCS_THRUST_N * RCS_ARM_M) < 1e-6, `jets ${a},${b}`);
    assert.ok(Math.abs(torque[1]) < 1e-6 && Math.abs(torque[2]) < 1e-6 && norm(force) < 1e-9);
  }
  // One jet gives the angular acceleration the autopilot expects (1/ACCS: A/(MASS + C) + B, in pi/4 rad/s^2).
  const expected = (0.0014979264 / (10000 / 65536 - 0.068163) + 0.018791) * (Math.PI / 4);
  assert.ok(Math.abs((RCS_THRUST_N * RCS_ARM_M) / inertia(10000)[1] - expected) < 1e-12);
});

test('vehicle: a coasting lander keeps its orbital energy and angular momentum', () => {
  const r0 = padLoad.truth.positionBrcs, v0 = padLoad.truth.velocityBrcs;
  const lm = lander({ position: r0, velocity: v0 });
  const energy = () => dot(lm.v, lm.v) / 2 - 4.902778e12 / norm(lm.r);
  const e0 = energy(), h0 = norm(cross(lm.r, lm.v));
  for (let i = 0; i < 100000; i++) lm.step(0.003);   // five minutes
  assert.ok(Math.abs(energy() / e0 - 1) < 1e-9);
  assert.ok(Math.abs(norm(cross(lm.r, lm.v)) / h0 - 1) < 1e-9);
});

// ---- the flight -----------------------------------------------------------------

const KEY_NAMES = { V: 'VERB', N: 'NOUN', E: 'ENTR', R: 'RSET', C: 'CLR', K: 'KEY REL' };
const octal = (alarms) => alarms.map((a) => a.toString(8)).join('/');

class Crew {
  constructor() {
    this.sim = new LandingSim({ rope, padLoad });
    this.events = {};
    this.wallStart = Date.now();
    this.simulated = 0;
  }
  step(dt) { this.sim.step(dt); this.simulated += dt; }
  get display() { return this.sim.dsky.snapshot(); }
  /** Type keys given as shorthand, e.g. 'V57E'; P is the PRO key. */
  type(keys) {
    for (const ch of keys) {
      if (ch === 'P') {
        this.sim.pressKey('PRO', true);
        this.step(0.3);
        this.sim.pressKey('PRO', false);
        this.step(0.3);
      } else {
        this.sim.pressKey(KEY_NAMES[ch] ?? ch);
        this.step(0.15);
      }
    }
  }
  /** Step until the predicate holds; returns the seconds waited, or -1 on timeout. */
  until(predicate, timeout, dt = 0.5) {
    for (let t = 0; t <= timeout; t += dt) {
      if (predicate()) return t;
      this.step(dt);
    }
    return -1;
  }
  /** From the restored state to engine ignition, the way the checklist goes. */
  flyToIgnition() {
    const { sim } = this;
    this.step(2);
    sim.setModeControl('auto');
    this.step(1);
    this.type('P');                                  // V50 N18: please perform the attitude manoeuvre
    this.step(4);
    assert.ok(this.until(() => this.display.verb === '50' && this.display.noun === '18', 120) >= 0, 'manoeuvre done');
    this.type('E');                                  // attitude is good
    sim.setEngineArm('descent');
    while (sim.timeToIgnition() > 40) this.step(5);
    const seen = { blank: false, countdown: false };
    const rcsBefore = sim.telemetry().rcsPct;
    while (sim.timeToIgnition() > -1.5) {
      this.step(0.25);
      const d = this.display, toGo = sim.timeToIgnition();
      if (toGo < 34 && toGo > 31 && d.verb === '  ' && d.r1 === '      ') seen.blank = true;
      if (toGo < 28 && toGo > 6 && d.verb === '06' && d.noun === '62') seen.countdown = true;
      if (d.verb === '99' && !this.events.v99) {
        this.events.v99 = toGo;
        this.type('P');                              // engine enable
      }
      if (sim.telemetry().engineOn && this.events.ignition === undefined) {
        this.events.ignition = sim.timeToIgnition();
        this.events.ullage = rcsBefore - sim.telemetry().rcsPct;
      }
    }
    return seen;
  }
  /** One second of the powered descent, with the crew's standing duties. Returns the telemetry. */
  second() {
    this.step(1);
    const { sim, events } = this;
    const t = sim.telemetry(), d = this.display, at = t.sinceIgnition;
    if (!events.throttleUp && t.thrust > 40000) events.throttleUp = at;
    if (!events.lock && t.radar.rangeGood && t.radar.velocityGood) events.lock = { at, altitude: t.altitude };
    if (events.lock && !events.v57 && !d.lamps.alt && !d.lamps.vel && at > events.lock.at + 5) {
      this.type('V57E');                             // accept the landing radar
      events.v57 = at;
    }
    if (events.throttleUp && !events.throttleDown && t.thrust < 30000) {
      events.throttleDown = { at, altitude: t.altitude, speed: t.horizontalSpeed };
    }
    if (!events.p64 && t.program === 64) events.p64 = { at, altitude: t.altitude, speed: t.horizontalSpeed, pitch: t.pitchDeg };
    if (events.p64 && !events.pitchOver && at > events.p64.at + 10) events.pitchOver = events.p64.pitch - t.pitchDeg;
    if (!events.p65 && t.program === 65) events.p65 = { at, altitude: t.altitude };
    if (!events.p66 && t.program === 66) events.p66 = { at, altitude: t.altitude };
    if (d.lamps.prog) {
      (events.alarms ??= []).push({ at, program: t.program, code: t.alarms[0].toString(8) });
      this.type('RK');
    }
    return t;
  }
  /** After touchdown: engine stop, disarm, landing confirmation. */
  confirmLanding() {
    this.sim.setEngineStop(true);
    this.sim.setAca(0, 0, 0);
    this.step(2);
    this.sim.setEngineArm('off');
    this.type('V37E68E');
    return this.until(() => this.display.prog === '68' && this.display.verb === '06' && this.display.noun === '43', 180, 1);
  }
}

const flight = new Crew();

test('M1 exact resume: the restored computer shows P63 with flashing V50 N18 and keeps time', () => {
  const { sim } = flight;
  const clock = sim.missionTime;
  assert.ok(Math.abs(clock - padLoad.missionTime) < 1, `computer clock ${clock} against mission time ${padLoad.missionTime}`);
  flight.step(3);
  const d = flight.display;
  assert.deepEqual({ prog: d.prog, verb: d.verb, noun: d.noun, r1: d.r1, r2: d.r2, r3: d.r3 }, padLoad.dsky);
  assert.equal(padLoad.dsky.r1, '+17736');
  assert.equal(padLoad.dsky.r2, '+28638');
  assert.equal(padLoad.dsky.r3, '+35976');
  assert.equal(d.lamps.restart, false);
  assert.equal(d.lamps.prog, false);
  let flashed = false;
  for (let i = 0; i < 20; i++) {
    flight.step(0.1);
    flashed ||= flight.display.verbNounBlank;
  }
  assert.ok(flashed, 'verb and noun flash');
  assert.equal(sim.agc.restarts, 0);
  assert.ok(Math.abs(sim.missionTime - clock - 5) < 0.02, 'TIME2/TIME1 advance in real time');
  const t = sim.telemetry();
  assert.equal(t.program, 63);
  assert.deepEqual(t.alarms, [0, 0, 0]);
  assert.ok(Math.abs(t.timeToIgnition - 896) < 2, `ignition in ${t.timeToIgnition.toFixed(1)} s`);
  // The CDU counters in the computer follow the simulated gimbals.
  [REG.CDUX, REG.CDUY, REG.CDUZ].forEach((register, i) => {
    const counts = ((t.gimbalDeg[i] + 360) % 360) / 360 * CDU_COUNTS_PER_REV;
    assert.ok(Math.abs(counts - sim.agc.mem[register]) <= 2, `CDU ${i}`);
  });
});

test('M2 pre-ignition: manoeuvre, countdown, ullage and ignition on the computer\'s command', (t) => {
  const { sim, events } = flight;
  const seen = flight.flyToIgnition();
  t.diagnostic(`V99 at T-${events.v99.toFixed(1)} s, engine on ${(-events.ignition).toFixed(2)} s after TIG, ullage ${events.ullage.toFixed(2)} % RCS`);
  assert.ok(seen.blank, 'the display goes blank from 35 to 30 s before ignition');
  assert.ok(seen.countdown, 'V06 N62 counts down');
  assert.ok(Math.abs(events.v99 - 5) < 0.6, `V99 came up ${events.v99.toFixed(1)} s before ignition`);
  assert.ok(Math.abs(events.ignition) < 0.5, `engine on ${(-events.ignition).toFixed(2)} s after the computer's ignition time`);
  assert.ok(events.ullage > 0.5, `ullage burned ${events.ullage.toFixed(2)} % of the RCS propellant`);
  flight.step(3);
  const early = sim.telemetry(), speedEarly = Number(flight.display.r1);
  assert.equal(flight.display.noun, '63');
  assert.ok(Math.abs(early.thrust - 0.1 * DPS_RATED_N) < 300, `10 % thrust: ${early.thrust.toFixed(0)} N`);
  const pipaEarly = sim.imu.pipaTotal.slice();
  flight.step(10);
  const dv = Math.hypot(...sim.imu.pipaTotal.map((p, i) => p - pipaEarly[i])) * 0.01;
  assert.ok(Math.abs(dv - (10 * early.thrust) / early.mass) < 0.15, `accelerometers counted ${dv.toFixed(2)} m/s in 10 s`);
  assert.ok(Number(flight.display.r1) < speedEarly, 'V06 N63 shows the speed falling');
  for (let i = 0; i < 20; i++) flight.second();
  assert.ok(Math.abs(events.throttleUp - 27) < 2.5, `throttle-up ${events.throttleUp.toFixed(0)} s after ignition`);
  assert.ok(Math.abs(sim.telemetry().thrust - DPS_MAX_N) < 100);
  assert.deepEqual(sim.telemetry().alarms, [0, 0, 0]);
  assert.equal(sim.agc.restarts, 0);
});

test('M3 braking and approach: radar lock, V57, throttle recovery, P64 and pitch-over', (ctx) => {
  const { sim, events } = flight;
  let t;
  do { t = flight.second(); } while (!(events.p64 && events.pitchOver !== undefined) && t.sinceIgnition < 600);
  ctx.diagnostic(`throttle-up ${events.throttleUp.toFixed(0)} s; radar lock ${events.lock.at.toFixed(0)} s at ${events.lock.altitude.toFixed(0)} m; V57 ${events.v57.toFixed(0)} s; `
    + `throttle-down ${events.throttleDown.at.toFixed(0)} s at ${events.throttleDown.altitude.toFixed(0)} m, ${events.throttleDown.speed.toFixed(0)} m/s; `
    + `P64 ${events.p64.at.toFixed(0)} s at ${events.p64.altitude.toFixed(0)} m, ${events.p64.speed.toFixed(0)} m/s, pitch-over ${events.pitchOver.toFixed(1)} deg`);
  assert.ok(events.lock.at > 300 && events.lock.at < 400, `radar lock ${events.lock.at.toFixed(0)} s after ignition`);
  assert.ok(events.lock.altitude > 8000 && events.lock.altitude < 9500, `at ${events.lock.altitude.toFixed(0)} m, once the computer has yawed the windows up`);
  assert.ok(events.v57 < events.lock.at + 15, 'ALT and VEL lamps went out and V57 was keyed');
  assert.ok(events.throttleDown.at > 380 && events.throttleDown.at < 440, `throttle recovery at ${events.throttleDown.at.toFixed(0)} s`);
  assert.ok(events.p64.at > 460 && events.p64.at < 520, `P64 at ${events.p64.at.toFixed(0)} s`);
  assert.ok(events.p64.altitude > 1900 && events.p64.altitude < 2700, `high gate at ${events.p64.altitude.toFixed(0)} m`);
  assert.ok(events.pitchOver > 8, `pitched over by ${events.pitchOver.toFixed(1)} degrees`);
  assert.equal(flight.display.noun, '64');
  flight.until(() => sim.telemetry().radar.antennaAngleDeg === 0, 12);
  assert.equal(sim.telemetry().radar.antennaAngleDeg, 0, 'the computer has put the radar antenna in position 2');
  assert.equal(events.alarms, undefined, 'no program alarm');
  assert.equal(sim.agc.restarts, 0);
  // The computer's own altitude (R3 of N64, feet, up to two seconds old) has converged on the radar's.
  const shown = Number(flight.display.r3) * FOOT, truth = sim.telemetry().altitude;
  assert.ok(Math.abs(shown - truth) < 0.08 * truth, `computer ${shown.toFixed(0)} m, truth ${truth.toFixed(0)} m`);
});

test('M4 landing: the automatic landing program P65 sets Eagle down, and P68 confirms it', (ctx) => {
  const { sim, events } = flight;
  let t;
  do { t = flight.second(); } while (!t.touchdown && t.sinceIgnition < 800);
  const td = t.touchdown;
  assert.ok(td, 'touchdown');
  ctx.diagnostic(`P65 ${events.p65?.at.toFixed(0)} s at ${events.p65?.altitude.toFixed(0)} m; touchdown ${t.sinceIgnition.toFixed(0)} s: sink ${(-td.verticalSpeed).toFixed(2)} m/s, drift ${td.horizontalSpeed.toFixed(2)} m/s, `
    + `tilt ${(td.tiltRad / DEG).toFixed(2)} deg, propellant ${td.descentPropellant.toFixed(0)} kg (${t.fuelPct.toFixed(1)} %), RCS ${t.rcsPct.toFixed(1)} %, `
    + `site ${t.alongTrack.toFixed(0)} m ahead and ${t.crossTrack.toFixed(0)} m to the right`);
  assert.ok(events.p65 && events.p65.altitude < 60, `P65 from ${events.p65.altitude.toFixed(0)} m`);
  assert.ok(-td.verticalSpeed < 3 && -td.verticalSpeed > 0.3, `sink rate ${(-td.verticalSpeed).toFixed(2)} m/s`);
  assert.ok(td.horizontalSpeed < 1.5, `drift ${td.horizontalSpeed.toFixed(2)} m/s`);
  assert.ok(td.tiltRad < 3 * DEG, `tilt ${(td.tiltRad / DEG).toFixed(2)} degrees`);
  assert.ok(td.descentPropellant > 300, `${td.descentPropellant.toFixed(0)} kg of propellant left`);
  const miss = Math.hypot(t.alongTrack, t.crossTrack);
  assert.ok(miss < 3000, `${miss.toFixed(0)} m from the computer's landing site`);
  assert.equal(events.alarms, undefined, 'no program alarm on the way down');
  assert.equal(sim.agc.restarts, 0);
  const view = sim.view();
  assert.equal(view.outcome, 'landed');
  assert.match(view.verdict, /^Sauber gelandet/);
  assert.equal(view.h, 0);

  assert.ok(flight.confirmLanding() >= 0, 'P68 shows V06 N43');
  assert.equal(sim.telemetry().thrust, 0);
  // Latitude and longitude of the landing site, in hundredths of a degree: 0.69 N, 23.72 E.
  assert.ok(Math.abs(Number(flight.display.r1) - 69) <= 2, flight.display.r1);
  assert.ok(Math.abs(Number(flight.display.r2) - 2372) <= 3, flight.display.r2);

  const speed = flight.simulated / ((Date.now() - flight.wallStart) / 1000);
  ctx.diagnostic(`P68 shows ${flight.display.r1} ${flight.display.r2}; ${flight.simulated.toFixed(0)} s simulated at ${speed.toFixed(0)} times real time`);
  // Around 100 on a developer machine; the floor is low because shared CI runners are slow and noisy.
  assert.ok(speed > 8, `the simulation ran at ${speed.toFixed(0)} times real time`);
});

test('time: stepping is deterministic, and one long step equals many short ones', () => {
  const run = (steps, dt) => {
    const sim = new LandingSim({ rope, padLoad });
    for (let i = 0; i < steps; i++) sim.step(dt);
    return sim;
  };
  const a = run(40, 0.25), b = run(40, 0.25), c = run(1, 10);
  assert.equal(a.agc.cycleCounter, b.agc.cycleCounter);
  assert.deepEqual(a.vehicle.r, b.vehicle.r);
  assert.deepEqual(Array.from(a.agc.mem.subarray(0, 2048)), Array.from(b.agc.mem.subarray(0, 2048)));
  assert.ok(Math.abs(a.agc.cycleCounter - c.agc.cycleCounter) <= 1);
  assert.ok(norm(sub(a.vehicle.r, c.vehicle.r)) < 6, 'at most one 3 ms step apart');
  assert.ok(Math.abs(STEP_SECONDS - 0.003) < 1e-15 && Math.abs(MCT_PER_SECOND * STEP_SECONDS - 256) < 1e-9);
});

test('hand controller: a stick deflection commands a body rate in attitude hold', () => {
  const sim = new LandingSim({ rope, padLoad });
  sim.step(3);
  sim.setAca(0.25, 0, 0);                             // a quarter pitch-up: 11 counts, about 2.2 deg/s
  sim.step(3);
  const rate = sim.telemetry().bodyRateDeg;
  assert.ok(Math.abs(rate[1] - 2.1) < 0.4, `pitch rate ${rate[1].toFixed(2)} deg/s`);
  assert.ok(Math.abs(rate[0]) < 0.1 && Math.abs(rate[2]) < 0.1);
  sim.setAca(0, 0, 0);
  sim.step(4);
  assert.ok(Math.abs(sim.telemetry().bodyRateDeg[1]) < 0.1, 'back in detent the autopilot stops the rotation');
});

// ---- the long flights -------------------------------------------------------------

/** A pilot for program 66: flies attitude with the stick to kill the drift and clicks the rate of descent down. */
function pilot(sim) {
  const clamp = (v, limit) => Math.max(-limit, Math.min(limit, v));
  // The stick deflection that commands a rate (Q_R-AXIS_RCS_AUTOPILOT: rate = A (46 + 4 |counts|) counts, 20 deg/s at 42).
  const stick = (rate) => {
    let counts = 0;
    while (counts < 42 && (20 * (46 + 4 * counts) * counts) / 8988 < Math.abs(rate)) counts++;
    return (Math.sign(rate) * counts) / 42;
  };
  let commanded = null, lastClick = -1;
  return (dt, elapsed) => {
    const v = sim.vehicle, b = v.bodyToInertial, up = unit(v.r);
    const ground = sub(v.v, v.surfaceVelocity(v.r));
    const upBody = mulTV(b, up), speedBody = mulTV(b, ground);
    const pitch = Math.atan2(upBody[2], upBody[0]), roll = Math.atan2(-upBody[1], upBody[0]);
    const wantPitch = clamp(0.06 * speedBody[2], 0.21), wantRoll = clamp(-0.06 * speedBody[1], 0.21);
    sim.setAca(stick(clamp(1.2 * (wantPitch - pitch) / DEG, 6)), stick(clamp(1.2 * (wantRoll - roll) / DEG, 6)), 0);
    const h = sim.telemetry().altitude;
    const want = h > 60 ? -3 : h > 20 ? -1.5 : -0.9;
    commanded ??= dot(ground, up);
    if (elapsed - lastClick > 0.5 && Math.abs(want - commanded) > 0.2) {
      const click = want > commanded ? 1 : -1;
      sim.rodClick(click);
      commanded += click * FOOT;
      lastClick = elapsed;
    }
  };
}

test('M4 landing in P66: attitude hold, rate-of-descent switch and a pilot on the stick', { skip: !FULL }, (ctx) => {
  const crew = new Crew();
  const { sim, events } = crew;
  crew.flyToIgnition();
  let t;
  do { t = crew.second(); } while (!(t.program === 64 && t.altitude < 150) && t.sinceIgnition < 700);
  sim.setModeControl('attHold');
  sim.rodClick(1);
  const fly = pilot(sim);
  for (let elapsed = 0; !t.touchdown && elapsed < 200; elapsed += 0.1) {
    crew.step(0.1);
    fly(0.1, elapsed);
    t = sim.telemetry();
    if (t.program === 66 && !events.p66) events.p66 = { at: t.sinceIgnition, altitude: t.altitude };
  }
  const td = t.touchdown;
  assert.ok(td, 'touchdown');
  ctx.diagnostic(`P66 ${events.p66?.at.toFixed(0)} s at ${events.p66?.altitude.toFixed(0)} m; touchdown ${t.sinceIgnition.toFixed(0)} s: sink ${(-td.verticalSpeed).toFixed(2)} m/s, `
    + `drift ${td.horizontalSpeed.toFixed(2)} m/s, tilt ${(td.tiltRad / DEG).toFixed(2)} deg, propellant ${td.descentPropellant.toFixed(0)} kg, RCS ${t.rcsPct.toFixed(1)} %`);
  assert.ok(events.p66 && events.p66.altitude > 100, `P66 from ${events.p66?.altitude.toFixed(0)} m, two seconds after the first click`);
  assert.equal(events.p65, undefined, 'P65 never ran');
  assert.ok(-td.verticalSpeed < 1.5, `sink rate ${(-td.verticalSpeed).toFixed(2)} m/s as clicked down with the switch`);
  assert.ok(td.horizontalSpeed < 1.5, `drift ${td.horizontalSpeed.toFixed(2)} m/s`);
  assert.ok(td.tiltRad < 6 * DEG);
  assert.ok(td.descentPropellant > 300);
  assert.equal(events.alarms, undefined);
  assert.equal(sim.agc.restarts, 0);
  assert.equal(sim.view().outcome, 'landed');
  assert.ok(crew.confirmLanding() >= 0, 'P68');
});

test('M5 program alarms: with the rendezvous radar switch in SLEW the executive overflows, in LGC it does not', { skip: !FULL }, (ctx) => {
  const fly = (position) => {
    const crew = new Crew();
    crew.sim.setRendezvousRadarSwitch(position);
    crew.flyToIgnition();
    let t, monitor = false;
    do {
      t = crew.second();
      if (!monitor && crew.events.v57 && t.sinceIgnition > 365) {
        crew.type('V16N68E');                        // the crew calls up the range and time-to-go monitor
        monitor = true;
      }
    } while (!t.touchdown && t.sinceIgnition < 800);
    return { crew, t };
  };
  const slew = fly('slew');
  const alarms = slew.crew.events.alarms ?? [];
  ctx.diagnostic(`alarms (code@seconds after ignition, program): ${alarms.map((a) => `${a.code}@${a.at.toFixed(0)} P${a.program}`).join(', ')}; `
    + `touchdown sink ${(-slew.t.touchdown.verticalSpeed).toFixed(2)} m/s, drift ${slew.t.touchdown.horizontalSpeed.toFixed(2)} m/s`);
  assert.ok(alarms.length >= 2, 'more than one alarm');
  // 1202 is "executive overflow, no core sets", 1201 "no VAC areas"; which comes first depends on what was queued.
  assert.equal(alarms[0].program, 63);
  assert.ok(alarms[0].at > 365 && alarms[0].at < 400, `first alarm ${alarms[0].at.toFixed(0)} s after ignition`);
  assert.ok(alarms.every((a) => a.code === '1202' || a.code === '1201'), 'only executive overflows');
  assert.ok(alarms.some((a) => a.program === 64), 'and again in the approach phase');
  assert.equal(slew.crew.sim.agc.restarts, 0, 'software restarts only: the hardware never tripped');
  assert.ok(slew.t.touchdown && -slew.t.touchdown.verticalSpeed < 3 && slew.t.touchdown.horizontalSpeed < 1.5, 'and Eagle still lands');

  const lgc = fly('lgc');
  assert.equal(lgc.crew.events.alarms, undefined, 'the same flight without the stolen cycles has no alarm');
  assert.ok(lgc.t.touchdown);
});

// ---- found by the independent audit ----

test('inputs: a step of no usable length is ignored instead of freezing the simulation', () => {
  const sim = new LandingSim({ rope, padLoad });
  sim.step(NaN);
  sim.step(-1);
  sim.step(Infinity);
  const before = sim.missionTime;
  sim.step(2);
  assert.ok(Math.abs(sim.missionTime - before - 2) < 0.02, 'the clock still runs');
});

test('inputs: a throttle setting that is not a number means the idle stop, never NaN thrust', () => {
  const sim = new LandingSim({ rope, padLoad });
  sim.setManualThrottle(NaN);
  assert.equal(sim.vehicle.manualThrottle, 0);
});

test('inputs: only the position SLEW of the rendezvous radar switch injects the fault', () => {
  const sim = new LandingSim({ rope, padLoad });
  for (const position of ['LGC', 'off', 'auto', undefined]) {
    sim.setRendezvousRadarSwitch(position);
    assert.equal(sim.rendezvousRadarSwitch, 'lgc', String(position));
  }
  sim.setRendezvousRadarSwitch('slew');
  assert.equal(sim.rendezvousRadarSwitch, 'slew');
});

test('inputs: the rate-of-descent switch has to be released before it can click again', () => {
  const sim = new LandingSim({ rope, padLoad });
  sim.step(0.5);
  assert.equal(sim.rodClick(+1), true);
  sim.step(0.02);
  assert.equal(sim.rodClick(+1), false, 'still closed 20 ms later');
  assert.equal(sim.rodClick(0), false, 'no direction, no click');
  sim.step(0.2);
  assert.equal(sim.rodClick(-1), true);
});

test('view: the hover time left never goes below zero', () => {
  const sim = new LandingSim({ rope, padLoad });
  sim.vehicle.descentPropellant = 0;
  assert.equal(sim.view().fuelSeconds, 0);
});
