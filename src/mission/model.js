// Where Apollo 11 is at a given ground elapsed time.
//
// A planar model in an Earth-centred, non-rotating frame (kilometres), built
// from two-body arcs anchored to the mission's recorded times: parking orbit,
// a translunar ellipse that meets the Moon at lunar orbit insertion, circular
// lunar orbits, and a return ellipse that reaches entry interface on time.
// It is an approximation for visualisation, not a reconstruction of the
// tracked trajectory: the Moon's pull on the coasting spacecraft is left out.

import { T, MISSION_START, phaseAt } from './timeline.js';

export const R_EARTH = 6378;
export const R_MOON = 1737;
export const MU_EARTH = 398600.4;
export const MU_MOON = 4902.8;
export const MOON_DISTANCE = 394000;           // the Moon was near apogee in July 1969
const MOON_RATE = (2 * Math.PI) / (27.32 * 86400);
const TAU = 2 * Math.PI;

const PARKING_ALT = 185;
const PARKING_R = R_EARTH + PARKING_ALT;
const PARKING_RATE = Math.sqrt(MU_EARTH / PARKING_R ** 3);
const TLI_OFF_ALT = 334;
const LUNAR_ORBIT_ALT = 111;
const LUNAR_ORBIT_R = R_MOON + LUNAR_ORBIT_ALT;
const LUNAR_RATE = -Math.sqrt(MU_MOON / LUNAR_ORBIT_R ** 3);   // Apollo orbited the Moon east to west
const ENTRY_ALT = 122;

const lerp = (a, b, f) => a + (b - a) * f;
const clamp01 = (f) => Math.min(1, Math.max(0, f));
const polar = (r, angle) => ({ x: r * Math.cos(angle), y: r * Math.sin(angle) });
const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y });

/** Piecewise-linear interpolation through [t, value] pairs. */
export function keyframes(frames, t) {
  if (t <= frames[0][0]) return frames[0][1];
  for (let i = 1; i < frames.length; i++) {
    if (t <= frames[i][0]) {
      const [t0, v0] = frames[i - 1], [t1, v1] = frames[i];
      return lerp(v0, v1, (t - t0) / (t1 - t0));
    }
  }
  return frames[frames.length - 1][1];
}

/** Radius and true anomaly on an ellipse, `dt` seconds after perigee. */
export function kepler(a, e, mu, dt) {
  const M = Math.sqrt(mu / a ** 3) * dt;
  // Started at E = M, Newton's method overshoots and never settles on the very
  // eccentric coast ellipses (e near 0.98); from pi it converges for any M in 0..pi.
  let E = e > 0.8 ? Math.PI : M;
  for (let i = 0; i < 30; i++) E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
  const r = a * (1 - e * Math.cos(E));
  const nu = 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2), Math.sqrt(1 - e) * Math.cos(E / 2));
  return { r, nu };
}

/** Semi-major axis of the ellipse with perigee `rp` that is at radius `r` after `dt` seconds. */
function fitEllipse(rp, r, dt) {
  let lo = (rp + r) / 2 + 1, hi = 5e6;
  for (let i = 0; i < 80; i++) {
    const a = (lo + hi) / 2;
    // A larger ellipse is faster, so it is further out after the same time.
    if (kepler(a, 1 - rp / a, MU_EARTH, dt).r > r) hi = a;
    else lo = a;
  }
  return (lo + hi) / 2;
}

const moonAngleAt = (t) => MOON_RATE * (t - T.LOI1);          // the Moon is on the +x axis at LOI
export const moonAt = (t) => polar(MOON_DISTANCE, moonAngleAt(t));

// Outbound: perigee at TLI cut-off, arriving 111 km behind the Moon at LOI.
const OUT_RP = R_EARTH + TLI_OFF_ALT;
const OUT_R_ARRIVAL = MOON_DISTANCE + LUNAR_ORBIT_R;
const OUT_A = fitEllipse(OUT_RP, OUT_R_ARRIVAL, T.LOI1 - T.TLI_OFF);
const OUT_E = 1 - OUT_RP / OUT_A;
const OUT_APSE = -kepler(OUT_A, OUT_E, MU_EARTH, T.LOI1 - T.TLI_OFF).nu;   // arrival points along +x

// Return: leaving from the Moon at TEI cut-off towards a vacuum perigee 40 km up. The time of
// perigee is chosen so that the path crosses entry interface, 122 km up, exactly on time.
const BACK_RP = R_EARTH + 40;
let BACK_T_PERIGEE = T.ENTRY + 150, BACK_A = 0;
for (let pass = 0; pass < 4; pass++) {
  BACK_A = fitEllipse(BACK_RP, MOON_DISTANCE - LUNAR_ORBIT_R, BACK_T_PERIGEE - T.TEI_OFF);
  let lo = 0, hi = 3000;
  for (let i = 0; i < 50; i++) {
    const dt = (lo + hi) / 2;
    if (kepler(BACK_A, 1 - BACK_RP / BACK_A, MU_EARTH, dt).r > R_EARTH + ENTRY_ALT) hi = dt;
    else lo = dt;
  }
  BACK_T_PERIGEE = T.ENTRY + (lo + hi) / 2;
}
const BACK_E = 1 - BACK_RP / BACK_A;
const BACK_APSE = moonAngleAt(T.TEI_OFF) + kepler(BACK_A, BACK_E, MU_EARTH, BACK_T_PERIGEE - T.TEI_OFF).nu;

// The parking orbit is phased so that TLI ends at the perigee of the outbound ellipse.
const parkingAngleAt = (t) => OUT_APSE + PARKING_RATE * (t - T.TLI_OFF);
const PAD_ANGLE = parkingAngleAt(T.ORBIT) - 2640 / R_EARTH;    // insertion is 2640 km downrange

// Lunar orbit: Columbia passes behind the Moon (angle 0) at LOI.
const baseLunarAngleAt = (t) => LUNAR_RATE * (t - T.LOI1);
const LANDING_SITE_ANGLE = baseLunarAngleAt(T.TOUCHDOWN) - 0.35;   // Columbia was a little ahead overhead at landing
const ASCENT_ARC = 0.17;            // Eagle reaches orbit this far (radians) downrange of the landing site
const RENDEZVOUS_LEAD = 0.26;       // ... and 15 degrees behind Columbia, as the lift-off time was chosen for
// A constant orbital rate would leave Columbia anywhere along its orbit when Eagle lifts off. In the
// flight the phasing was right because lift-off was timed for it; here Columbia's phase is trimmed
// gradually during the surface stay (by less than half a revolution in eleven) to the same effect.
const PHASE_TRIM = (() => {
  const wanted = LANDING_SITE_ANGLE - ASCENT_ARC - RENDEZVOUS_LEAD;
  const error = wanted - baseLunarAngleAt(T.LM_ORBIT);
  return Math.atan2(Math.sin(error), Math.cos(error));
})();
const lunarAngleAt = (t) => baseLunarAngleAt(t) + PHASE_TRIM * clamp01((t - T.TOUCHDOWN) / (T.LM_ORBIT - T.TOUCHDOWN));

// Ascent, from the launch vehicle's flight evaluation: [GET s, value].
const ASCENT_ALT = [[0, 0], [30, 1.6], [66, 7.8], [83, 13.4], [135, 44], [162, 67], [197, 100], [300, 150],
  [460, 180], [548, 187], [T.ORBIT - 10, 191], [T.ORBIT, PARKING_ALT]];
const ASCENT_SPEED = [[0, 0.41], [66, 0.71], [135, 1.98], [162, 2.76], [300, 3.9], [460, 5.6], [548, 6.9],
  [T.ORBIT - 10, 7.79], [T.ORBIT, 7.79]];
const ASCENT_RANGE = [[0, 0], [66, 3], [135, 46], [162, 93], [300, 500], [460, 1150], [548, 1640], [T.ORBIT, 2640]];

// Entry and descent on the parachutes.
const ENTRY_ALT_FRAMES = [[T.ENTRY, ENTRY_ALT], [T.ENTRY + 80, 60], [T.ENTRY + 170, 56], [T.ENTRY + 300, 46],
  [T.ENTRY + 440, 20], [T.ENTRY + 540, 7.3], [T.ENTRY + 594, 3.2], [T.SPLASHDOWN, 0]];
const ENTRY_SPEED_FRAMES = [[T.ENTRY, 11.03], [T.ENTRY + 60, 10.9], [T.ENTRY + 110, 8.2], [T.ENTRY + 200, 6.6],
  [T.ENTRY + 330, 3.0], [T.ENTRY + 440, 0.6], [T.ENTRY + 540, 0.14], [T.ENTRY + 594, 0.05], [T.SPLASHDOWN, 0.009]];
const ENTRY_G_FRAMES = [[T.ENTRY, 0], [T.ENTRY + 28, 0.05], [T.ENTRY + 82, 6.5], [T.ENTRY + 130, 2.2],
  [T.ENTRY + 260, 3.6], [T.ENTRY + 400, 1.6], [T.ENTRY + 540, 1.0], [T.SPLASHDOWN, 1.0]];
const ENTRY_RANGE = 2770;   // km flown from entry interface to splashdown

/** Eagle's distance from the Moon's centre and angle while it flies on its own. */
function lmLunar(t) {
  const csm = lunarAngleAt(t);
  if (t < T.UNDOCK) return { r: LUNAR_ORBIT_R, angle: csm };
  if (t < T.DOI) return { r: LUNAR_ORBIT_R, angle: csm - 0.004 * clamp01((t - T.UNDOCK) / 1800) };
  if (t < T.PDI) {
    // Half an orbit from 111 km down to 15 km.
    const f = clamp01((t - T.DOI) / (T.PDI - T.DOI));
    return { r: R_MOON + lerp(LUNAR_ORBIT_ALT, 15, (1 - Math.cos(Math.PI * f)) / 2),
      angle: lerp(csm - 0.004, LANDING_SITE_ANGLE + 0.28, f * f * (3 - 2 * f)) };
  }
  if (t < T.TOUCHDOWN) {
    const f = clamp01((t - T.PDI) / (T.TOUCHDOWN - T.PDI));
    return { r: R_MOON + 15 * (1 - f) ** 1.6, angle: lerp(LANDING_SITE_ANGLE + 0.28, LANDING_SITE_ANGLE, 1 - (1 - f) ** 2) };
  }
  if (t < T.LM_LIFTOFF) return { r: R_MOON, angle: LANDING_SITE_ANGLE };
  if (t < T.LM_ORBIT) {
    const f = clamp01((t - T.LM_LIFTOFF) / (T.LM_ORBIT - T.LM_LIFTOFF));
    return { r: R_MOON + 17 * Math.sin((Math.PI / 2) * f), angle: LANDING_SITE_ANGLE - ASCENT_ARC * f * f };
  }
  if (t < T.DOCKING) {
    // Catching up from below and behind: the lower orbit is the faster one.
    const f = clamp01((t - T.LM_ORBIT) / (T.DOCKING - T.LM_ORBIT));
    const s = f * f * (3 - 2 * f);
    return { r: R_MOON + lerp(17, LUNAR_ORBIT_ALT, s), angle: csm + RENDEZVOUS_LEAD * (1 - s) };
  }
  return { r: LUNAR_ORBIT_R, angle: csm };
}

/**
 * @typedef {object} MissionState
 * @property {number} t
 * @property {import('./timeline.js').Phase} phase
 * @property {{x: number, y: number}} pos Columbia (or the whole stack), km from the Earth's centre
 * @property {{x: number, y: number}} lmPos Eagle
 * @property {{x: number, y: number}} moonPos
 * @property {'earth'|'moon'} body which body altitude and speed refer to
 * @property {number} altitudeKm
 * @property {number} speedKms
 * @property {number} earthDistanceKm from the Earth's centre
 * @property {number} moonDistanceKm from the Moon's centre
 * @property {number} lmAltitudeKm Eagle above the lunar surface
 * @property {boolean} burning a main engine is firing
 * @property {number} gLoad felt acceleration in g during ascent and entry, else 0
 * @property {number} downrangeKm along the ground during ascent and entry
 * @property {number} stage 1..3 during the Saturn's flight, else 0
 */

/** @returns {MissionState} */
export function stateAt(t) {
  t = Math.max(t, MISSION_START);
  const phase = phaseAt(t);
  const moonPos = moonAt(t);
  let pos, body = 'earth', altitudeKm, speedKms, burning = false, gLoad = 0, downrangeKm = 0, stage = 0;

  if (t < T.ORBIT) {
    altitudeKm = keyframes(ASCENT_ALT, t);
    speedKms = t < 0 ? 0.41 : keyframes(ASCENT_SPEED, t);
    downrangeKm = keyframes(ASCENT_RANGE, t);
    pos = polar(R_EARTH + altitudeKm, PAD_ANGLE + downrangeKm / R_EARTH);
    burning = t >= 0;
    stage = t < 162 ? 1 : t < 548 ? 2 : 3;
    gLoad = t < 0 ? 1 : keyframes([[0, 1.2], [135, 3.9], [136, 3.0], [161, 3.9], [163, 0.8], [460, 1.8], [461, 1.2],
      [547, 1.6], [549, 0.5], [T.ORBIT - 11, 0.7], [T.ORBIT - 9, 0]], t);
  } else if (t < T.TLI_ON) {
    altitudeKm = PARKING_ALT;
    speedKms = PARKING_RATE * PARKING_R;
    pos = polar(PARKING_R, parkingAngleAt(t));
  } else if (t < T.TLI_OFF) {
    const f = (t - T.TLI_ON) / (T.TLI_OFF - T.TLI_ON);
    altitudeKm = lerp(PARKING_ALT, TLI_OFF_ALT, f * f);
    speedKms = lerp(PARKING_RATE * PARKING_R, Math.sqrt(MU_EARTH * (2 / OUT_RP - 1 / OUT_A)), f);
    pos = polar(R_EARTH + altitudeKm, parkingAngleAt(t));
    burning = true;
    gLoad = lerp(0.6, 1.45, f);
  } else if (t < T.LOI1) {
    const { r, nu } = kepler(OUT_A, OUT_E, MU_EARTH, t - T.TLI_OFF);
    pos = polar(r, OUT_APSE + nu);
    altitudeKm = r - R_EARTH;
    speedKms = Math.sqrt(MU_EARTH * (2 / r - 1 / OUT_A));
  } else if (t < T.TEI_OFF) {
    pos = add(moonPos, polar(LUNAR_ORBIT_R, lunarAngleAt(t)));
    body = 'moon';
    altitudeKm = LUNAR_ORBIT_ALT;
    speedKms = Math.abs(LUNAR_RATE) * LUNAR_ORBIT_R;
    burning = (t < T.LOI1_OFF) || (t >= T.LOI2 && t < T.LOI2 + 17) || t >= T.TEI;
    if (t < T.LOI1_OFF) speedKms = lerp(2.52, speedKms, (t - T.LOI1) / (T.LOI1_OFF - T.LOI1));
    if (t >= T.TEI) speedKms = lerp(speedKms, 2.64, (t - T.TEI) / (T.TEI_OFF - T.TEI));
  } else if (t < T.ENTRY) {
    const { r, nu } = kepler(BACK_A, BACK_E, MU_EARTH, BACK_T_PERIGEE - t);
    pos = polar(r, BACK_APSE - nu);
    // The fitted ellipse starts on the Earth-facing side of the Moon; Columbia leaves from wherever
    // its orbit has carried it. Ease from one to the other over the first half hour.
    const f = clamp01((t - T.TEI_OFF) / 1800);
    if (f < 1) {
      const orbit = add(moonPos, polar(LUNAR_ORBIT_R, lunarAngleAt(t)));
      const s = f * f * (3 - 2 * f);
      pos = { x: lerp(orbit.x, pos.x, s), y: lerp(orbit.y, pos.y, s) };
    }
    altitudeKm = r - R_EARTH;
    speedKms = Math.sqrt(MU_EARTH * (2 / r - 1 / BACK_A));
  } else {
    const tt = Math.min(t, T.SPLASHDOWN);
    altitudeKm = keyframes(ENTRY_ALT_FRAMES, tt);
    speedKms = keyframes(ENTRY_SPEED_FRAMES, tt);
    gLoad = keyframes(ENTRY_G_FRAMES, tt);
    const f = (tt - T.ENTRY) / (T.SPLASHDOWN - T.ENTRY);
    downrangeKm = ENTRY_RANGE * (1 - (1 - f) ** 2.2);
    const entryAngle = BACK_APSE - kepler(BACK_A, BACK_E, MU_EARTH, BACK_T_PERIGEE - T.ENTRY).nu;
    pos = polar(R_EARTH + altitudeKm, entryAngle + downrangeKm / R_EARTH);
  }

  const lm = lmLunar(t);
  const lmFlying = t >= T.UNDOCK && t < T.LM_JETTISON;
  const lmPos = lmFlying ? add(moonPos, polar(lm.r, lm.angle)) : pos;
  if (phase.craft === 'LM' && lmFlying) {
    burning = (t >= T.DOI && t < T.DOI + 30) || (t >= T.PDI && t < T.TOUCHDOWN) || (t >= T.LM_LIFTOFF && t < T.LM_ORBIT);
  }

  const earthDistanceKm = Math.hypot(pos.x, pos.y);
  const moonDistanceKm = Math.hypot(pos.x - moonPos.x, pos.y - moonPos.y);
  return {
    t, phase, pos, lmPos, moonPos, body, altitudeKm, speedKms, earthDistanceKm, moonDistanceKm,
    lmAltitudeKm: lmFlying ? lm.r - R_MOON : altitudeKm,
    burning, gLoad, downrangeKm, stage,
  };
}

/** Points along the flown and planned path between two times, for drawing. */
export function pathBetween(t0, t1, steps = 240) {
  const points = [];
  for (let i = 0; i <= steps; i++) points.push(stateAt(lerp(t0, t1, i / steps)).pos);
  return points;
}

export const landingSiteAt = (t) => add(moonAt(t), polar(R_MOON, LANDING_SITE_ANGLE));
export const padPosition = () => polar(R_EARTH, PAD_ANGLE);
export { TAU };
