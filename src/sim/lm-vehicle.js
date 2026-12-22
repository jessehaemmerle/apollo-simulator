// The lunar module as a rigid body around the Moon: mass properties that follow
// the propellant, the descent engine with its throttle and trim gimbals, sixteen
// reaction control jets, gravity, and the ground.
//
// Body axes are the LM's: +X up through the docking hatch (the thrust axis),
// +Y to the crew's right, +Z forward out of the windows. The inertial frame is
// whatever frame the caller gives positions in; the Moon is at its origin.

import { add, sub, scale, dot, cross, norm, mulMV, mulTV, quatToMatrix, quatRotateBody } from './vec.js';

const LBF = 4.4482216, FOOT = 0.3048;

/** Gravitational parameter of the Moon, m^3/s^2 (Luminary 099 CONTROLLED_CONSTANTS, MUM: 4.9027780 E8 m^3/cs^2). */
export const MU_MOON = 4.9027780e12;

// ---- descent propulsion --------------------------------------------------
/** Rated thrust, 10 500 lbf (CONTROLLED_CONSTANTS S40.136: ".4671 M NEWTONS (DPS)"). */
export const DPS_RATED_N = 46706;
/** Thrust at the fixed throttle position (CONTROLLED_CONSTANTS FMAXPOS: "FMAX +4.34546769 E+4"). */
export const DPS_MAX_N = 43454.6769;
/** Lowest throttle setting: 10 % (THROTTLE_CONTROL_ROUTINES: "THROTTLING IN THE REGION 10% - 94%"). */
export const DPS_MIN_FRACTION = 0.1;
/** Exhaust velocity (CONTROLLED_CONSTANTS DPSVEX: "VE (DPS) +2.95588868E+3" m/s). */
export const DPS_EXHAUST_VELOCITY = 2955.88868;
/** Thrust per throttle pulse from the computer (CONTROLLED_CONSTANTS SCALEFAC: 0.0797959872 pulses per newton). */
export const NEWTONS_PER_THROTTLE_PULSE = 1 / 0.0797959872;
/** The automatic command spans 90 % of rated thrust, on top of the manual 10 % (NASSP lmscs.cpp, DECA::Timestep). */
const AUTO_THROTTLE_MAX_PULSES = (0.9 * DPS_RATED_N) / NEWTONS_PER_THROTTLE_PULSE;
/** Engine response lag assumed by the guidance (CONTROLLED_CONSTANTS THROTLAG: 0.2 s). */
const THROTTLE_LAG_S = 0.2;
// Propellant valves open in 2.1 s and close in 0.76 s (NASSP lm_dps.cpp, LEM_DPS::Timestep).
const VALVE_OPEN_S = 2.1, VALVE_CLOSE_S = 0.76;
// Trim gimbals: 0.2 deg/s, 6 deg of travel (NASSP lm_dps.cpp, DPSGimbalActuator).
const GIMBAL_RATE = (0.2 * Math.PI) / 180, GIMBAL_LIMIT = (6 * Math.PI) / 180;

// ---- reaction control ----------------------------------------------------
/** One jet: 100 lbf. */
export const RCS_THRUST_N = 100 * LBF;
/** Lever arm of a jet about the Y or Z axis: one jet makes 550 ft-lbf (CONTROLLED_CONSTANTS TORKJET1: "550 / .2"). */
export const RCS_ARM_M = 5.5 * FOOT;
/** Propellant flow of one firing jet, kg/s (CONTROLLED_CONSTANTS, comment to (TBUP)A: ".164 (1 RCS JET)"). */
const RCS_FLOW_KG_S = 0.164;
// Stations along X, in metres from the descent engine gimbal plane (approximate LM geometry:
// gimbal plane at station 154 in, jet quads at 254 in, footpads near 37 in, radar antenna near 115 in).
const X_JETS = 100 * 0.0254, X_FOOTPADS = -117 * 0.0254, X_RADAR = -39 * 0.0254;
const FOOTPAD_RADIUS = 4.3;
/** Length of the contact probes under the footpads, 67 inches. */
export const PROBE_LENGTH_M = 1.7;

/**
 * The sixteen jets. `bit` is the jet's bit (1..8) in channel 5 (vertical jets) or 6 (horizontal
 * jets); `quad` is its cluster, at (y, z) = (±arm, ±arm); `force` is the direction it pushes.
 *
 * Numbering and channel bits come from the flight software:
 *   Q_R-AXIS_RCS_AUTOPILOT, ALLJETS and TYPEPOLY: channel 5 codes 00110 "-U 6 13", 00022 "-V 2 9",
 *     00204 "+U 5 14", 00041 "+V 1 10", 00125 "-X 1 5 9 13", 00252 "+X 2 6 10 14";
 *   RCS_FAILURE_MONITOR, 5FAILTAB and 6FAILTAB with the channel 32 pairs "2 & 4, 5 & 8, 1 & 3, 6 & 7,
 *     14 & 16, 13 & 15, 9 & 12, 10 & 11" (INPUT_OUTPUT_CHANNEL_BIT_DESCRIPTIONS) give channel 6;
 *   P-AXIS_RCS_AUTOPILOT: "+P 7,15 4,12; -P 8,16 3,11".
 * Jets 1-4 are on quad 4, 5-8 on quad 3, 9-12 on quad 2, 13-16 on quad 1. +U is the rotation
 * axis (Y + Z)/sqrt 2 and +V is (Z - Y)/sqrt 2 (ROT-TOUV), which puts quad 1 at (-Y, +Z),
 * quad 2 at (-Y, -Z), quad 3 at (+Y, -Z) and quad 4 at (+Y, +Z).
 */
export const RCS_JETS = Object.freeze([
  { jet: 1, channel: 5, bit: 1, quad: 4, force: [-1, 0, 0] },
  { jet: 2, channel: 5, bit: 2, quad: 4, force: [1, 0, 0] },
  { jet: 3, channel: 6, bit: 2, quad: 4, force: [0, 0, -1] },
  { jet: 4, channel: 6, bit: 7, quad: 4, force: [0, -1, 0] },
  { jet: 5, channel: 5, bit: 3, quad: 3, force: [-1, 0, 0] },
  { jet: 6, channel: 5, bit: 4, quad: 3, force: [1, 0, 0] },
  { jet: 7, channel: 6, bit: 1, quad: 3, force: [0, 0, 1] },
  { jet: 8, channel: 6, bit: 6, quad: 3, force: [0, -1, 0] },
  { jet: 9, channel: 5, bit: 5, quad: 2, force: [-1, 0, 0] },
  { jet: 10, channel: 5, bit: 6, quad: 2, force: [1, 0, 0] },
  { jet: 11, channel: 6, bit: 4, quad: 2, force: [0, 0, 1] },
  { jet: 12, channel: 6, bit: 5, quad: 2, force: [0, 1, 0] },
  { jet: 13, channel: 5, bit: 7, quad: 1, force: [-1, 0, 0] },
  { jet: 14, channel: 5, bit: 8, quad: 1, force: [1, 0, 0] },
  { jet: 15, channel: 6, bit: 3, quad: 1, force: [0, 0, -1] },
  { jet: 16, channel: 6, bit: 8, quad: 1, force: [0, 1, 0] },
]);
const QUAD_YZ = { 1: [-1, 1], 2: [-1, -1], 3: [1, -1], 4: [1, 1] };

/** Where a jet sits relative to the centre of mass, for a given distance from gimbal plane to centre of mass. */
export function jetPosition(jet, pivotToCg) {
  const [y, z] = QUAD_YZ[jet.quad];
  return [X_JETS - pivotToCg, y * RCS_ARM_M, z * RCS_ARM_M];
}

// The autopilot's own model of the vehicle (AOSTASK_AND_AOSJOB, 1/ACCS and the table after
// "COEFFICIENTS FOR THE JET ACCELERATION CURVE FITS"): the angular acceleration from one jet is
// A/(MASS + C) + B, in units of pi/4 rad/s^2 with the mass in units of 2^16 kg, and the distance
// from the engine gimbal to the centre of mass has the same form in units of 8 feet.
// Descent configuration, rows P (about X), Q (about Y), R (about Z), then L.
const DAP_FIT = { p: [0.0059347674, 0.002989, 0.008721], q: [0.0014979264, 0.018791, -0.068163],
  r: [0.0010451889, 0.021345, -0.066027], l: [0.0410511917, 0.155044, -0.025233] };
const fit = ([a, b, c], massKg) => a / (massKg / 65536 + c) + b;
const JET_TORQUE = 550 * LBF * FOOT;

/** Principal moments of inertia [Ixx, Iyy, Izz] in kg m^2 that reproduce the autopilot's jet accelerations. */
export function inertia(massKg) {
  return ['p', 'q', 'r'].map((axis) => JET_TORQUE / (fit(DAP_FIT[axis], massKg) * (Math.PI / 4)));
}

/** Distance from the descent engine gimbal plane up to the centre of mass, metres. */
export function pivotToCg(massKg) {
  return fit(DAP_FIT.l, massKg) * 8 * FOOT;
}

export class LmVehicle {
  /**
   * @param {object} init
   * @param {number[]} init.position metres from the Moon's centre, inertial
   * @param {number[]} init.velocity m/s, inertial
   * @param {number[]} init.attitude quaternion body-to-inertial
   * @param {number[]} init.rate body rates, rad/s
   * @param {number} init.dryMass everything but descent and RCS propellant, kg
   * @param {number} init.descentPropellant kg
   * @param {number} init.descentCapacity kg, for the gauge
   * @param {number} init.rcsPropellant kg
   * @param {number} init.rcsCapacity kg
   * @param {number[]} init.moonRate the Moon's rotation vector, rad/s, inertial
   * @param {number} init.surfaceRadius radius of the landing surface, metres
   * @param {number[]} [init.gimbal] trim gimbal angles [pitch, roll] in radians
   */
  constructor(init) {
    this.r = init.position.slice();
    this.v = init.velocity.slice();
    this.q = init.attitude.slice();
    this.w = init.rate.slice();
    this.dryMass = init.dryMass;
    this.descentPropellant = init.descentPropellant;
    this.descentCapacity = init.descentCapacity;
    this.rcsPropellant = init.rcsPropellant;
    this.rcsCapacity = init.rcsCapacity;
    this.moonRate = init.moonRate.slice();
    this.surfaceRadius = init.surfaceRadius;
    this.gimbal = (init.gimbal ?? [0, 0]).slice();

    // Descent engine control assembly and engine.
    this.armed = false;
    this.engineCommand = false;      // the on/off latch the computer sets
    this.engineStop = false;         // the crew's stop button
    this.autoThrottle = true;        // throttle control switch in AUTO
    this.autoPulses = 0;             // the computer's accumulated throttle command
    this.manualThrottle = 0;         // hand controller, 0 (minimum) to 1 (full)
    this.gimbalDrive = [0, 0];       // -1, 0, +1 for pitch and roll trim
    this.gimbalEnabled = true;
    this.valves = 0;                 // 0 shut .. 1 open
    this.throttle = DPS_MIN_FRACTION;  // actual throttle setting, fraction of rated thrust
    this.thrust = 0;                 // newtons

    /** Seconds each jet fires in the step about to be taken; the caller fills it in. Indexed by jet number - 1. */
    this.jetOnTime = new Float64Array(16);
    this.jetSeconds = 0;

    /** Sensed acceleration of the last step (everything but gravity), inertial axes, m/s^2. */
    this.specificForce = [0, 0, 0];
    /** Set at first ground contact: speeds relative to the surface and the tilt. */
    this.touchdown = null;
    this.landed = false;
  }

  get mass() { return this.dryMass + this.descentPropellant + this.rcsPropellant; }
  get engineOn() { return this.armed && this.engineCommand && !this.engineStop && this.descentPropellant > 0; }
  /** Columns are the body axes in inertial coordinates. */
  get bodyToInertial() { return quatToMatrix(this.q); }

  /** One throttle pulse from the computer's THRUST counter. */
  throttlePulse(sign) {
    if (!this.armed || !this.autoThrottle) return;
    this.autoPulses = Math.min(AUTO_THROTTLE_MAX_PULSES, Math.max(0, this.autoPulses + sign));
  }

  /** The throttle setting the control assembly asks of the engine, as a fraction of rated thrust. */
  get commandedThrottle() {
    if (!this.armed) return DPS_MIN_FRACTION;
    const manual = DPS_MIN_FRACTION + (1 - DPS_MIN_FRACTION) * this.manualThrottle;
    const auto = this.autoThrottle ? (this.autoPulses * NEWTONS_PER_THROTTLE_PULSE) / DPS_RATED_N : 0;
    return Math.min(1, manual + auto);
  }

  /** Velocity of the ground under a point, from the Moon's rotation. */
  surfaceVelocity(position) { return cross(this.moonRate, position); }

  /** Heights above the surface of the four footpads. */
  footpadAltitudes() {
    const b = this.bodyToInertial;
    const x = X_FOOTPADS - pivotToCg(this.mass);
    return [[0, 1], [0, -1], [1, 0], [-1, 0]].map(([y, z]) => (
      norm(add(this.r, mulMV(b, [x, y * FOOTPAD_RADIUS, z * FOOTPAD_RADIUS]))) - this.surfaceRadius));
  }

  /** Position of the landing radar antenna, inertial. */
  radarPosition() {
    return add(this.r, mulMV(this.bodyToInertial, [X_RADAR - pivotToCg(this.mass), 0, 0]));
  }

  /** Advance by dt seconds. */
  step(dt) {
    if (this.landed) {
      this.restOnSurface(dt);
      return;
    }
    const mass = this.mass;
    const b = this.bodyToInertial;
    const cg = pivotToCg(mass);
    let force = [0, 0, 0];     // body axes
    let torque = [0, 0, 0];

    // Descent engine: valves, throttle actuator, trim gimbals.
    const burning = this.engineOn;
    if (burning) this.valves = Math.min(1, this.valves + dt / VALVE_OPEN_S);
    else this.valves = Math.max(0, this.valves - dt / VALVE_CLOSE_S);
    if (!this.armed) {
      this.autoPulses = 0;
      this.engineCommand = false;
    }
    this.throttle += (this.commandedThrottle - this.throttle) * (1 - Math.exp(-dt / THROTTLE_LAG_S));
    this.thrust = this.descentPropellant > 0
      ? this.valves * Math.min(DPS_MAX_N, this.throttle * DPS_RATED_N) : 0;
    if (this.armed && this.gimbalEnabled) {
      for (let i = 0; i < 2; i++) {
        this.gimbal[i] = Math.min(GIMBAL_LIMIT, Math.max(-GIMBAL_LIMIT, this.gimbal[i] + this.gimbalDrive[i] * GIMBAL_RATE * dt));
      }
    }
    if (this.thrust > 0) {
      // A positive trim gives a negative angular acceleration about its axis (AOSTASK_AND_AOSJOB,
      // LOOP3: "POSITIVE ROTATION, NEGATIVE Q(R)ACCDOT"); pitch trim works about Y, roll trim about Z.
      const [pitch, roll] = this.gimbal;
      const thrust = scale([1, roll, -pitch], this.thrust / Math.hypot(1, roll, pitch));
      force = add(force, thrust);
      torque = add(torque, cross([-cg, 0, 0], thrust));
      this.descentPropellant = Math.max(0, this.descentPropellant - (this.thrust / DPS_EXHAUST_VELOCITY) * dt);
    }

    // Reaction control jets, each for the part of the step it was commanded on.
    let jetSeconds = 0;
    if (this.rcsPropellant > 0) {
      for (const jet of RCS_JETS) {
        const on = this.jetOnTime[jet.jet - 1];
        if (on <= 0) continue;
        jetSeconds += on;
        const f = scale(jet.force, (RCS_THRUST_N * on) / dt);
        force = add(force, f);
        torque = add(torque, cross(jetPosition(jet, cg), f));
      }
      this.rcsPropellant = Math.max(0, this.rcsPropellant - RCS_FLOW_KG_S * jetSeconds);
    }
    this.jetSeconds += jetSeconds;

    // Rotation: Euler's equations with principal axes along the body axes.
    const [ix, iy, iz] = inertia(mass);
    const w = this.w;
    const wDot = [
      (torque[0] - (iz - iy) * w[1] * w[2]) / ix,
      (torque[1] - (ix - iz) * w[2] * w[0]) / iy,
      (torque[2] - (iy - ix) * w[0] * w[1]) / iz,
    ];
    this.q = quatRotateBody(this.q, [(w[0] + wDot[0] * dt / 2) * dt, (w[1] + wDot[1] * dt / 2) * dt, (w[2] + wDot[2] * dt / 2) * dt]);
    this.w = [w[0] + wDot[0] * dt, w[1] + wDot[1] * dt, w[2] + wDot[2] * dt];

    // Translation under thrust and the Moon's gravity.
    this.specificForce = scale(mulMV(b, force), 1 / mass);
    const gravity = (r) => { const d = norm(r); return scale(r, -MU_MOON / (d * d * d)); };
    const g0 = gravity(this.r);
    this.r = add(this.r, add(scale(this.v, dt), scale(add(this.specificForce, g0), dt * dt / 2)));
    // Velocity Verlet: gravity is averaged over the step, which keeps a coasting orbit's energy.
    this.v = add(this.v, scale(add(this.specificForce, scale(add(g0, gravity(this.r)), 0.5)), dt));

    if (Math.min(...this.footpadAltitudes()) <= 0) this.touchDown();
  }

  touchDown() {
    const up = scale(this.r, 1 / norm(this.r));
    const relative = sub(this.v, this.surfaceVelocity(this.r));
    const vertical = dot(relative, up);
    const horizontal = norm(sub(relative, scale(up, vertical)));
    const tilt = Math.acos(Math.max(-1, Math.min(1, dot(mulMV(this.bodyToInertial, [1, 0, 0]), up))));
    this.touchdown = { verticalSpeed: vertical, horizontalSpeed: horizontal, tiltRad: tilt,
      rateRad: norm(this.w), descentPropellant: this.descentPropellant, position: this.r.slice() };
    this.landed = true;
    // From here on the lander is carried by the Moon.
    this.v = this.surfaceVelocity(this.r);
    this.w = mulTV(this.bodyToInertial, this.moonRate);
  }

  /** Standing on the ground: turning with the Moon, held up by the landing gear. */
  restOnSurface(dt) {
    const burning = this.engineOn;
    if (burning) this.valves = Math.min(1, this.valves + dt / VALVE_OPEN_S);
    else this.valves = Math.max(0, this.valves - dt / VALVE_CLOSE_S);
    if (!this.armed) {
      this.autoPulses = 0;
      this.engineCommand = false;
    }
    this.throttle += (this.commandedThrottle - this.throttle) * (1 - Math.exp(-dt / THROTTLE_LAG_S));
    this.thrust = this.descentPropellant > 0 ? this.valves * Math.min(DPS_MAX_N, this.throttle * DPS_RATED_N) : 0;
    if (this.thrust > 0) this.descentPropellant = Math.max(0, this.descentPropellant - (this.thrust / DPS_EXHAUST_VELOCITY) * dt);
    const turn = scale(this.moonRate, dt);
    this.r = add(this.r, cross(turn, this.r));
    this.v = this.surfaceVelocity(this.r);
    this.q = quatRotateBody(this.q, mulTV(this.bodyToInertial, turn));
    // The accelerometers feel the ground pushing up against gravity (and the centripetal term, which is tiny).
    const d = norm(this.r);
    this.specificForce = scale(this.r, MU_MOON / (d * d * d));
  }
}
