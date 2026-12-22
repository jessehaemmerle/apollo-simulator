// Eagle's powered descent flown by the original flight software.
//
// LandingSim joins the emulated guidance computer (Luminary 099, resumed from a
// saved state fifteen minutes before ignition) to simulated hardware: the
// inertial platform, the landing radar, the descent engine with its throttle
// and trim gimbals, the reaction control jets and the rigid-body lander above
// the Moon. After the initial restore the simulation talks to the computer only
// the way the spacecraft did: input channels, counter pulses, interrupts and
// keys. It reads erasable memory for telemetry and nothing else.

import { AGC, MCT_PER_SECOND, REG, RUPT, OUT_COUNTER } from '../agc/agc.js';
import { parseRope } from '../agc/rope.js';
import { DskyState } from '../agc/dsky-decode.js';
import { KEY_CODES } from '../agc/keys.js';
import { Imu, gimbalMatrix } from './imu.js';
import { LmVehicle, RCS_JETS, PROBE_LENGTH_M, DPS_EXHAUST_VELOCITY, DPS_RATED_N } from './lm-vehicle.js';
import { LandingRadar, CH33_LR_BITS, groundVelocity } from './landing-radar.js';
import { sub, scale, dot, cross, norm, unit, mulMM, mulTV, transpose, matrixToQuat } from './vec.js';

/** Machine cycles per physics step: 256 cycles are exactly 3 ms. */
const CYCLES_PER_STEP = 256;
const STEP_SECONDS = CYCLES_PER_STEP / MCT_PER_SECOND;
// The program samples the PRO line about every 120 ms; a tap must last longer than that.
const PRO_MIN_CYCLES = Math.round(0.25 * MCT_PER_SECOND);
const ROD_CLICK_CYCLES = Math.round(0.06 * MCT_PER_SECOND);
// Each RCS tank holds 133 kg of propellant (assumed; the scenario gives only the fill levels).
const RCS_TANK_KG = 133.084;
// Full slew rate of a coupling data unit's counter (yaAGC agc_engine.c, PushCduFifo: 6400 cps "fast mode").
const RR_CDU_COUNTS_PER_SEC = 6400;
const G_MOON = 1.622;

/**
 * Erasable memory locations read for telemetry (roms/Luminary099.symbols.json;
 * tests/landing-sim.test.mjs checks every one against the symbol table).
 */
export const ERASABLE = Object.freeze({
  MODREG: 0o1011, FAILREG: 0o375, REDOCTR: 0o320, TIG: 0o3441, TTOGO: 0o3453, REFSMMAT: 0o1733,
  LAND: 0o3634,
});

// Input channel bits, all active low (INPUT_OUTPUT_CHANNEL_BIT_DESCRIPTIONS).
const CH30_ENGINE_ARMED = 0o4, CH30_AUTO_THROTTLE = 0o20;
const CH31_ATTITUDE_HOLD = 0o10000, CH31_AUTO = 0o20000, CH31_OUT_OF_DETENT = 0o40000;
const CH16_DESCENT_PLUS = 0o40, CH16_DESCENT_MINUS = 0o100;
// Output channel bits.
const CH11_ENGINE_ON = 0o10000, CH11_ENGINE_OFF = 0o20000;
const CH12_PITCH_MINUS = 0o400, CH12_PITCH_PLUS = 0o1000, CH12_ROLL_MINUS = 0o2000, CH12_ROLL_PLUS = 0o4000;

const single = (w) => (w & 0o40000 ? -(~w & 0o37777) : w & 0o37777);
const de = (v) => v.toFixed(1).replace('.', ',');
const DEG = 180 / Math.PI;

/**
 * @typedef {object} LandingTelemetry
 * @property {number} missionTime seconds on the computer's clock (ground elapsed time)
 * @property {number} timeToIgnition seconds until the computer's ignition time; negative afterwards
 * @property {number|null} sinceIgnition seconds since the engine was commanded on, null before
 * @property {number} altitude height of the footpads above the landing-site radius, metres
 * @property {number} verticalSpeed m/s relative to the surface, up positive
 * @property {number} horizontalSpeed m/s relative to the surface
 * @property {number} alongTrack metres to go to the computer's landing site along the ground track (negative: beyond it)
 * @property {number} crossTrack metres the computer's landing site lies to the right of the ground track
 * @property {number} pitchDeg tilt of the thrust axis back from the vertical, in the plane of the track: 0 upright, 90 engine ahead
 * @property {number} tiltDeg angle between the thrust axis and the vertical
 * @property {number[]} gimbalDeg IMU gimbal angles [outer, inner, middle]
 * @property {number[]} bodyRateDeg body rates about X, Y, Z in deg/s
 * @property {number} throttleCommand fraction of rated thrust asked of the engine
 * @property {number} throttle actual throttle setting
 * @property {number} thrust newtons
 * @property {boolean} engineOn
 * @property {boolean} engineArmed
 * @property {number} mass kg
 * @property {number} descentPropellant kg
 * @property {number} fuelPct descent propellant, percent of tank capacity
 * @property {number} rcsPct reaction control propellant, percent
 * @property {{powered: boolean, antennaAngleDeg: number, rangeGood: boolean, velocityGood: boolean, rangeFt: number}} radar
 * @property {number} program major mode from MODREG
 * @property {number[]} alarms FAILREG: first, second and most recent alarm code (as numbers to print in octal)
 * @property {number} restarts hardware restarts of the computer since the simulation began
 * @property {number} softwareRestarts the program's own restart counter REDOCTR
 * @property {boolean} contactLight a probe has touched
 * @property {null|object} touchdown speeds and tilt at first ground contact
 */

export class LandingSim {
  /**
   * @param {object} options
   * @param {ArrayBuffer|Uint8Array|Uint16Array[]} options.rope roms/Luminary099.bin, raw or parsed
   * @param {object} options.padLoad roms/Luminary099.pdi.json, parsed
   */
  constructor({ rope, padLoad }) {
    this.agc = new AGC(Array.isArray(rope) ? rope : parseRope(rope));
    /** What the crew sees on the display and keyboard. */
    this.dsky = new DskyState();
    this.padLoad = padLoad;

    const { truth, vehicle: v, imu } = padLoad;
    const cdu = [REG.CDUX, REG.CDUY, REG.CDUZ].map((r) => padLoad.agc.erasable[r]);
    this.imu = new Imu({
      stableMember: truth.stableMemberBrcs,
      cduCounts: cdu,
      pipaRemainder: imu.pipaRemainder,
      drift: imu.driftRadPerSec,
      pipaBias: imu.pipaBiasMps2,
      pipaScale: imu.pipaScale,
    });
    // The body's attitude follows from the platform and the gimbal angles: T = B^T S^T.
    const t = gimbalMatrix(imu.gimbalRad);
    const bodyToInertial = transpose(mulMM(t, truth.stableMemberBrcs));
    this.vehicle = new LmVehicle({
      position: truth.positionBrcs,
      velocity: truth.velocityBrcs,
      attitude: matrixToQuat(bodyToInertial),
      rate: truth.bodyRateRadPerSec,
      dryMass: v.descentEmptyKg + v.ascentEmptyKg + v.ascentPropellantKg,
      descentPropellant: v.descentPropellantKg,
      descentCapacity: v.descentPropellantKg / v.propellantLevel[0],
      rcsPropellant: RCS_TANK_KG * (v.propellantLevel[1] + v.propellantLevel[2]),
      rcsCapacity: 2 * RCS_TANK_KG,
      moonRate: truth.moonRateBrcs,
      surfaceRadius: truth.surfaceRadius,
      gimbal: padLoad.descentEngine.gimbalDeg.map((d) => d / DEG),
    });
    // The scenario was saved with the radar's circuit breaker open; the crew closes it before descent.
    this.radar = new LandingRadar({ antennaAngleDeg: padLoad.landingRadar.antennaAngleDeg, powered: true });

    this.jetOnSince = new Float64Array(16).fill(-1);
    this.jetCycles = new Float64Array(16);
    this.jetChannel = { 5: 0, 6: 0 };
    this.cycleDebt = 0;
    this.stepPhase = 0;
    this.proUntil = 0;
    this.proReleasePending = false;
    this.rodReleaseAt = -1;
    this.ignitionCycle = -1;
    this.acaCounts = [0, 0, 0];
    this.rendezvousRadarSwitch = 'lgc';
    this.rrPulseDebt = 0;
    this.rrPulseCount = 0;
    this.modeControl = 'attHold';
    // The direction of flight over the ground, kept for when the lander has all but stopped.
    this.trackNormal = unit(cross(truth.positionBrcs, truth.velocityBrcs));

    const agc = this.agc;
    agc.onChannel = (channel, value) => this.channelOut(channel, value);
    agc.onCounterOut = (register, sign) => this.counterOut(register, sign);
    agc.onRadarRead = (select) => this.radar.read(select);
    agc.onRhcRead = () => this.acaCounts;
    agc.restore(padLoad.agc);
    this.startCycle = agc.cycleCounter;
    this.stepStartCycle = agc.cycleCounter;
    // Bring the hardware models in line with the output channels as restored.
    for (const channel of [0o5, 0o6, 0o11, 0o12]) this.channelOut(channel, agc.channels[channel]);
    this.setThrottleMode(agc.channels[0o30] & CH30_AUTO_THROTTLE ? 'manual' : 'auto');
    this.updateRadar(0);
  }

  /**
   * Fetch the rope and the pad load and build a simulation.
   * @param {(path: string) => Promise<Response>} fetchLike
   */
  static async load(fetchLike = (path) => fetch(path)) {
    const [rope, padLoad] = await Promise.all([
      fetchLike('roms/Luminary099.bin').then((r) => r.arrayBuffer()),
      fetchLike('roms/Luminary099.pdi.json').then((r) => r.json()),
    ]);
    return new LandingSim({ rope, padLoad });
  }

  // ---- time --------------------------------------------------------------

  /**
   * Advance computer and spacecraft together by dt seconds of simulated time. The computer
   * runs 85 333 1/3 cycles per second; the physics is stepped every 256 cycles (3 ms).
   * Any dt is safe: a large one simply runs longer.
   */
  step(dt) {
    if (!(dt > 0) || !Number.isFinite(dt)) return;   // NaN would poison the cycle count for good
    this.cycleDebt += dt * MCT_PER_SECOND;
    const agc = this.agc;
    let cycles = Math.floor(this.cycleDebt);
    this.cycleDebt -= cycles;
    while (cycles > 0) {
      const run = Math.min(cycles, CYCLES_PER_STEP - this.stepPhase);
      for (let i = 0; i < run; i++) agc.cycle();
      cycles -= run;
      this.stepPhase += run;
      if (this.stepPhase === CYCLES_PER_STEP) {
        this.stepPhase = 0;
        this.physicsStep();
      }
    }
  }

  physicsStep() {
    const agc = this.agc, vehicle = this.vehicle;
    const now = agc.cycleCounter;

    // Momentary switches.
    if (this.proReleasePending && now >= this.proUntil) {
      this.proReleasePending = false;
      agc.setProceed(false);
    }
    if (this.rodReleaseAt >= 0 && now >= this.rodReleaseAt) {
      this.rodReleaseAt = -1;
      agc.writeInput(0o16, 0);
    }

    // How long each jet fired during the step that just ended.
    for (let j = 0; j < 16; j++) {
      if (this.jetOnSince[j] >= 0) {
        this.jetCycles[j] += now - this.jetOnSince[j];
        this.jetOnSince[j] = now;
      }
      vehicle.jetOnTime[j] = Math.min(STEP_SECONDS, this.jetCycles[j] / MCT_PER_SECOND);
      this.jetCycles[j] = 0;
    }
    this.stepStartCycle = now;
    if (this.rendezvousRadarSwitch !== 'lgc') this.rendezvousRadarNoise(STEP_SECONDS);

    vehicle.step(STEP_SECONDS);
    this.imu.step(STEP_SECONDS, vehicle.bodyToInertial, vehicle.specificForce, (register, kind) => agc.counterPulse(register, kind));
    this.updateRadar(STEP_SECONDS);
  }

  updateRadar(dt) {
    const vehicle = this.vehicle, agc = this.agc;
    const antenna = vehicle.radarPosition();
    this.radar.step(dt, antenna, groundVelocity(antenna, vehicle.v, vehicle.moonRate), vehicle.bodyToInertial, vehicle.surfaceRadius);
    const wanted = (agc.channels[0o33] & ~CH33_LR_BITS) | this.radar.channel33();
    if (wanted !== agc.channels[0o33]) agc.writeInput(0o33, wanted);
  }

  /**
   * With the rendezvous radar switch out of LGC, the radar's angle resolvers are excited by a
   * supply that is not locked in phase to the computer's 800 Hz reference. The coupling data
   * units then see angles that make no sense and slew their counters at the full 6400 counts a
   * second on both axes, for as long as the switch stays there. Every count takes a memory cycle
   * from the program: about 15 % of the computer, and nothing in the software knows why.
   */
  rendezvousRadarNoise(dt) {
    this.rrPulseDebt += RR_CDU_COUNTS_PER_SEC * dt;
    while (this.rrPulseDebt >= 1) {
      this.rrPulseDebt -= 1;
      // The counters hunt back and forth; a triangle wave keeps them near where they were.
      const kind = (this.rrPulseCount++ >> 6) & 1 ? 'MCDU' : 'PCDU';
      this.agc.counterPulse(REG.OPTY, kind);   // RR trunnion CDU
      this.agc.counterPulse(REG.OPTX, kind);   // RR shaft CDU
    }
  }

  // ---- what the computer sends ---------------------------------------------

  channelOut(channel, value) {
    switch (channel) {
      case 0o5: case 0o6: this.jetsOut(channel, value); break;
      case 0o10: case 0o163: this.dsky.channelOut(channel, value); break;
      case 0o11:
        this.dsky.channelOut(channel, value);
        // The engine on and off commands set and reset a latch in the engine control assembly.
        if ((value & CH11_ENGINE_ON) && !(value & CH11_ENGINE_OFF)) {
          if (!this.vehicle.engineCommand && this.vehicle.armed && this.ignitionCycle < 0) this.ignitionCycle = this.agc.cycleCounter;
          this.vehicle.engineCommand = this.vehicle.armed;
        } else if ((value & CH11_ENGINE_OFF) && !(value & CH11_ENGINE_ON)) this.vehicle.engineCommand = false;
        break;
      case 0o12:
        this.imu.channel12(value);
        this.radar.channel12(value);
        this.vehicle.gimbalDrive[0] = (value & CH12_PITCH_PLUS ? 1 : 0) - (value & CH12_PITCH_MINUS ? 1 : 0);
        this.vehicle.gimbalDrive[1] = (value & CH12_ROLL_PLUS ? 1 : 0) - (value & CH12_ROLL_MINUS ? 1 : 0);
        break;
      default: break;
    }
  }

  jetsOut(channel, value) {
    const changed = this.jetChannel[channel] ^ value;
    if (!changed) return;
    this.jetChannel[channel] = value;
    const now = this.agc.cycleCounter;
    for (const jet of RCS_JETS) {
      if (jet.channel !== channel) continue;
      const mask = 1 << (jet.bit - 1);
      if (!(changed & mask)) continue;
      const j = jet.jet - 1;
      if (value & mask) this.jetOnSince[j] = now;
      else {
        this.jetCycles[j] += now - Math.max(this.jetOnSince[j], this.stepStartCycle);
        this.jetOnSince[j] = -1;
      }
    }
  }

  counterOut(register, sign) {
    switch (register) {
      case OUT_COUNTER.THRUST: this.vehicle.throttlePulse(sign); break;
      case OUT_COUNTER.GYROCTR: this.imu.gyroPulse(this.agc.channels[0o14]); break;
      case OUT_COUNTER.CDUXCMD: this.imu.cduDrivePulse(0, sign, this.vehicle.bodyToInertial); break;
      case OUT_COUNTER.CDUYCMD: this.imu.cduDrivePulse(1, sign, this.vehicle.bodyToInertial); break;
      case OUT_COUNTER.CDUZCMD: this.imu.cduDrivePulse(2, sign, this.vehicle.bodyToInertial); break;
      default: break;
    }
  }

  // ---- the crew ------------------------------------------------------------

  /**
   * Press or release a DSKY key.
   * @param {string} name '0'..'9', 'VERB', 'NOUN', 'ENTR', 'CLR', 'RSET', 'KEY REL', '+', '-' or 'PRO'
   * @param {boolean} [down] false releases the key; only PRO cares, and it is held at least 0.25 s
   */
  pressKey(name, down = true) {
    const agc = this.agc;
    if (name === 'PRO') {
      if (down) {
        agc.setProceed(true);
        this.proUntil = agc.cycleCounter + PRO_MIN_CYCLES;
        this.proReleasePending = false;
      } else this.proReleasePending = true;
    } else if (down) {
      const code = KEY_CODES[name];
      if (code === undefined) throw new Error(`No DSKY key "${name}"`);
      agc.pressKey(code);
    }
  }

  setInputBit(channel, mask, present) {
    const v = this.agc.channels[channel];
    this.agc.writeInput(channel, present ? v & ~mask : v | mask);
  }

  /** ENGINE ARM switch: 'descent' arms the descent engine, 'off' disarms it (and stops it). */
  setEngineArm(position) {
    const armed = position === 'descent';
    this.vehicle.armed = armed;
    this.setInputBit(0o30, CH30_ENGINE_ARMED, armed);
  }

  /** PGNS MODE CONTROL switch: 'auto', 'attHold' or 'off'. */
  setModeControl(position) {
    this.modeControl = position;
    this.setInputBit(0o31, CH31_AUTO, position === 'auto');
    this.setInputBit(0o31, CH31_ATTITUDE_HOLD, position === 'attHold');
  }

  /** THROTTLE CONTROL switch: 'auto' lets the computer add to the manual setting, 'manual' does not. */
  setThrottleMode(mode) {
    const auto = mode === 'auto';
    this.vehicle.autoThrottle = auto;
    if (!auto) this.vehicle.autoPulses = 0;
    this.setInputBit(0o30, CH30_AUTO_THROTTLE, auto);
  }

  /** Thrust/translation controller in throttle mode: 0 is the 10 % stop, 1 is full thrust. */
  setManualThrottle(fraction) {
    this.vehicle.manualThrottle = Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0;
  }

  /**
   * One click of the rate-of-descent switch: +1 slows the descent by one foot per second,
   * -1 speeds it up. With MODE CONTROL in attitude hold the first click selects program 66.
   */
  rodClick(direction) {
    // The switch is spring-loaded: it has to come back to centre before it can click again.
    if (!direction || this.agc.cycleCounter < (this.rodReleaseAt ?? 0) + ROD_CLICK_CYCLES) return false;
    this.agc.writeInput(0o16, direction > 0 ? CH16_DESCENT_PLUS : CH16_DESCENT_MINUS);
    this.agc.interruptRequests[RUPT.KEY2] = 1;
    this.rodReleaseAt = this.agc.cycleCounter + ROD_CLICK_CYCLES;
    return true;
  }

  /**
   * Attitude controller (the right-hand stick), each axis from -1 to 1. In attitude hold the
   * autopilot turns the deflection into a rate command of up to 20 deg/s (normal scaling) and
   * holds attitude when the stick is back in detent; in AUTO only yaw is honoured, and only
   * while the guidance permits the X-axis override. Positive pitch tips the thrust axis back
   * (+Q, about +Y), positive roll tips it to the right (+R, about +Z), positive yaw turns about +X.
   * Simplification: the counters respond from the detent on (the real stick had 2 degrees of free play).
   */
  setAca(pitch, roll, yaw) {
    // Full deflection reads 42 counts (EXTENDED_VERBS, STIKLOAD: "MAXIMUM COMMANDED RATE (AT 42 COUNTS)").
    const counts = (f) => Math.round(42 * Math.max(-1, Math.min(1, f || 0)));
    this.acaCounts = [counts(yaw), counts(pitch), counts(roll)];
    this.setInputBit(0o31, CH31_OUT_OF_DETENT, this.acaCounts.some((c) => c !== 0));
  }

  /**
   * RENDEZVOUS RADAR mode switch. 'lgc' is the configuration without the fault. 'slew' (or
   * 'autoTrack') is how Eagle flew: the radar's resolvers out of phase with the computer, the
   * radar CDU counters running at full rate and stealing computer time (see rendezvousRadarNoise).
   * Only that load is modelled; the radar itself and its "RR auto" discrete are left as saved.
   */
  setRendezvousRadarSwitch(position) {
    this.rendezvousRadarSwitch = position === 'slew' ? 'slew' : 'lgc';
  }

  /** The engine STOP pushbutton (it latches: true stops the engine, false releases the button). */
  setEngineStop(pressed) { this.vehicle.engineStop = Boolean(pressed); }

  // ---- what there is to see --------------------------------------------------

  /** The computer's clock: centiseconds in TIME2, TIME1. */
  get missionTime() {
    return (this.agc.mem[REG.TIME2] * 16384 + this.agc.mem[REG.TIME1]) / 100;
  }

  doubleWord(address, scale = 28) {
    const m = this.agc.mem;
    return ((single(m[address]) * 16384 + single(m[address + 1])) / 2 ** 28) * 2 ** scale;
  }

  /** Seconds until the ignition time the computer is counting down to (TIG); negative once it has passed. */
  timeToIgnition() {
    return this.doubleWord(ERASABLE.TIG) / 100 - this.missionTime;
  }

  /** The landing site the guidance is steering for, in inertial coordinates, metres. */
  computerLandingSite() {
    const refsmmat = Array.from({ length: 9 }, (_, k) => this.doubleWord(ERASABLE.REFSMMAT + 2 * k, 1));
    const land = [0, 2, 4].map((o) => this.doubleWord(ERASABLE.LAND + o, 24));
    return mulTV(refsmmat, land);
  }

  /** @returns {LandingTelemetry} */
  telemetry() {
    const vehicle = this.vehicle, agc = this.agc, m = agc.mem;
    const r = vehicle.r;
    const up = unit(r);
    const relative = sub(vehicle.v, vehicle.surfaceVelocity(r));
    const verticalSpeed = dot(relative, up);
    const horizontal = sub(relative, scale(up, verticalSpeed));
    const horizontalSpeed = norm(horizontal);
    if (horizontalSpeed > 5) this.trackNormal = unit(cross(up, horizontal));
    const forward = unit(cross(this.trackNormal, up));
    const right = cross(forward, up);

    const site = this.computerLandingSite();
    const toSite = sub(site, scale(up, dot(site, up)));
    const b = vehicle.bodyToInertial;
    const thrustAxis = [b[0], b[3], b[6]];
    const pads = vehicle.footpadAltitudes();
    const altitude = Math.max(0, Math.min(...pads));
    const sinceIgnition = this.ignitionCycle < 0 ? null : (agc.cycleCounter - this.ignitionCycle) / MCT_PER_SECOND;
    return {
      missionTime: this.missionTime,
      timeToIgnition: this.timeToIgnition(),
      sinceIgnition,
      altitude,
      verticalSpeed: vehicle.landed ? 0 : verticalSpeed,
      horizontalSpeed: vehicle.landed ? 0 : horizontalSpeed,
      alongTrack: dot(toSite, forward),
      crossTrack: dot(toSite, right),
      pitchDeg: Math.atan2(-dot(thrustAxis, forward), dot(thrustAxis, up)) * DEG,
      tiltDeg: Math.acos(Math.max(-1, Math.min(1, dot(thrustAxis, up)))) * DEG,
      gimbalDeg: this.imu.gimbals.map((a) => a * DEG),
      bodyRateDeg: vehicle.w.map((w) => w * DEG),
      throttleCommand: vehicle.commandedThrottle,
      throttle: vehicle.throttle,
      thrust: vehicle.thrust,
      engineOn: vehicle.engineOn,
      engineArmed: vehicle.armed,
      mass: vehicle.mass,
      descentPropellant: vehicle.descentPropellant,
      fuelPct: (100 * vehicle.descentPropellant) / vehicle.descentCapacity,
      rcsPct: (100 * vehicle.rcsPropellant) / vehicle.rcsCapacity,
      radar: { powered: this.radar.powered, antennaAngleDeg: this.radar.antennaAngleDeg, rangeGood: this.radar.rangeGood,
        velocityGood: this.radar.velocityGood, rangeFt: this.radar.rangeFt },
      program: m[ERASABLE.MODREG] === 0o77777 ? -1 : m[ERASABLE.MODREG],
      alarms: [m[ERASABLE.FAILREG], m[ERASABLE.FAILREG + 1], m[ERASABLE.FAILREG + 2]],
      restarts: agc.restarts,
      softwareRestarts: m[ERASABLE.REDOCTR],
      contactLight: vehicle.landed || Math.min(...pads) < PROBE_LENGTH_M,
      touchdown: vehicle.touchdown,
    };
  }

  /**
   * The descent in the shape the descent scene draws (DescentState in src/mission/descent.js).
   * `x` is negative while the lander is short of the computer's landing site.
   */
  view() {
    const t = this.telemetry();
    const vehicle = this.vehicle;
    const hoverFlow = (vehicle.mass * G_MOON) / DPS_EXHAUST_VELOCITY;
    const outcome = this.outcome();
    return {
      t: t.sinceIgnition ?? -t.timeToIgnition,
      prog: String(t.program).padStart(2, '0'),
      x: -t.alongTrack,
      h: t.altitude,
      vx: t.horizontalSpeed,
      vz: t.verticalSpeed,
      pitchDeg: t.pitchDeg,
      throttle: t.thrust / DPS_RATED_N,
      fuelPct: t.fuelPct,
      fuelSeconds: Math.max(0, vehicle.descentPropellant / hoverFlow - 20),
      rodRate: 0,
      manual: t.program === 66 || t.program === 67,
      autopilot: false,
      dust: t.altitude < 25 && t.thrust > 0 && !outcome,
      outcome,
      verdict: this.verdict(outcome),
    };
  }

  /** null in flight; after ground contact 'landed', 'damaged' or 'crashed'. */
  outcome() {
    const td = this.vehicle.touchdown;
    if (!td) return null;
    const sink = -td.verticalSpeed, drift = td.horizontalSpeed, tilt = td.tiltRad * DEG;
    if (sink > 4.5 || drift > 4 || tilt > 30) return 'crashed';
    if (sink > 2.2 || drift > 1.3 || tilt > 12) return 'damaged';
    return 'landed';
  }

  verdict(outcome) {
    const td = this.vehicle.touchdown;
    if (!td) return '';
    const sink = -td.verticalSpeed, drift = td.horizontalSpeed;
    if (outcome === 'crashed') {
      return td.descentPropellant <= 0
        ? 'Die Tanks waren leer. Ohne Schub ist Eagle auf die Oberfläche gestürzt.'
        : `Aufschlag mit ${de(sink)} m/s Sinkrate und ${de(drift)} m/s Fahrt – das hält das Landegestell nicht aus.`;
    }
    if (outcome === 'damaged') return `Hart aufgesetzt: ${de(sink)} m/s Sinkrate, ${de(drift)} m/s Fahrt. Das Landegestell ist verbogen.`;
    const hoverFlow = (this.vehicle.mass * G_MOON) / DPS_EXHAUST_VELOCITY;
    const seconds = Math.max(0, Math.round(td.descentPropellant / hoverFlow - 20));
    return `Sauber gelandet mit ${de(sink)} m/s Sinkrate. Treibstoff für ${seconds} Sekunden war noch übrig.`;
  }
}

export { STEP_SECONDS };
