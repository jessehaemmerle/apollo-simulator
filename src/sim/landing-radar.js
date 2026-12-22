// The landing radar: four microwave beams under the descent stage. One measures
// the slant range to the ground; three Doppler beams give the velocity over the
// ground, resolved by the radar's electronics along the antenna's own axes.
//
// The computer reads one quantity at a time. It selects it with channel 13 bits
// 3-1, raises the radar activity bit, and about 90 ms later the radar's counter
// is strobed into RNRAD and RADARUPT fires. Channel 33 tells it whether the
// trackers are locked ("data good"), which of its two positions the antenna is
// in and which range scale applies.
//
// Scale factors and beam geometry are the flight software's (Luminary 099,
// CONTROLLED_CONSTANTS: HBEAMANT, HSCAL, VZSCAL, VYSCAL, VXSCAL, LVELBIAS and
// SERVICER, SETPOS); the lock-on limits and antenna slew rate follow NASSP's
// model (src_lm/lm_lr.cpp).

import { dot, sub, cross, mulMM, mulMV, mulTV, frameX, frameY } from './vec.js';

const FOOT = 0.3048;
const RAD = Math.PI / 180;

/** Channel 13 radar selection codes (P20-P25, the words after LRALT, LRVELZ, LRVELY, LRVELX, less the activity bit). */
export const LR_SELECT = Object.freeze({ RANGE: 7, VZ: 6, VY: 5, VX: 4 });
/** Channel 33 bits, all active low (INPUT_OUTPUT_CHANNEL_BIT_DESCRIPTIONS). */
export const CH33 = Object.freeze({ RANGE_GOOD: 0o20, POS1: 0o40, POS2: 0o100, VELOCITY_GOOD: 0o200, RANGE_LOW: 0o400 });
export const CH33_LR_BITS = CH33.RANGE_GOOD | CH33.POS1 | CH33.POS2 | CH33.VELOCITY_GOOD | CH33.RANGE_LOW;
const CH12_POSITION2 = 0o10000;

// "SCALES 1.079 FT/BIT" on the low scale; the high scale is five times coarser (P20-P25, SCALADJ and LRSCK).
export const RANGE_LOW_FT_PER_COUNT = 1.079, RANGE_HIGH_FT_PER_COUNT = 5.395;
// "SCALES -.644 FT/SEC/BIT", "1.212 FT/SEC/BIT", ".8668 FT/SEC/BIT" (VXSCAL, VYSCAL, VZSCAL; the constants
// themselves are exactly these figures times 0.3048/100 m/cs and 2^10/5 for the sum of five samples).
export const VX_FT_PER_COUNT = -0.644, VY_FT_PER_COUNT = 1.212, VZ_FT_PER_COUNT = 0.8668;
/** A velocity of zero reads 12288 counts ("LANDING RADAR BIAS FOR 153.6 KC", LVELBIAS). */
export const VELOCITY_BIAS_COUNTS = 12288;
// The low range scale applies below 2500 ft (lm_lr.cpp; the program's own limit HISCALIM is 2481.7 ft).
const LOW_SCALE_BELOW_FT = 2500;
// Trackers lock inside 50 000 ft of slant range (lm_lr.cpp: "goal is lock on at 40,000 feet altitude").
const MAX_RANGE_FT = 50000, MIN_RANGE_FT = 10;
// The range beam in antenna axes, 20.38 degrees off the antenna's -X towards -Z (HBEAMANT, a half-unit vector).
const RANGE_BEAM = [-0.4687018041 * 2, 0, -0.1741224271 * 2];
// Antenna tilt about X is 6 degrees in both positions; about Y it is 24 degrees in position 1
// (descent) and 0 in position 2 (hover). The pad load carries the same numbers (LRALPHA, LRBETA1, ...).
const ALPHA = 6 * RAD;
export const POSITION1_DEG = 24, POSITION2_DEG = 0;
const SLEW_DEG_PER_S = 2.4;

/** Antenna axes to navigation base axes for a tilt of `betaDeg` about Y (SERVICER, SETPOS: X(alpha) Y(beta)). */
export function antennaToBody(betaDeg) {
  return mulMM(frameX(ALPHA), frameY(betaDeg * RAD));
}

export class LandingRadar {
  constructor({ antennaAngleDeg = POSITION1_DEG, powered = true } = {}) {
    this.antennaAngleDeg = antennaAngleDeg;
    this.powered = powered;
    this.commandPosition2 = false;
    /** Slant range along the range beam, feet; Infinity when the beam misses the Moon. */
    this.rangeFt = Infinity;
    /** Velocity over the ground along the antenna axes, ft/s. */
    this.velocityFt = [0, 0, 0];
    this.rangeGood = false;
    this.velocityGood = false;
  }

  channel12(value) { this.commandPosition2 = Boolean(value & CH12_POSITION2); }

  /**
   * @param {number} dt seconds
   * @param {number[]} position of the antenna, inertial, metres from the Moon's centre
   * @param {number[]} groundVelocity velocity relative to the surface, inertial, m/s
   * @param {number[]} bodyToInertial matrix whose columns are the body axes
   * @param {number} surfaceRadius metres
   */
  step(dt, position, groundVelocity, bodyToInertial, surfaceRadius) {
    // The computer can only command position 2; the antenna does not come back.
    if (this.powered && this.commandPosition2 && this.antennaAngleDeg > POSITION2_DEG) {
      this.antennaAngleDeg = Math.max(POSITION2_DEG, this.antennaAngleDeg - SLEW_DEG_PER_S * dt);
    }
    const toBody = antennaToBody(this.antennaAngleDeg);
    const beam = mulMV(bodyToInertial, mulMV(toBody, RANGE_BEAM));

    // Where the range beam meets the sphere of the landing surface.
    const along = dot(position, beam);
    const discriminant = along * along - (dot(position, position) - surfaceRadius * surfaceRadius);
    const slant = discriminant >= 0 && along < 0 ? -along - Math.sqrt(discriminant) : Infinity;
    this.rangeFt = slant / FOOT;
    // toBody maps antenna components to body components, so its transpose resolves a body vector along the antenna axes.
    this.velocityFt = mulTV(toBody, mulTV(bodyToInertial, groundVelocity)).map((v) => v / FOOT);

    const locked = this.powered && this.rangeFt > MIN_RANGE_FT && this.rangeFt < MAX_RANGE_FT;
    this.rangeGood = locked;
    this.velocityGood = locked;
  }

  /** The radar's five bits of channel 33, active low, to be merged into the channel. */
  channel33() {
    let present = 0;
    if (this.powered) {
      if (this.antennaAngleDeg === POSITION1_DEG) present |= CH33.POS1;
      if (this.antennaAngleDeg === POSITION2_DEG) present |= CH33.POS2;
      if (this.rangeGood) present |= CH33.RANGE_GOOD;
      if (this.velocityGood) present |= CH33.VELOCITY_GOOD;
      if (this.rangeGood && this.rangeFt < LOW_SCALE_BELOW_FT) present |= CH33.RANGE_LOW;
    }
    return CH33_LR_BITS & ~present;
  }

  /** The counter word for a channel 13 selection, or undefined if the radar is off or not selected. */
  read(select) {
    if (!this.powered) return undefined;
    const clamp = (counts) => Math.max(0, Math.min(0o77777, Math.trunc(counts)));
    switch (select) {
      case LR_SELECT.RANGE: {
        if (!Number.isFinite(this.rangeFt)) return 0o77777;
        const scale = this.rangeGood && this.rangeFt < LOW_SCALE_BELOW_FT ? RANGE_LOW_FT_PER_COUNT : RANGE_HIGH_FT_PER_COUNT;
        return clamp(this.rangeFt / scale);
      }
      case LR_SELECT.VX: return clamp(VELOCITY_BIAS_COUNTS + this.velocityFt[0] / VX_FT_PER_COUNT);
      case LR_SELECT.VY: return clamp(VELOCITY_BIAS_COUNTS + this.velocityFt[1] / VY_FT_PER_COUNT);
      case LR_SELECT.VZ: return clamp(VELOCITY_BIAS_COUNTS + this.velocityFt[2] / VZ_FT_PER_COUNT);
      default: return undefined;
    }
  }
}

/** Velocity of a point relative to the ground under it. */
export function groundVelocity(position, velocity, moonRate) {
  return sub(velocity, cross(moonRate, position));
}

