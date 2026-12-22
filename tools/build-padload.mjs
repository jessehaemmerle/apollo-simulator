#!/usr/bin/env node
// Builds roms/Luminary099.pdi.json: the state of Eagle and of her guidance
// computer fifteen minutes before powered descent, as saved by the NASSP
// project (third_party/nassp/, GPL-2.0).
//
// The scenario stores the complete state of the yaAGC emulator that NASSP
// embeds. The key layout follows NASSP's ApolloGuidance::SaveState and
// LoadState (Orbitersdk/samples/ProjectApollo/src_sys/apolloguidance.cpp):
//   EMEMaaaa v       erasable word, address and value octal, zero words left out
//   VICHANnnn v      the emulator's channel array, index and value decimal
//   V10CHANnnn v     the sixteen DSKY relay rows last written to channel 10
//   VINTnnn v        pending interrupt requests
//   STATE, STATE2    bit fields of the CPU flags (AGCState, AGCState2)
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ERASABLE_WORDS = 2048;

// AGCState in apolloguidance.cpp, least significant bit first: [name, width].
const STATE_FIELDS = [
  ['reset', 1], ['isFirstTimestep', 1], ['extraCode', 1], ['allowInterrupt', 1], ['inIsr', 1],
  ['substituteInstruction', 1], ['pendFlag', 1], ['pendDelay', 3], ['extraDelay', 3],
  ['downruptTimeValid', 1], ['padLoaded', 1], ['nightWatchman', 1], ['ruptLock', 1], ['noRupt', 1],
  ['tcTrap', 1], ['noTC', 1], ['standby', 1], ['sbyPressed', 1], ['sbyStillPressed', 1],
  ['parityFail', 1], ['spare', 1], ['nightWatchmanTripped', 1], ['generatedWarning', 1],
  ['tookBZF', 1], ['tookBZMF', 1], ['trap31A', 1], ['trap31B', 1], ['trap32', 1],
];
// Fields that describe NASSP itself, not the computer.
const NOT_CPU_STATE = new Set(['reset', 'isFirstTimestep', 'padLoaded', 'parityFail', 'spare']);

const numbers = (text) => text.trim().split(/\s+/).map(Number);

// ---- frames -------------------------------------------------------------------
// Orbiter's global frame is the ecliptic and equinox of J2000 with the Y axis towards
// the ecliptic pole (left-handed). The computer works in the "basic reference coordinate
// system": mean equator and equinox at the start of the Besselian year 1969. The
// rotation between them is NASSP's OrbMech::J2000EclToBRCSMJD (src_rtccmfd/OrbMech.cpp).
const MJD_B1969 = 2415020.31352 + 69 * 365.242198781 - 2400000.5;
const rotX = (a) => [1, 0, 0, 0, Math.cos(a), Math.sin(a), 0, -Math.sin(a), Math.cos(a)];
const rotZ = (a) => [Math.cos(a), Math.sin(a), 0, -Math.sin(a), Math.cos(a), 0, 0, 0, 1];
const mulMM = (a, b) => Array.from({ length: 9 }, (_, k) => {
  const i = Math.floor(k / 3), j = k % 3;
  return a[3 * i] * b[j] + a[3 * i + 1] * b[3 + j] + a[3 * i + 2] * b[6 + j];
});
const mulMV = (m, v) => [0, 3, 6].map((i) => m[i] * v[0] + m[i + 1] * v[1] + m[i + 2] * v[2]);
const transpose = (m) => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];

function globalToBrcs() {
  const arcsec = 4.848136811095359e-6;
  const t1 = (MJD_B1969 - 51544.5) / 36525, t2 = t1 * t1, t3 = t2 * t1;
  const i = (2004.3109 * t1 - 0.42665 * t2 - 0.041833 * t3) * arcsec;
  const r = (2306.2181 * t1 + 0.30188 * t2 + 0.017998 * t3) * arcsec;
  const l = (2306.2181 * t1 + 1.09468 * t2 + 0.018203 * t3) * arcsec;
  const eclipticToBrcs = mulMM(mulMM(rotZ(-r - Math.PI / 2), rotX(i)), mulMM(rotZ(Math.PI / 2 - l), rotX(-0.4090928023)));
  const swapYZ = [1, 0, 0, 0, 0, 1, 0, 1, 0];
  return mulMM(eclipticToBrcs, swapYZ);
}

// ---- numbers in erasable memory ------------------------------------------------
const single = (w) => (w & 0o40000 ? -(~w & 0o37777) : w & 0o37777);
/** A double-precision word pair as a fraction, times 2^scale. */
const double = (erasable, address, scale) => ((single(erasable[address]) * 16384 + single(erasable[address + 1])) / 2 ** 28) * 2 ** scale;
const vector = (erasable, address, scale) => [0, 2, 4].map((o) => double(erasable, address + o, scale));
// Addresses from roms/Luminary099.symbols.json; tests/landing-sim.test.mjs checks them.
export const PAD_ADDRESS = Object.freeze({ REFSMMAT: 0o1733, RLS: 0o2022, WM: 0o2324 });

/** The lines between two marker lines of the scenario, as [key, rest-of-line] pairs. */
function block(lines, begin, end) {
  const from = lines.indexOf(begin);
  if (from < 0) throw new Error(`Scenario has no ${begin}`);
  const to = lines.indexOf(end, from);
  return lines.slice(from + 1, to).map((line) => {
    const [, key, rest = ''] = line.match(/^\s*(\S+)\s*(.*)$/);
    return [key, rest];
  });
}

function parseAgc(entries) {
  const erasable = new Array(ERASABLE_WORDS).fill(0);
  const channels = {};
  const channel10 = new Array(16).fill(0);
  const interruptRequests = new Array(11).fill(0);
  const flags = {};
  const scalars = {};
  for (const [key, rest] of entries) {
    let m;
    if ((m = key.match(/^EMEM([0-7]{4})$/))) erasable[parseInt(m[1], 8)] = parseInt(rest, 8);
    else if ((m = key.match(/^VICHAN(\d{3})$/))) channels[Number(m[1]).toString(8)] = Number(rest) & 0o77777;
    else if ((m = key.match(/^V10CHAN(\d{3})$/))) channel10[Number(m[1])] = Number(rest);
    else if ((m = key.match(/^VINT(\d{3})$/))) interruptRequests[Number(m[1])] = Number(rest);
    else if (key === 'STATE') {
      let word = Number(rest);
      for (const [name, width] of STATE_FIELDS) {
        const value = word & ((1 << width) - 1);
        word >>>= width;
        if (!NOT_CPU_STATE.has(name)) flags[name] = width === 1 ? Boolean(value) : value;
      }
    } else if (key === 'STATE2') scalars.radarGateCounter = Number(rest) & 0o17;
    else if (key === 'VOC7') scalars.outputChannel7 = Number(rest);
    else if (key === 'IDXV') scalars.indexValue = Number(rest);
    else if (key === 'NEXTZ') scalars.nextZ = Number(rest);
    else if (key === 'SCALERCOUNTER') scalars.scalerCounter = Number(rest);
    else if (key === 'CYCLECOUNTER') scalars.cycleCounter = Number(rest);
    else if (key === 'DSKYCHANNEL163') scalars.lampWord = Number(rest);
    else if (key === 'WARNINGFILTER') scalars.warningFilter = Number(rest);
    // OCHAN (NASSP's shadow copy of the outputs), CRCOUNT (socket polling) and the
    // alarm lamp flags repeat what the channels already say.
  }
  return { erasable, channels, channel10, interruptRequests, flags, ...scalars };
}

/** @param {string} text the Eagle excerpt of the NASSP scenario */
export function buildPadLoad(text) {
  const lines = text.split('\n').map((l) => l.trimEnd());
  const first = (key) => {
    const line = lines.find((l) => l.trimStart().startsWith(`${key} `));
    if (!line) throw new Error(`Scenario has no ${key}`);
    return line.trim().slice(key.length + 1);
  };
  const object = (begin, end) => Object.fromEntries(block(lines, begin, end));
  const imu = object('IMU_BEGIN', 'IMU_END');
  const lr = object('LEM_LR_START', 'LEM_LR_END');
  const dsky = object('DSKY_BEGIN', 'DSKY_END');
  const switches = Object.fromEntries(block(lines, 'PANELSWITCHES_BEGIN', 'PANELSWITCHES_END')
    .map(([key, rest]) => [key, numbers(rest)[0]]));
  const triple = (prefix) => ['X', 'Y', 'Z'].map((axis) => Number(imu[`${prefix}${axis}`]));
  const gimbalDeg = (axis) => Number(Object.fromEntries(
    block(lines, `DPSGIMBALACTUATOR_${axis}_BEGIN`, 'DPSGIMBALACTUATOR_END')).POSITION);
  const agc = parseAgc(block(lines, 'AGC_BEGIN', 'AGC_END'));

  // The true state in the computer's reference frame. The stable member's true orientation
  // differs from the computer's REFSMMAT by the platform's real misalignment.
  const toBrcs = globalToBrcs();
  const stableMemberToGlobal = ['M11', 'M12', 'M13', 'M21', 'M22', 'M23', 'M31', 'M32', 'M33'].map((k) => Number(imu[k]));
  const refsmmat = Array.from({ length: 9 }, (_, k) => double(agc.erasable, PAD_ADDRESS.REFSMMAT + 2 * k, 1));
  // Orbiter's vessel axes are (right, up, forward) = the LM's (Y, X, Z), and its frame is
  // left-handed, which reverses the sense of rotation.
  const [vrx, vry, vrz] = numbers(first('VROT')).map((d) => (d * Math.PI) / 180);
  // WM is the Moon's rotation vector in stable member axes, rad/centisecond scaled 2^-17 (GUIDINIT).
  const moonRate = mulMV(transpose(refsmmat), vector(agc.erasable, PAD_ADDRESS.WM, -17).map((w) => w * 100));
  const truth = {
    positionBrcs: mulMV(toBrcs, numbers(first('RPOS'))),
    velocityBrcs: mulMV(toBrcs, numbers(first('RVEL'))),
    stableMemberBrcs: mulMM(transpose(stableMemberToGlobal), transpose(toBrcs)),
    bodyRateRadPerSec: [-vry, -vrx, -vrz],
    moonRateBrcs: moonRate,
    // The landing site vector RLS is in Moon-fixed axes, metres scaled 2^27; only its length is used.
    surfaceRadius: Math.hypot(...vector(agc.erasable, PAD_ADDRESS.RLS, 27)),
  };

  return {
    source: 'NASSP scenario "Apollo 11 - 10 - PDI T-15m", vessel Eagle; see third_party/nassp/README.md',
    mjd: Number(first('Date MJD')),
    missionTime: Number(first('MISSNTIME')),
    truth,
    vehicle: {
      propellantLevel: first('PRPLEVEL').split(/\s+/).map((p) => Number(p.split(':')[1])),
      descentPropellantKg: Number(first('DSCFUEL')),
      ascentPropellantKg: Number(first('ASCFUEL')),
      descentEmptyKg: Number(first('DSCEMPTYMASS')),
      ascentEmptyKg: Number(first('ASCEMPTYMASS')),
    },
    dsky: { prog: dsky.PROG, verb: dsky.VERB, noun: dsky.NOUN, r1: dsky.R1, r2: dsky.R2, r3: dsky.R3 },
    agc,
    imu: {
      gimbalRad: triple('GM'),
      pipaRemainder: triple('RP'),
      driftRadPerSec: { nbd: triple('NBD_'), adia: triple('ADIA_'), adsra: triple('ADSRA_') },
      pipaBiasMps2: triple('PBIAS_'),
      pipaScale: triple('PSCALE_'),
    },
    landingRadar: { antennaAngleDeg: Number(lr.ANTENNAANGLE) },
    descentEngine: { gimbalDeg: [gimbalDeg('PITCH'), gimbalDeg('ROLL')] },
    switches,
  };
}

/** One array element or key per line would make the file ten times longer; keep arrays on one line. */
export function serialize(padLoad) {
  const flat = JSON.stringify(padLoad, (key, value) => (Array.isArray(value) ? `@@${JSON.stringify(value)}@@` : value), 1);
  return `${flat.replace(/"@@(.*?)@@"/g, (_, array) => array.replace(/\\"/g, '"'))}\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = new URL('..', import.meta.url);
  const text = readFileSync(new URL('third_party/nassp/Apollo-11-PDI-T-15m.eagle.scn', root), 'utf8');
  const padLoad = buildPadLoad(text);
  writeFileSync(new URL('roms/Luminary099.pdi.json', root), serialize(padLoad));
  const words = padLoad.agc.erasable.filter((w) => w !== 0).length;
  console.log(`roms/Luminary099.pdi.json: ${words} erasable words, mission time ${padLoad.missionTime.toFixed(1)} s`);
}
