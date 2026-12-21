// Eagle's powered descent, from engine ignition (PDI) to the surface.
//
// The braking phase (program 63) and the approach (program 64) follow a
// reference profile built from the altitudes, rates and speeds the crew read
// out on the way down. Once the crew takes over (program 66) the lander is
// integrated as a point mass under lunar gravity: the rate-of-descent switch
// sets a sink rate that the throttle holds, exactly as P66 did, and pitch
// trades thrust between holding altitude and changing forward speed.

import { keyframes } from './model.js';

export const BOULDER_FIELD = Object.freeze({ from: -150, to: 170 });   // metres around the autopilot's aim point
export const HISTORIC_TOUCHDOWN_X = 350;
export const HIGH_GATE = 507;      // seconds after ignition: program 64
export const FOOT = 0.3048;

const G_MOON = 1.622;
const MASS = 7200;                 // kg near touchdown
const MAX_ACCEL = 45000 / MASS;    // full-throttle descent engine
const EXHAUST_VELOCITY = 311 * 9.80665;
const USABLE_PROPELLANT = 8100;    // kg
const HOVER_BURN_PCT = (MASS * G_MOON / EXHAUST_VELOCITY / USABLE_PROPELLANT) * 100;   // % per second
const BINGO_RESERVE = 20;          // seconds of hover kept back for an abort

// [seconds after ignition, value]
const REF_H = [[0, 15240], [26, 15200], [120, 14600], [240, 12600], [317, 10300], [385, 7600], [440, 5600],
  [480, 3800], [507, 2290], [540, 1250], [554, 950], [578, 580], [600, 330], [615, 122], [640, 60], [665, 20],
  [690, 3], [694, 0]];
const REF_VX = [[0, 1695], [26, 1690], [120, 1500], [240, 1150], [317, 880], [385, 600], [440, 400], [480, 250],
  [507, 155], [540, 80], [554, 62], [578, 40], [600, 27], [615, 17.7], [640, 9], [665, 2.5], [690, 0.3], [694, 0]];
const REF_VZ = [[0, -1], [26, -2], [120, -10], [240, -25], [317, -32], [385, -40], [440, -44], [480, -45],
  [507, -40], [540, -24], [554, -20], [578, -13], [600, -8.5], [615, -2.7], [640, -2.2], [665, -1.2],
  [690, -0.9], [694, -0.9]];
const REF_PITCH = [[0, 86], [120, 82], [240, 76], [317, 70], [385, 64], [480, 57], [507, 52], [520, 40],
  [578, 30], [600, 24], [615, 16], [640, 9], [665, 3], [690, 0]];
const REF_THROTTLE = [[0, 0.1], [26, 0.1], [27, 0.925], [385, 0.925], [386, 0.57], [507, 0.5], [578, 0.38],
  [615, 0.3], [694, 0.27]];
const REF_FUEL = [[0, 100], [26, 99.5], [385, 31.6], [507, 19.8], [615, 8.6], [694, 8.6 - 79 * HOVER_BURN_PCT]];
const REF_END = 694;

// Downrange position relative to where the reference profile comes down, by integrating speed backwards.
const REF_X = (() => {
  const frames = [[REF_END, 0]];
  let x = 0;
  for (let t = REF_END; t > 0; t -= 1) {
    x -= (keyframes(REF_VX, t) + keyframes(REF_VX, t - 1)) / 2;
    frames.unshift([t - 1, x]);
  }
  return frames;
})();

const ALARMS = [[317, 1202], [357, 1202], [554, 1201], [578, 1202]];
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const de = (v) => v.toFixed(1).replace('.', ',');

/**
 * @typedef {object} DescentState
 * @property {number} t seconds since ignition
 * @property {'63'|'64'|'66'} prog
 * @property {number} x metres along track relative to the autopilot's aim point
 * @property {number} h altitude in metres
 * @property {number} vx forward speed, m/s
 * @property {number} vz vertical speed, m/s, up positive
 * @property {number} pitchDeg 0 upright, 90 engine pointing ahead
 * @property {number} throttle 0..1
 * @property {number} fuelPct
 * @property {number} fuelSeconds seconds of hover left before the abort reserve
 * @property {number} rodRate sink rate the crew has commanded, m/s (program 66)
 * @property {boolean} manual
 * @property {boolean} autopilot the simulator flies program 66 the way Armstrong did
 * @property {boolean} dust
 * @property {null|'landed'|'damaged'|'crashed'} outcome
 * @property {string} verdict one sentence on how the landing went
 */

export class Descent {
  constructor() {
    /** Called with 1201 or 1202 when the computer raises a program alarm. */
    this.onAlarm = null;
    /** Called with 'p64', 'p66', 'fuel60', 'fuel30', 'bingo', 'contact'. */
    this.onEvent = null;
    this.alarmIndex = 0;
    this.pitchTarget = 0;
    /** @type {DescentState} */
    this.state = {
      t: 0, prog: '63', x: 0, h: 0, vx: 0, vz: 0, pitchDeg: 0, throttle: 0, fuelPct: 100, fuelSeconds: Infinity,
      rodRate: 0, manual: false, autopilot: false, dust: false, outcome: null, verdict: '',
    };
    this.followReference(0);
  }

  emit(name) { if (this.onEvent) this.onEvent(name); }

  followReference(t) {
    const s = this.state;
    s.t = t;
    s.h = keyframes(REF_H, t);
    s.vx = keyframes(REF_VX, t);
    s.vz = keyframes(REF_VZ, t);
    s.x = keyframes(REF_X, t);
    s.pitchDeg = keyframes(REF_PITCH, t);
    s.throttle = keyframes(REF_THROTTLE, t);
    s.fuelPct = keyframes(REF_FUEL, t);
  }

  /** Advance by dt seconds of flight. */
  step(dt) {
    const s = this.state;
    if (s.outcome) return;
    const steps = Math.max(1, Math.ceil(dt / 0.05));
    const h = dt / steps;
    for (let i = 0; i < steps && !s.outcome; i++) {
      if (s.manual) this.integrate(h);
      else {
        this.followReference(Math.min(s.t + h, REF_END));
        if (s.prog === '63' && s.t >= HIGH_GATE) {
          s.prog = '64';
          this.emit('p64');
        }
        if (s.t >= REF_END) this.touchDown();
      }
      while (this.alarmIndex < ALARMS.length && s.t >= ALARMS[this.alarmIndex][0]) {
        if (this.onAlarm) this.onAlarm(ALARMS[this.alarmIndex][1]);
        this.alarmIndex++;
      }
      this.watchFuel();
      s.dust = s.h < 25 && s.throttle > 0 && !s.outcome;
    }
  }

  watchFuel() {
    const s = this.state;
    const before = s.fuelSeconds;
    s.fuelSeconds = s.fuelPct / HOVER_BURN_PCT - BINGO_RESERVE;
    if (s.prog === '63') return;
    for (const [mark, name] of [[60, 'fuel60'], [30, 'fuel30'], [0, 'bingo']]) {
      if (before > mark && s.fuelSeconds <= mark) this.emit(name);
    }
  }

  /** The crew takes the controls: program 66. Only possible once the approach phase has begun. */
  takeOver() {
    const s = this.state;
    if (s.manual) return true;
    if (s.prog === '63' || s.outcome) return false;
    s.manual = true;
    s.prog = '66';
    s.rodRate = Math.round(s.vz / FOOT) * FOOT;
    this.pitchTarget = s.pitchDeg;
    this.emit('p66');
    return true;
  }

  setAutopilot(on) { this.state.autopilot = on; }

  /** Rate-of-descent switch: each click up slows the descent by one foot per second. */
  rod(clicks) {
    if (this.state.manual) this.state.rodRate = clamp(this.state.rodRate + clicks * FOOT, -15, 6);
  }

  /** Tilt by `delta` degrees: positive leans back and brakes, negative leans forward. */
  pitch(delta) {
    if (this.state.manual) this.pitchTarget = clamp(this.pitchTarget + delta, -30, 40);
  }

  flyLikeArmstrong() {
    const s = this.state;
    // Hold a speed from which a gentle 0.3 m/s² of braking stops over the landing spot.
    const distance = Math.max(0, HISTORIC_TOUCHDOWN_X - s.x);
    const wantedSpeed = Math.min(Math.max(18, 0.045 * s.h + 12), Math.sqrt(0.6 * distance), 0.25 * distance);
    this.pitchTarget = clamp(4 * (s.vx - wantedSpeed), -14, s.h > 150 ? 40 : 16);
    // High up, keep sinking the way the approach guidance did; the last hundred metres are his own.
    s.rodRate = s.h > 110 ? -(0.6 + 0.0195 * s.h) : s.h > 90 ? -2.0 : s.h > 60 ? -0.9 : s.h > 30 ? -1.0 : -0.5;
  }

  integrate(dt) {
    const s = this.state;
    if (s.autopilot) this.flyLikeArmstrong();
    s.pitchDeg += clamp(this.pitchTarget - s.pitchDeg, -6 * dt, 6 * dt);
    const pitch = (s.pitchDeg * Math.PI) / 180;
    let accel = 0;
    if (s.fuelPct > 0) {
      const wanted = (G_MOON + clamp(1.5 * (s.rodRate - s.vz), -1.3, 2.2)) / Math.max(0.3, Math.cos(pitch));
      accel = clamp(wanted, 0.1 * MAX_ACCEL, MAX_ACCEL);
    }
    s.throttle = accel / MAX_ACCEL;
    s.fuelPct = Math.max(0, s.fuelPct - (accel / G_MOON) * HOVER_BURN_PCT * dt);
    s.vz += (accel * Math.cos(pitch) - G_MOON) * dt;
    s.vx -= accel * Math.sin(pitch) * dt;
    s.h += s.vz * dt;
    s.x += s.vx * dt;
    s.t += dt;
    if (s.h <= 0) this.touchDown();
  }

  touchDown() {
    const s = this.state;
    s.h = 0;
    const sink = -s.vz, drift = Math.abs(s.vx);
    const inBoulders = s.x > BOULDER_FIELD.from && s.x < BOULDER_FIELD.to;
    if (sink > 4.5 || drift > 4) {
      s.outcome = 'crashed';
      s.verdict = s.fuelPct <= 0
        ? 'Die Tanks waren leer. Ohne Schub ist Eagle auf die Oberfläche gestürzt.'
        : `Aufschlag mit ${de(sink)} m/s Sinkrate und ${de(drift)} m/s Fahrt – das hält das Landegestell nicht aus.`;
    } else if (inBoulders) {
      s.outcome = 'damaged';
      s.verdict = 'Aufgesetzt im Geröllfeld am Westkrater. Ein Landebein steht auf einem Felsbrocken, die Fähre ist gekippt.';
    } else if (sink > 2.2 || drift > 1.3) {
      s.outcome = 'damaged';
      s.verdict = `Hart aufgesetzt: ${de(sink)} m/s Sinkrate, ${de(drift)} m/s Fahrt. Das Landegestell ist verbogen.`;
    } else {
      s.outcome = 'landed';
      s.verdict = `Sauber gelandet mit ${de(sink)} m/s Sinkrate. Treibstoff für ${Math.max(0, Math.round(s.fuelSeconds))} Sekunden war noch übrig.`;
    }
    s.vx = 0;
    s.vz = 0;
    s.throttle = 0;
    s.dust = false;
    this.emit('contact');
  }
}
