// The inertial measurement unit: a gyro-stabilised platform (the "stable
// member") in three gimbals, carrying three integrating accelerometers (PIPAs).
//
// What the computer sees of it:
//   CDUX, CDUY, CDUZ  the outer, inner and middle gimbal angles, as counters that the
//                     coupling data units step by one for every 2^-15 revolution;
//   PIPAX, Y, Z       one count for every centimetre per second of velocity gained along
//                     a stable member axis (gravity is not felt);
//   and what it sends: gyro torquing pulses that turn the platform, and CDU drive pulses
//   that either slew the gimbals (coarse align) or move the attitude error needles.
//
// Conventions follow the flight software: a vector in navigation base (body) axes is
//   v_nb = X(outer) Z(middle) Y(inner) v_sm
// with frame rotations (Luminary 099, routine *SMNB* and the CDU order Y, Z, X), and
// the interface semantics follow NASSP's IMU (src_sys/imu.cpp, imumath.cpp).

import { REG } from '../agc/agc.js';
import { frameX, frameY, frameZ, mulMM, mulMV, transpose, orthonormal } from './vec.js';

export const CDU_COUNTS_PER_REV = 32768;
/** One gyro torquing pulse turns the platform by 2^-21 revolution (imumath.cpp, gyroPulsesToRad). */
export const GYRO_PULSE_RAD = (2 * Math.PI) / 2097152;
/** One coarse-align drive pulse is 256 gyro pulses, 2^-13 revolution (imu.cpp, DriveCDU). */
export const COARSE_ALIGN_PULSE_RAD = 256 * GYRO_PULSE_RAD;
/** LM PIPA scale: one pulse per cm/s (imu.cpp, SetVessel: pipaRate = 0.01). */
export const PIPA_PULSE_MPS = 0.01;
// The CDU read counters follow at up to 6400 counts a second (yaAGC's "fast mode", agc_engine.c PushCduFifo).
const CDU_MAX_COUNTS_PER_SEC = 6400;
const CDU_QUANTUM = (2 * Math.PI) / CDU_COUNTS_PER_REV;
const STANDARD_G = 9.80665;
const CH12_COARSE_ALIGN = 0o10, CH12_ZERO_CDU = 0o20, CH12_ERROR_COUNTERS = 0o40;
const CH14_GYRO_MINUS = 0o400, CH14_GYRO_A = 0o200, CH14_GYRO_B = 0o100, CH14_GYRO_ENABLE = 0o40;

const wrapPi = (a) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

/** Stable member to navigation base, from the gimbal angles [outer, inner, middle]. */
export function gimbalMatrix([outer, inner, middle]) {
  return mulMM(frameX(outer), mulMM(frameZ(middle), frameY(inner)));
}

/** The gimbal angles [outer, inner, middle] of a stable-member-to-navigation-base matrix. */
export function gimbalAngles(t) {
  return [Math.atan2(-t[7], t[4]), Math.atan2(-t[2], t[0]), Math.asin(Math.max(-1, Math.min(1, t[1])))];
}

export class Imu {
  /**
   * @param {object} init
   * @param {number[]} init.stableMember rows are the stable member axes in inertial coordinates
   * @param {number[]} init.cduCounts what the computer's CDUX, CDUY, CDUZ hold
   * @param {number[]} [init.pipaRemainder] fractions of a pulse already integrated
   * @param {object} [init.drift] gyro drift, rad/s: nbd (bias), adia and adsra (per g along the input and spin axes)
   * @param {number[]} [init.pipaBias] m/s^2
   * @param {number[]} [init.pipaScale]
   */
  constructor(init) {
    this.stableMember = init.stableMember.slice();
    this.cduCounts = init.cduCounts.slice();
    this.pipaRemainder = (init.pipaRemainder ?? [0, 0, 0]).slice();
    this.drift = init.drift ?? { nbd: [0, 0, 0], adia: [0, 0, 0], adsra: [0, 0, 0] };
    this.pipaBias = init.pipaBias ?? [0, 0, 0];
    this.pipaScale = init.pipaScale ?? [1, 1, 1];
    /** [outer, inner, middle] in radians, as the resolvers see them. */
    this.gimbals = [0, 0, 0];
    /** Attitude error needles: the CDU error counters, in counts, [x, y, z]. */
    this.errorCounters = [0, 0, 0];
    this.cduBudget = [0, 0, 0];
    this.coarseAlign = false;
    this.zeroCdu = false;
    this.errorCountersEnabled = false;
    /** Velocity counted on each PIPA since construction, in pulses; for tests and telemetry. */
    this.pipaTotal = [0, 0, 0];
  }

  /** Channel 12 carries the IMU mode discretes. */
  channel12(value) {
    const zero = Boolean(value & CH12_ZERO_CDU);
    if (zero && !this.zeroCdu) this.cduCounts = [0, 0, 0];   // the read counters are cleared and held
    this.zeroCdu = zero;
    this.coarseAlign = Boolean(value & CH12_COARSE_ALIGN);
    const errors = Boolean(value & CH12_ERROR_COUNTERS);
    if (errors !== this.errorCountersEnabled) this.errorCounters = [0, 0, 0];
    this.errorCountersEnabled = errors;
  }

  /**
   * One gyro torquing pulse; the axis and direction are the gyro select bits of channel 14
   * (A alone is Y, B alone is X, both are Z: IMU_MODE_SWITCHING_ROUTINES, the words after GSELECT).
   */
  gyroPulse(channel14) {
    if (!(channel14 & CH14_GYRO_ENABLE)) return;
    const a = channel14 & CH14_GYRO_A, b = channel14 & CH14_GYRO_B;
    if (!a && !b) return;
    const axis = a && b ? 2 : a ? 1 : 0;
    const angle = channel14 & CH14_GYRO_MINUS ? -GYRO_PULSE_RAD : GYRO_PULSE_RAD;
    this.turnPlatform(axis === 0 ? angle : 0, axis === 1 ? angle : 0, axis === 2 ? angle : 0);
  }

  /** Turn the stable member by small angles about its own axes. */
  turnPlatform(x, y, z) {
    // New axes = (frame rotation by the angles) applied to the old axes; first order is enough
    // for one pulse, and the rows are re-orthonormalised.
    const s = this.stableMember;
    const turn = [1, z, -y, -z, 1, x, y, -x, 1];
    this.stableMember = orthonormal(mulMM(turn, s));
  }

  /**
   * One CDU drive pulse from the computer for axis 0 (X, outer), 1 (Y, inner) or 2 (Z, middle).
   * In coarse align it slews the gimbal; otherwise it moves the attitude error needle.
   * @param {number[]} bodyToInertial matrix whose columns are the body axes
   */
  cduDrivePulse(axis, sign, bodyToInertial) {
    if (this.coarseAlign) {
      const angles = gimbalAngles(mulMM(transpose(bodyToInertial), transpose(this.stableMember)));
      angles[axis] += sign * COARSE_ALIGN_PULSE_RAD;
      // T = B^T S^T, so S = T^T B^T.
      this.stableMember = orthonormal(mulMM(transpose(gimbalMatrix(angles)), transpose(bodyToInertial)));
    } else if (this.errorCountersEnabled) this.errorCounters[axis] += sign;
  }

  /**
   * Advance by dt seconds.
   * @param {number} dt
   * @param {number[]} bodyToInertial matrix whose columns are the body axes
   * @param {number[]} specificForce sensed acceleration (thrust and contact forces, not gravity), inertial axes, m/s^2
   * @param {(register: number, kind: 'PINC'|'MINC'|'PCDU'|'MCDU') => void} pulse receives the counter pulses
   */
  step(dt, bodyToInertial, specificForce, pulse) {
    const a = mulMV(this.stableMember, specificForce);

    // Gyro drift: a bias and terms proportional to the acceleration along the input and
    // spin reference axes, with the signs of NASSP's IMU::Timestep.
    const { nbd, adia, adsra } = this.drift;
    const g = [a[0] / STANDARD_G, a[1] / STANDARD_G, a[2] / STANDARD_G];
    const dx = (nbd[0] - adsra[0] * g[1] + adia[0] * g[0]) * dt;
    const dy = (nbd[1] - adsra[1] * g[2] + adia[1] * g[1]) * dt;
    const dz = (nbd[2] - adsra[2] * g[1] - adia[2] * g[2]) * dt;
    if (dx || dy || dz) this.turnPlatform(dx, dy, -dz);

    this.gimbals = gimbalAngles(mulMM(transpose(bodyToInertial), transpose(this.stableMember)));

    // The read counters chase the resolver angles, a count at a time.
    if (!this.zeroCdu) {
      const registers = [REG.CDUX, REG.CDUY, REG.CDUZ];
      for (let i = 0; i < 3; i++) {
        this.cduBudget[i] = Math.min(this.cduBudget[i] + CDU_MAX_COUNTS_PER_SEC * dt, CDU_MAX_COUNTS_PER_SEC * dt + 1);
        const error = wrapPi(this.gimbals[i] - this.cduCounts[i] * CDU_QUANTUM);
        let counts = Math.trunc(error / CDU_QUANTUM);
        const limit = Math.floor(this.cduBudget[i]);
        if (counts > limit) counts = limit;
        else if (counts < -limit) counts = -limit;
        this.cduBudget[i] -= Math.abs(counts);
        this.cduCounts[i] = (this.cduCounts[i] + counts + CDU_COUNTS_PER_REV) % CDU_COUNTS_PER_REV;
        for (let n = Math.abs(counts); n > 0; n--) pulse(registers[i], counts > 0 ? 'PCDU' : 'MCDU');
      }
    }

    // In coarse align the platform is slaved to the gimbals and the accelerometer loops are open.
    if (this.coarseAlign) return;
    const registers = [REG.PIPAX, REG.PIPAY, REG.PIPAZ];
    for (let i = 0; i < 3; i++) {
      const velocity = this.pipaRemainder[i] + ((this.pipaBias[i] + a[i] * this.pipaScale[i]) * dt) / PIPA_PULSE_MPS;
      const counts = Math.trunc(velocity);
      this.pipaRemainder[i] = velocity - counts;
      this.pipaTotal[i] += counts;
      for (let n = Math.abs(counts); n > 0; n--) pulse(registers[i], counts > 0 ? 'PINC' : 'MINC');
    }
  }
}
