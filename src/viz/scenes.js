// Canvas renderers for the mission window: seven views of the flight, drawn as
// flat technical plates. Everything here is a pure function of its input: the
// star field, the surface features and the coast paths are built once when the
// module loads, and nothing at draw time is random.

import { stateAt, moonAt, landingSiteAt, padPosition, R_EARTH, R_MOON, MOON_DISTANCE } from '../mission/model.js';
import { T } from '../mission/timeline.js';

const TAU = Math.PI * 2;
const RAD = Math.PI / 180;

const BG = '#0b0d0e';
const LINE = '#f2f1ea';
const OCEAN = '#2b5f8a';
const LAND = '#6f8f5a';
const MOON_LIGHT = '#8d8d88';
const MOON_MID = '#6a6a66';
const MOON_DARK = '#4d4d4a';
const AMBER = '#f2b33d';
const GOLD = '#c9a24b';
const GOLD_DARK = '#8f7232';
const CHUTE = '#e8642c';
const HULL = '#c4c4bc';
const SOOT = '#1c1d1d';

const line = (a) => `rgba(242,241,234,${a})`;
const amber = (a) => `rgba(242,179,61,${a})`;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, f) => a + (b - a) * f;
const smooth = (a, b, v) => {
  const f = clamp((v - a) / (b - a), 0, 1);
  return f * f * (3 - 2 * f);
};

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** A repeatable value in 0..1 for an integer. */
function hash(n) {
  let x = Math.imul((n | 0) ^ 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

// ---------------------------------------------------------------- shared drawing

const STAR_COUNT = 150;
const STARS = (() => {
  const r = rng(1969);
  const a = new Float32Array(STAR_COUNT * 3);
  for (let i = 0; i < STAR_COUNT; i++) {
    a[i * 3] = r();
    a[i * 3 + 1] = r();
    a[i * 3 + 2] = 0.16 + 0.5 * r() ** 2.5;
  }
  return a;
})();

function stars(ctx, W, H, alpha) {
  if (alpha <= 0.02) return;
  const n = clamp(Math.round((W * H) / 5200), 24, STAR_COUNT);
  ctx.fillStyle = LINE;
  for (let i = 0; i < n; i++) {
    const b = STARS[i * 3 + 2];
    ctx.globalAlpha = alpha * b;
    const size = b > 0.5 ? 1.5 : 1;
    ctx.fillRect(Math.round(STARS[i * 3] * W), Math.round(STARS[i * 3 + 1] * H), size, size);
  }
  ctx.globalAlpha = 1;
}

let halo = true;   // dark outline behind labels; switched off over a bright sky

function text(ctx, str, x, y, align = 'left', alpha = 0.7, color = LINE) {
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  if (halo) {
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = BG;
    ctx.globalAlpha = 0.8;
    ctx.strokeText(str, x, y);
  }
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.fillText(str, x, y);
  ctx.globalAlpha = 1;
}

/** A label beside a point, flipped to the other side when it would leave the window. */
function tag(ctx, W, H, str, x, y, dx, dy = 0, alpha = 0.7, color = LINE) {
  const w = ctx.measureText(str).width;
  let align = dx >= 0 ? 'left' : 'right';
  let tx = x + dx;
  if (align === 'left' && tx + w > W - 6) { align = 'right'; tx = x - Math.abs(dx); }
  else if (align === 'right' && tx - w < 6) { align = 'left'; tx = x + Math.abs(dx); }
  text(ctx, str, tx, clamp(y + dy, 9, H - 9), align, alpha, color);
}

/** A centred label kept inside the window. */
function tagCentred(ctx, W, H, str, x, y, alpha = 0.7, color = LINE) {
  const w = ctx.measureText(str).width;
  text(ctx, str, clamp(x, w / 2 + 6, W - w / 2 - 6), clamp(y, 9, H - 9), 'center', alpha, color);
}

function flicker(view, amount = 1) {
  if (view.reducedMotion) return 1;
  return 1 + amount * (0.07 * Math.sin(view.t * 41.3) + 0.045 * Math.sin(view.t * 97.1 + 1.3));
}

/** An engine plume from (x, y) streaming towards `angle` (screen radians). */
function plume(ctx, x, y, angle, length, width, alpha = 1, pale = false) {
  if (length < 1 || alpha <= 0) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  const g = ctx.createLinearGradient(0, 0, length, 0);
  if (pale) {
    g.addColorStop(0, `rgba(255,236,208,${0.8 * alpha})`);
    g.addColorStop(0.4, `rgba(255,217,160,${0.35 * alpha})`);
    g.addColorStop(1, 'rgba(255,217,160,0)');
  } else {
    g.addColorStop(0, `rgba(255,217,160,${alpha})`);
    g.addColorStop(0.4, `rgba(255,138,61,${0.75 * alpha})`);
    g.addColorStop(1, 'rgba(255,138,61,0)');
  }
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(0, -width / 2);
  ctx.quadraticCurveTo(length * 0.3, -width * 0.95, length, 0);
  ctx.quadraticCurveTo(length * 0.3, width * 0.95, 0, width / 2);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = `rgba(255,246,230,${0.7 * alpha})`;
  ctx.beginPath();
  ctx.moveTo(0, -width * 0.26);
  ctx.lineTo(length * 0.34, 0);
  ctx.lineTo(0, width * 0.26);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function ring(ctx, x, y, r, style, width = 1) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.strokeStyle = style;
  ctx.lineWidth = width;
  ctx.stroke();
}

function disc(ctx, x, y, r, style) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fillStyle = style;
  ctx.fill();
}

// A side view that follows a vehicle over a round body. The vehicle's local
// vertical is up on screen; `d` is distance along the ground from the vehicle
// and `a` altitude, both in the body's unit (km for the Earth, m for the Moon).
const cam = { ex: 0, gy: 0, s: 1, R: 1 };
const camX = (d, a) => cam.ex + (cam.R + a) * Math.sin(d / cam.R) * cam.s;
const camY = (d, a) => cam.gy + (cam.R - (cam.R + a) * Math.cos(d / cam.R)) * cam.s;

/** Screen height of the shell at altitude `a` above the screen column `sx`. */
function limbY(sx, a) {
  const dx = (sx - cam.ex) / cam.s;
  const rr = cam.R + a;
  return Math.abs(dx) < rr ? cam.gy + (cam.R - Math.sqrt(rr * rr - dx * dx)) * cam.s : cam.gy + cam.R * cam.s;
}

function traceLimb(ctx, W, a, segments) {
  for (let i = 0; i <= segments; i++) {
    const sx = -2 + ((W + 4) * i) / segments;
    if (i === 0) ctx.moveTo(sx, limbY(sx, a));
    else ctx.lineTo(sx, limbY(sx, a));
  }
}

function fillBelowLimb(ctx, W, H, style) {
  ctx.beginPath();
  traceLimb(ctx, W, 0, 48);
  ctx.lineTo(W + 2, H + 2);
  ctx.lineTo(-2, H + 2);
  ctx.closePath();
  ctx.fillStyle = style;
  ctx.fill();
}

// The colour of the air seen from the side, by altitude as a fraction of 100 km.
const SKY = [[0, '#4f84b0'], [0.1, '#3b6d9a'], [0.25, '#234a70'], [0.45, '#122537'], [0.75, '#0c1116'], [1, 'rgba(11,13,14,0)']];

function earthSky(ctx, W, H) {
  const radius = cam.R * cam.s, top = 100 * cam.s;
  // Zoomed in, the shells are flat to well under a pixel; zoomed out they follow the limb.
  const g = radius < 2e5
    ? ctx.createRadialGradient(cam.ex, cam.gy + radius, radius, cam.ex, cam.gy + radius, radius + top)
    : ctx.createLinearGradient(0, cam.gy, 0, cam.gy - top);
  for (const [stop, colour] of SKY) g.addColorStop(stop, colour);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

function earthSea(ctx, W, H) {
  const g = ctx.createLinearGradient(0, cam.gy, 0, H + 2);
  g.addColorStop(0, OCEAN);
  g.addColorStop(1, '#1b3d5a');
  fillBelowLimb(ctx, W, H, g);
}

function limbLine(ctx, W, style) {
  ctx.beginPath();
  traceLimb(ctx, W, 0, 48);
  ctx.strokeStyle = style;
  ctx.lineWidth = 1;
  ctx.stroke();
}

// ---------------------------------------------------------------- 1 · ascent

/** A running mean that leaves both ends of the series where they are. */
function eased(series, half, passes = 2) {
  let a = series;
  for (let pass = 0; pass < passes; pass++) {
    const b = new Float64Array(a.length);
    for (let i = 0; i < a.length; i++) {
      const reach = Math.min(half, i, a.length - 1 - i);
      let sum = 0;
      for (let j = i - reach; j <= i + reach; j++) sum += a[j];
      b[i] = sum / (2 * reach + 1);
    }
    a = b;
  }
  return a;
}

/** Value of a one-sample-per-second series at a fractional second. */
function sample(series, seconds) {
  const i = clamp(Math.floor(seconds), 0, series.length - 2);
  return lerp(series[i], series[i + 1], clamp(seconds - i, 0, 1));
}

/**
 * Continue the current path along a flight profile (downrange and altitude per second)
 * from second i0 to i1, rounded so that it stays a curve however far the camera is zoomed in.
 */
function traceProfile(ctx, rng, alt, range, i0, i1) {
  if (i1 <= i0) return;
  let px = camX(rng[i0] - range, alt[i0]), py = camY(rng[i0] - range, alt[i0]);
  ctx.lineTo(px, py);
  for (let i = i0 + 1; i <= i1; i++) {
    const x = camX(rng[i] - range, alt[i]), y = camY(rng[i] - range, alt[i]);
    ctx.quadraticCurveTo(px, py, (px + x) / 2, (py + y) / 2);
    px = x; py = y;
  }
  ctx.lineTo(px, py);
}

// The model gives the ascent as straight lines between a dozen recorded points.
// For drawing, the corners are rounded, and the first minute is stood upright:
// the real vehicle climbed straight past the tower before it pitched over.
const ASCENT_N = Math.floor(T.ORBIT) + 1;
const [ASCENT_ALT, ASCENT_RNG] = (() => {
  const alt = new Float64Array(ASCENT_N), rng = new Float64Array(ASCENT_N);
  for (let i = 0; i < ASCENT_N; i++) {
    const s = stateAt(Math.min(i, T.ORBIT - 0.001));
    alt[i] = s.altitudeKm;
    rng[i] = s.downrangeKm * smooth(8, 75, i);
  }
  return [eased(alt, 12), eased(rng, 12)];
})();
const PAD_HEIGHT = 0.0175;          // km: the launcher platform's deck above the ground
const STAGINGS = [
  { t: 162, name: 'S-IC', length: 42, vx: 2.4, vy: 0.95, g: 0.0095 },
  { t: 548, name: 'S-II', length: 24.5, vx: 6.0, vy: 0, g: 0.002 },
];

/** The Saturn V in metres, y up, origin at the bottom of what is left of the stack. */
function drawSaturn(ctx, stage, withTower) {
  const WHITE = LINE, BLACK = '#17191a';
  ctx.translate(0, stage === 1 ? 3.4 : stage === 2 ? -42 : -72);
  const band = (x0, x1, y0, y1) => ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
  const bell = (x, y, w, h) => {
    ctx.beginPath();
    ctx.moveTo(x - w * 0.3, y);
    ctx.lineTo(x + w * 0.3, y);
    ctx.lineTo(x + w / 2, y - h);
    ctx.lineTo(x - w / 2, y - h);
    ctx.closePath();
    ctx.fill();
  };
  ctx.fillStyle = '#3a3c3c';
  if (stage === 1) for (const x of [-3.4, 0, 3.4]) bell(x, 0, 3.0, 3.4);
  else if (stage === 2) for (const x of [-2.6, 0, 2.6]) bell(x, 42, 2.0, 2.4);
  else bell(0, 72, 2.0, 2.4);

  ctx.fillStyle = WHITE;
  if (stage === 1) {
    for (const side of [-1, 1]) {
      // engine fairing and fin
      ctx.beginPath();
      ctx.moveTo(side * 5.0, 9.5);
      ctx.lineTo(side * 6.5, 2.6);
      ctx.lineTo(side * 9.4, 0.4);
      ctx.lineTo(side * 9.4, 0);
      ctx.lineTo(side * 5.0, 0);
      ctx.closePath();
      ctx.fill();
    }
    band(-5.05, 5.05, 0, 42);
  }
  if (stage <= 2) {
    band(-5.05, 5.05, 42, 66.5);
    ctx.beginPath();
    ctx.moveTo(-5.05, 66.4);
    ctx.lineTo(5.05, 66.4);
    ctx.lineTo(3.3, 72.1);
    ctx.lineTo(-3.3, 72.1);
    ctx.closePath();
    ctx.fill();
  }
  band(-3.3, 3.3, 72, 85.4);
  ctx.beginPath();                                   // adapter that houses Eagle
  ctx.moveTo(-3.3, 85.3);
  ctx.lineTo(3.3, 85.3);
  ctx.lineTo(1.95, 93.9);
  ctx.lineTo(-1.95, 93.9);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#d6d6cf';
  band(-1.95, 1.95, 93.8, 98.9);                     // service module
  ctx.fillStyle = WHITE;
  ctx.beginPath();                                   // command module
  ctx.moveTo(-1.95, 98.8);
  ctx.lineTo(1.95, 98.8);
  ctx.lineTo(0.45, 102.3);
  ctx.lineTo(-0.45, 102.3);
  ctx.closePath();
  ctx.fill();
  if (withTower) {
    band(-0.33, 0.33, 104.6, 109.6);
    ctx.beginPath();
    ctx.moveTo(-0.33, 109.5);
    ctx.lineTo(0.33, 109.5);
    ctx.lineTo(0, 110.6);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-0.45, 102.3);
    ctx.lineTo(-0.2, 104.7);
    ctx.lineTo(0.2, 104.7);
    ctx.lineTo(0.45, 102.3);
    ctx.closePath();
    ctx.fill();
  }

  // Roll pattern: black panels that tell the ground cameras how the stack is turned.
  ctx.fillStyle = BLACK;
  if (stage === 1) {
    band(-2.4, 2.4, 1.2, 17.5);
    band(-4.3, -2.0, 36.2, 41.6);
    band(2.0, 4.3, 36.2, 41.6);
  }
  if (stage <= 2) {
    band(-2.0, 2.0, 42.6, 47.4);
    band(-2.6, -0.2, 66.8, 71.6);
  }
  band(0.2, 2.6, 72.4, 74.6);
  band(-2.9, 2.9, 84.4, 85.3);
}

function drawPad(ctx, armsOut) {
  // Metres, y up, origin on the ground under the rocket's centre line.
  const STEEL = '#b0563c';
  ctx.fillStyle = '#4b4f50';
  for (const x of [-34, -18, -6, 6, 16]) ctx.fillRect(x - 1, 0, 2, 7);
  ctx.fillStyle = '#6b7071';
  ctx.fillRect(-40, 6.8, 60, 7.3);
  ctx.strokeStyle = STEEL;
  const x0 = -36, x1 = -24, base = 14.1, top = 126;
  ctx.beginPath();
  ctx.moveTo(x0, base); ctx.lineTo(x0, top);
  ctx.moveTo(x1, base); ctx.lineTo(x1, top);
  const levels = 18, rise = (top - base) / levels;
  for (let i = 0; i <= levels; i++) {
    const y = base + i * rise;
    ctx.moveTo(x0, y); ctx.lineTo(x1, y);
    if (i < levels) {
      ctx.moveTo(i % 2 ? x0 : x1, y);
      ctx.lineTo(i % 2 ? x1 : x0, y + rise);
    }
  }
  // hammerhead crane and lightning mast
  ctx.moveTo(-47, top + 5); ctx.lineTo(-12, top + 5);
  ctx.moveTo(-47, top + 5); ctx.lineTo(x0, top);
  ctx.moveTo(-12, top + 5); ctx.lineTo(x1, top);
  ctx.moveTo(-30, top + 5); ctx.lineTo(-30, top + 24);
  // swing arms to the three stages and the spacecraft
  for (const [y, reach] of [[32, 5.4], [50, 5.4], [62, 5.4], [78, 5.4], [88, 3.6], [96, 3.6], [107, 2.6], [112, 2.2]]) {
    ctx.moveTo(x1, y);
    ctx.lineTo(armsOut ? -reach : x1 + 7, y);
  }
  ctx.stroke();
}

function drawAscent(ctx, W, H, view) {
  const st = view.state, t = view.t;
  const alt = sample(ASCENT_ALT, t), range = sample(ASCENT_RNG, t);
  cam.R = R_EARTH;
  cam.s = (lerp(0.55, 0.28, smooth(8, 190, alt)) * H) / (alt + 0.14);
  cam.ex = W * lerp(0.52, 0.6, smooth(0.3, 20, alt));
  cam.gy = H * 0.8;
  const s = cam.s;
  halo = alt > 45;

  stars(ctx, W, H, smooth(40, 90, alt));
  earthSky(ctx, W, H);
  earthSea(ctx, W, H);

  // Florida: land from far inland to the beach just east of the pad.
  const dLeft = Math.max(-200, (-cam.ex / s) * 1.05 + range) - range;
  const dRight = Math.min(0.75, ((W - cam.ex) / s) * 1.05 + range) - range;
  if (dRight > dLeft) {
    ctx.beginPath();
    for (let i = 0; i <= 16; i++) {
      const d = lerp(dLeft, dRight, i / 16);
      if (i === 0) ctx.moveTo(camX(d, 0), camY(d, 0));
      else ctx.lineTo(camX(d, 0), camY(d, 0));
    }
    // Seen from further up, the land thins to a strip along the limb and the coast runs off towards the viewer.
    const thin = smooth(1, 25, alt);
    const depth = lerp(H - cam.gy + 4, 5, thin);
    for (let i = 16; i >= 0; i--) {
      const d = lerp(dLeft, dRight, i / 16);
      ctx.lineTo(camX(d, 0) - (i / 16) * depth * 0.8 * thin, camY(d, 0) + depth);
    }
    ctx.closePath();
    const ground = ctx.createLinearGradient(0, cam.gy, 0, cam.gy + depth);
    ground.addColorStop(0, '#566b4c');
    ground.addColorStop(1 - 0.6 * thin, '#4b5e44');
    ground.addColorStop(1, `rgba(75,94,68,${1 - thin})`);
    ctx.fillStyle = ground;
    ctx.fill();
  }
  limbLine(ctx, W, line(0.28));

  const px = camX(-range, 0), py = camY(-range, 0);
  const padScale = s / 1000;
  if (padScale * 150 > 5 && px > -200 && px < W + 200) {
    ctx.save();
    ctx.translate(px, py);
    ctx.scale(padScale, -padScale);
    ctx.lineWidth = Math.min(1.2 / padScale, 0.9);
    drawPad(ctx, t < 0);
    ctx.restore();
  }

  // The road ahead, faint, and the road behind.
  const now = clamp(Math.floor(t), 0, ASCENT_N - 1);
  const ry = alt + PAD_HEIGHT;
  if (t < T.ORBIT) {
    ctx.beginPath();
    ctx.moveTo(camX(0, ry), camY(0, ry));
    traceProfile(ctx, ASCENT_RNG, ASCENT_ALT, range, now + 1, ASCENT_N - 1);
    ctx.strokeStyle = line(0.2 * smooth(0.4, 4, alt));
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  if (t > 0) {
    ctx.beginPath();
    ctx.moveTo(camX(-range, PAD_HEIGHT), camY(-range, PAD_HEIGHT));
    traceProfile(ctx, ASCENT_RNG, ASCENT_ALT, range, 1, now);
    ctx.lineTo(camX(0, ry), camY(0, ry));
    ctx.strokeStyle = line(0.85);
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  const iconLength = clamp(0.16 * H, 40, 100);
  for (const drop of STAGINGS) {
    if (t < drop.t) continue;
    const dt = t - drop.t;
    const d0 = ASCENT_RNG[drop.t] - range, a0 = ASCENT_ALT[drop.t];
    const mx = camX(d0, a0), my = camY(d0, a0);
    ring(ctx, mx, my, 3, line(0.7));
    if (mx > -40 && mx < W + 40) tag(ctx, W, H, drop.name, mx, my, 7, 13, 0.6);
    const a = a0 + drop.vy * dt - 0.5 * drop.g * dt * dt;
    if (a > 0) {
      const d = d0 + drop.vx * dt;
      const u = Math.max(s / 1000, (iconLength * 0.55) / 114);
      ctx.save();
      ctx.translate(camX(d, a), camY(d, a));
      ctx.rotate(view.reducedMotion ? 1.1 : 1.1 + dt * 0.35);
      ctx.fillStyle = line(0.75);
      ctx.fillRect(-5 * u, (-drop.length / 2) * u, 10 * u, drop.length * u);
      ctx.fillStyle = '#17191a';
      ctx.fillRect(-2.2 * u, (-drop.length / 2 + 2) * u, 4.4 * u, drop.length * 0.3 * u);
      ctx.restore();
    }
  }

  // The rocket leans along its path.
  const a0 = clamp(now - 8, 0, ASCENT_N - 1), a1 = clamp(now + 8, 0, ASCENT_N - 1);
  const tilt = t <= 0 ? 0 : clamp(Math.atan2(ASCENT_RNG[a1] - ASCENT_RNG[a0], ASCENT_ALT[a1] - ASCENT_ALT[a0]), 0, Math.PI / 2);
  const stage = st.stage || 3;
  const withTower = t < 197;
  const stackLength = stage === 1 ? 114 : stage === 2 ? 68.6 : withTower ? 38.6 : 30.3;
  const u = Math.max(s / 1000, iconLength / (stage === 1 ? 114 : stage === 2 ? 84 : 56));
  // Drawn larger than life once the camera pulls back, the icon straddles its true position.
  const lift = clamp((u * 1000) / s - 1, 0, 1) * 0.5 * stackLength * u;
  const rx = cam.ex - Math.sin(tilt) * lift;
  const ryScreen = camY(0, ry) + Math.cos(tilt) * lift;

  if (st.burning) {
    const k = flicker(view);
    const reach = (stage === 1 ? lerp(75, 170, smooth(0, 45, alt)) : stage === 2 ? 34 : 22) * u * k;
    const girth = (stage === 1 ? lerp(11, 26, smooth(5, 60, alt)) : stage === 2 ? 9 : 4.5) * u;
    ctx.save();
    if (alt < 0.2) {
      ctx.beginPath();
      ctx.rect(0, 0, W, py - 7 * padScale);
      ctx.clip();
    }
    plume(ctx, rx, ryScreen, tilt + Math.PI / 2, reach, girth, stage === 1 ? 0.95 : 0.7, stage !== 1);
    ctx.restore();
    if (t < 9) {
      // Flame trench: the exhaust is turned sideways under the pad.
      const out = (1 - smooth(4, 9, t)) * smooth(0, 1.5, t) * k;
      plume(ctx, px + 14 * padScale, py - 3 * padScale, 0, 150 * padScale * out, 14 * padScale, 0.8);
      plume(ctx, px - 14 * padScale, py - 3 * padScale, Math.PI, 150 * padScale * out, 14 * padScale, 0.8);
    }
  }
  ctx.save();
  ctx.translate(rx, ryScreen);
  ctx.rotate(tilt);
  ctx.scale(u, -u);
  drawSaturn(ctx, stage, withTower);
  ctx.restore();

  const tipX = rx + Math.sin(tilt) * stackLength * u, tipY = ryScreen - Math.cos(tilt) * stackLength * u;
  tag(ctx, W, H, 'Saturn V', Math.max(rx, tipX) + 12, (ryScreen + tipY) / 2, 4, tilt > 0.6 ? -14 : 0, 0.75);
}

// ---------------------------------------------------------------- 2 · Earth orbit

const EARTH_SPIN = TAU / 86164;
const PAD_ANGLE = Math.atan2(padPosition().y, padPosition().x);
const PAD_LONGITUDE = -80.6 * RAD;
// Lift-off was at 08:10 local solar time: the pad still had 58° to turn to face the Sun.
const SUN_ANGLE = PAD_ANGLE + 57.6 * RAD;

// Coasts seen from above the north pole, [latitude, longitude] pairs.
const COASTS = [
  [60, -165, 66, -168, 71, -156, 70, -141, 69, -125, 68, -108, 64, -93, 58, -94, 55, -83, 51, -80, 55, -78, 62, -78,
    60, -65, 53, -56, 47, -53, 45, -62, 42, -70, 35, -76, 31, -81, 25, -80, 27, -83, 30, -85, 29, -94, 22, -98,
    18, -94, 21, -90, 21, -87, 16, -88, 15, -84, 10, -83, 9, -79, 7, -78, 8, -83, 13, -88, 16, -96, 20, -106,
    23, -107, 30, -114, 32, -117, 40, -124, 48, -125, 55, -131, 59, -138, 60, -147, 58, -153, 55, -162],
  [8, -77, 11, -75, 12, -71, 10, -64, 8, -60, 5, -52, 0, -50, 0, -80, 4, -78],
  [60, -44, 65, -40, 70, -22, 76, -19, 81, -14, 83, -32, 81, -60, 78, -72, 75, -58, 70, -54, 64, -51],
  [36, -6, 43, -9, 44, -1, 48, -5, 51, 2, 53, 6, 57, 8, 58, 7, 62, 5, 68, 14, 71, 26, 69, 33, 64, 38, 68, 44, 68, 55,
    70, 66, 73, 70, 73, 86, 77, 104, 73, 113, 71, 131, 72, 141, 70, 160, 69, 171, 66, -172, 62, 179, 60, 165, 56, 163,
    51, 157, 59, 152, 59, 143, 54, 137, 47, 139, 43, 132, 38, 128, 35, 129, 35, 126, 39, 125, 40, 121, 38, 118,
    37, 122, 32, 121, 28, 121, 23, 117, 21, 110, 19, 106, 13, 109, 10, 107, 9, 105, 13, 100, 7, 100, 1, 103, 4, 101,
    8, 98, 16, 97, 16, 94, 22, 91, 21, 87, 16, 81, 8, 77, 13, 75, 21, 72, 24, 67, 25, 61, 27, 56, 30, 49, 24, 51,
    26, 56, 22, 60, 17, 55, 13, 45, 20, 40, 28, 35, 31, 34, 36, 36, 37, 28, 41, 26, 38, 24, 42, 19, 45, 13, 40, 18,
    38, 16, 44, 8, 43, 4, 37, -2],
  [36, -6, 37, 10, 33, 11, 31, 20, 32, 32, 30, 33, 22, 37, 15, 40, 11, 43, 12, 51, 5, 48, 0, 42, 0, 9, 4, 9, 6, 2,
    5, -4, 4, -8, 8, -13, 15, -17, 21, -17, 28, -13, 33, -8],
  [50, -5, 51, 1, 53, 0, 58, -3, 58, -6, 54, -5, 52, -10],
  [31, 131, 35, 136, 36, 141, 41, 141, 45, 142, 43, 145, 42, 140, 37, 137, 34, 131],
  [64, -22, 66, -18, 65, -14, 63, -19],
].map((flat) => {
  const polar = new Float32Array(flat.length);
  for (let i = 0; i < flat.length; i += 2) {
    polar[i] = Math.cos(flat[i] * RAD);          // distance from the pole in the projection
    polar[i + 1] = flat[i + 1] * RAD;
  }
  return polar;
});

/** The Earth from above the north pole, turned to where it was at time t. */
function drawEarthDisc(ctx, cx, cy, r, t) {
  const turn = PAD_ANGLE - PAD_LONGITUDE + EARTH_SPIN * t;
  const glow = ctx.createRadialGradient(cx, cy, r, cx, cy, r * 1.06);
  glow.addColorStop(0, 'rgba(120,170,215,0.38)');
  glow.addColorStop(1, 'rgba(120,170,215,0)');
  disc(ctx, cx, cy, r * 1.06, glow);
  disc(ctx, cx, cy, r, OCEAN);
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.clip();
  ctx.fillStyle = LAND;
  for (const coast of COASTS) {
    ctx.beginPath();
    for (let i = 0; i < coast.length; i += 2) {
      const x = cx + r * coast[i] * Math.cos(coast[i + 1] + turn);
      const y = cy - r * coast[i] * Math.sin(coast[i + 1] + turn);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
  }
  disc(ctx, cx, cy, r * 0.065, 'rgba(242,241,234,0.6)');            // polar ice
  // Night side, with a soft terminator.
  const sun = SUN_ANGLE + (TAU / (365.25 * 86400)) * t;
  const sx = Math.cos(sun), sy = -Math.sin(sun);
  const night = ctx.createLinearGradient(cx - sx * r * 0.04, cy - sy * r * 0.04, cx + sx * r * 0.04, cy + sy * r * 0.04);
  night.addColorStop(0, 'rgba(6,9,13,0.72)');
  night.addColorStop(1, 'rgba(6,9,13,0)');
  ctx.fillStyle = night;
  ctx.fillRect(cx - r, cy - r, 2 * r, 2 * r);
  ctx.restore();
  ring(ctx, cx, cy, r, 'rgba(165,200,232,0.55)');
}

const PARKING_R = stateAt(T.ORBIT + 1).earthDistanceKm;
const TLI_PATH = (() => {
  // The burn, then the first fifty minutes of the coast.
  const n = 96, xs = new Float64Array(n), ys = new Float64Array(n), ts = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = i < 60 ? lerp(T.TLI_ON, T.TLI_OFF, i / 59) : T.TLI_OFF + (i - 59) * 85;
    const p = stateAt(t).pos;
    xs[i] = p.x; ys[i] = p.y; ts[i] = t;
  }
  return { n, xs, ys, ts };
})();

function drawEarthOrbit(ctx, W, H, view) {
  const st = view.state, t = view.t;
  halo = true;
  stars(ctx, W, H, 1);
  const cx = W / 2, cy = H / 2;
  const r = Math.min(0.35 * H, 0.4 * W);
  const k = r / R_EARTH;
  drawEarthDisc(ctx, cx, cy, r, t);

  // Where the rocket stood: the Earth has turned under the orbit since.
  const padNow = PAD_ANGLE + EARTH_SPIN * Math.max(0, t);
  const pcx = Math.cos(padNow), pcy = -Math.sin(padNow);
  ctx.beginPath();
  ctx.moveTo(cx + pcx * r * 0.955, cy + pcy * r * 0.955);
  ctx.lineTo(cx + pcx * r, cy + pcy * r);
  ctx.strokeStyle = line(0.8);
  ctx.lineWidth = 1.5;
  ctx.stroke();
  text(ctx, 'Kap Kennedy', cx + pcx * r * 0.92, cy + pcy * r * 0.92, pcx > 0 ? 'right' : 'left', 0.6);

  ring(ctx, cx, cy, PARKING_R * k, line(0.3));

  // The way out, dashed until it is flown.
  const P = TLI_PATH;
  ctx.beginPath();
  for (let i = 0; i < P.n; i++) {
    if (i === 0) ctx.moveTo(cx + P.xs[i] * k, cy - P.ys[i] * k);
    else ctx.lineTo(cx + P.xs[i] * k, cy - P.ys[i] * k);
  }
  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = amber(t >= T.TLI_ON ? 0.55 : 0.32);
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.setLineDash([]);

  const px = cx + st.pos.x * k, py = cy - st.pos.y * k;
  const angle = Math.atan2(st.pos.y, st.pos.x);
  if (t >= T.TLI_ON) {
    ctx.beginPath();
    ctx.moveTo(cx + P.xs[0] * k, cy - P.ys[0] * k);
    for (let i = 1; i < P.n && P.ts[i] <= t; i++) ctx.lineTo(cx + P.xs[i] * k, cy - P.ys[i] * k);
    ctx.lineTo(px, py);
    ctx.strokeStyle = AMBER;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  // The last stretch of the parking orbit.
  const rate = st.speedKms / st.earthDistanceKm;
  const from = t >= T.TLI_ON ? Math.atan2(P.ys[0], P.xs[0]) : angle;
  const swept = Math.min(1.6, rate * Math.max(0, Math.min(t, T.TLI_ON) - T.ORBIT));
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    ctx.arc(cx, cy, PARKING_R * k, -from + (swept * i) / 4, -from + (swept * (i + 1)) / 4);
    ctx.strokeStyle = line(0.85 * (1 - i / 4));
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  // The stack flies engine-last, anticlockwise seen from the north.
  const heading = -(angle + Math.PI / 2);
  if (st.burning) plume(ctx, px, py, heading + Math.PI, 26 * flicker(view), 7, 0.85, true);
  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(heading);
  ctx.fillStyle = LINE;
  ctx.fillRect(-6, -2.2, 8, 4.4);
  ctx.beginPath();
  ctx.moveTo(2, -2.2);
  ctx.lineTo(7, -1.1);
  ctx.lineTo(9.5, 0);
  ctx.lineTo(7, 1.1);
  ctx.lineTo(2, 2.2);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ring(ctx, px, py, 11, amber(0.8));
  const ox = Math.cos(angle), oy = -Math.sin(angle);
  tag(ctx, W, H, 'Apollo 11', px + ox * 16, py + oy * 16, ox >= 0 ? 4 : -4, 0, 0.8);

  const ex = W - 16, ey = H - 18;
  if (t < T.TLI_ON) text(ctx, 'Parkbahn 185 km', ex, ey, 'right', 0.55);
  else text(ctx, 'Einschuss zum Mond', ex, ey, 'right', 0.7, AMBER);
}

// ---------------------------------------------------------------- 3 · cislunar map

const CIS = (() => {
  const N = 220;
  // Turn the map so that the stretch of the Moon's orbit used during the flight runs along the top.
  const mid = (Math.atan2(moonAt(T.TLI_OFF).y, moonAt(T.TLI_OFF).x) + Math.atan2(moonAt(T.ENTRY).y, moonAt(T.ENTRY).x)) / 2;
  const turn = Math.PI / 2 - mid, c = Math.cos(turn), s = Math.sin(turn);
  const rx = (p) => p.x * c - p.y * s, ry = (p) => p.x * s + p.y * c;
  const box = { x0: -R_EARTH, x1: R_EARTH, y0: -R_EARTH, y1: R_EARTH };
  const grow = (x, y, pad = 0) => {
    box.x0 = Math.min(box.x0, x - pad); box.x1 = Math.max(box.x1, x + pad);
    box.y0 = Math.min(box.y0, y - pad); box.y1 = Math.max(box.y1, y + pad);
  };
  const leg = (t0, t1, denseAtStart) => {
    const xs = new Float64Array(N + 1), ys = new Float64Array(N + 1), ts = new Float64Array(N + 1);
    for (let i = 0; i <= N; i++) {
      const f = i / N;
      // More samples near the Earth, where the path bends.
      const t = lerp(t0, t1, denseAtStart ? f ** 2.2 : 1 - (1 - f) ** 2.2);
      const p = stateAt(t).pos;
      xs[i] = rx(p); ys[i] = ry(p); ts[i] = t;
      grow(xs[i], ys[i]);
    }
    return { xs, ys, ts, t0, t1 };
  };
  const out = leg(T.TLI_OFF, T.LOI1 - 1, true);
  const back = leg(T.TEI_OFF, T.ENTRY - 1, false);
  for (let i = 0; i <= 24; i++) {
    const m = moonAt(lerp(T.TLI_OFF, T.ENTRY, i / 24));
    grow(rx(m), ry(m), R_MOON);
  }
  const days = [];
  for (let h = 24; h * 3600 < T.ENTRY; h += 24) {
    const t = h * 3600;
    if ((t > T.TLI_OFF && t < T.LOI1) || (t > T.TEI_OFF && t < T.ENTRY)) {
      const p = stateAt(t).pos;
      days.push({ t, x: rx(p), y: ry(p), label: `${h} h`, outbound: t < T.LOI1 });
    }
  }
  const moonStart = Math.atan2(moonAt(T.TLI_OFF).y, moonAt(T.TLI_OFF).x) + turn;
  const moonEnd = Math.atan2(moonAt(T.ENTRY).y, moonAt(T.ENTRY).x) + turn;
  const meet = moonAt(T.LOI1);
  return { out, back, box, days, rx, ry, moonStart, moonEnd, meetX: rx(meet), meetY: ry(meet), N };
})();

function drawCislunar(ctx, W, H, view) {
  const st = view.state, t = view.t;
  halo = true;
  stars(ctx, W, H, 0.8);
  const padX = Math.max(30, 0.06 * W), padTop = Math.max(26, 0.09 * H), padBottom = Math.max(36, 0.12 * H);
  const bw = CIS.box.x1 - CIS.box.x0, bh = CIS.box.y1 - CIS.box.y0;
  const s = Math.min((W - 2 * padX) / bw, (H - padTop - padBottom) / bh);
  const ox = padX + (W - 2 * padX - bw * s) / 2 - CIS.box.x0 * s;
  const oy = padTop + (H - padTop - padBottom - bh * s) / 2 + CIS.box.y1 * s;
  const X = (x) => ox + x * s, Y = (y) => oy - y * s;

  // The Moon's orbit, stronger along the part it travels during the flight.
  ring(ctx, ox, oy, MOON_DISTANCE * s, line(0.09));
  ctx.beginPath();
  ctx.arc(ox, oy, MOON_DISTANCE * s, -CIS.moonEnd, -CIS.moonStart);
  ctx.strokeStyle = line(0.24);
  ctx.lineWidth = 1;
  ctx.stroke();

  for (const leg of [CIS.out, CIS.back]) {
    ctx.beginPath();
    ctx.moveTo(X(leg.xs[0]), Y(leg.ys[0]));
    for (let i = 1; i <= CIS.N; i++) ctx.lineTo(X(leg.xs[i]), Y(leg.ys[i]));
    ctx.strokeStyle = line(0.26);
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  const sx = X(CIS.rx(st.pos)), sy = Y(CIS.ry(st.pos));
  for (const leg of [CIS.out, CIS.back]) {
    if (t <= leg.t0) continue;
    ctx.beginPath();
    ctx.moveTo(X(leg.xs[0]), Y(leg.ys[0]));
    for (let i = 1; i <= CIS.N && leg.ts[i] <= t; i++) ctx.lineTo(X(leg.xs[i]), Y(leg.ys[i]));
    if (t < leg.t1) ctx.lineTo(sx, sy);
    ctx.strokeStyle = LINE;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  const moonX = X(CIS.rx(st.moonPos)), moonY = Y(CIS.ry(st.moonPos));
  for (const day of CIS.days) {
    const flown = t >= day.t;
    ring(ctx, X(day.x), Y(day.y), 2.5, line(flown ? 0.95 : 0.45));
    // no hour label where the Moon and its name are just passing
    if (Math.hypot(X(day.x) - moonX, Y(day.y) - moonY) < 34) continue;
    text(ctx, day.label, X(day.x) + (day.outbound ? 9 : -9), Y(day.y) + 1, day.outbound ? 'left' : 'right', flown ? 0.7 : 0.4);
  }

  if (t < T.LOI1) {
    // Where the Moon will be when the spacecraft gets there.
    ctx.setLineDash([2, 3]);
    ring(ctx, X(CIS.meetX), Y(CIS.meetY), Math.max(3, R_MOON * s) + 4, line(0.4));
    ctx.setLineDash([]);
  }

  const er = Math.max(4, R_EARTH * s);
  disc(ctx, ox, oy, er, OCEAN);
  ring(ctx, ox, oy, er, 'rgba(165,200,232,0.7)');
  ring(ctx, ox, oy, er + 5, line(0.22));
  tagCentred(ctx, W, H, 'Erde', ox, oy + er + 16);

  const mx = moonX, my = moonY;
  const mr = Math.max(3, R_MOON * s);
  disc(ctx, mx, my, mr, MOON_LIGHT);
  ring(ctx, mx, my, mr + 5, line(0.22));
  tagCentred(ctx, W, H, 'Mond', mx, my - mr - 15);

  const atMoon = t >= T.LOI1 && t < T.TEI_OFF;
  disc(ctx, sx, sy, 3, AMBER);
  ring(ctx, sx, sy, 7.5, amber(0.8));
  if (!atMoon) {
    const outbound = t < T.LOI1;
    tag(ctx, W, H, outbound ? 'Apollo 11' : 'Columbia', sx, sy, outbound ? -13 : 13, -1, 0.85, AMBER);
  }

  // Scale bar.
  const bar = 100000 * s, bx = 18, by = H - 18;
  ctx.beginPath();
  ctx.moveTo(bx, by - 4); ctx.lineTo(bx, by); ctx.lineTo(bx + bar, by); ctx.lineTo(bx + bar, by - 4);
  ctx.strokeStyle = line(0.7);
  ctx.lineWidth = 1;
  ctx.stroke();
  text(ctx, '100 000 km', bx, by - 13, 'left', 0.6);
}

// ---------------------------------------------------------------- 4 · lunar orbit

const SITE_ANGLE = (() => {
  const site = landingSiteAt(T.TOUCHDOWN), moon = moonAt(T.TOUCHDOWN);
  return Math.atan2(site.y - moon.y, site.x - moon.x);
})();
// The Sun stood 10.8° above the eastern horizon at Tranquility Base when Eagle landed.
const MOON_SUN_ANGLE = SITE_ANGLE + (90 - 10.8) * RAD;

const MOON_MARKS = (() => {
  const r = rng(7201969);
  const spot = (minR, maxR, reach) => {
    const d = Math.sqrt(r()) * reach, a = r() * TAU;
    return { x: d * Math.cos(a), y: d * Math.sin(a), r: lerp(minR, maxR, r() ** 2) };
  };
  const maria = [], craters = [];
  for (let i = 0; i < 7; i++) maria.push({ ...spot(0.12, 0.3, 0.62), squash: 0.6 + 0.4 * r(), turn: r() * Math.PI });
  for (let i = 0; i < 22; i++) craters.push(spot(0.018, 0.085, 0.93));
  return { maria, craters };
})();

function drawMoonDisc(ctx, cx, cy, r) {
  disc(ctx, cx, cy, r, MOON_LIGHT);
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.clip();
  ctx.fillStyle = 'rgba(106,106,102,0.55)';
  for (const m of MOON_MARKS.maria) {
    ctx.beginPath();
    ctx.ellipse(cx + m.x * r, cy + m.y * r, m.r * r, m.r * m.squash * r, m.turn, 0, TAU);
    ctx.fill();
  }
  const sx = Math.cos(MOON_SUN_ANGLE), sy = -Math.sin(MOON_SUN_ANGLE);
  for (const c of MOON_MARKS.craters) {
    const x = cx + c.x * r, y = cy + c.y * r, cr = Math.max(1.2, c.r * r);
    disc(ctx, x, y, cr, MOON_MID);
    // the wall that faces the Sun catches the light
    ctx.beginPath();
    ctx.arc(x, y, cr, Math.atan2(-sy, -sx) - 1.2, Math.atan2(-sy, -sx) + 1.2);
    ctx.strokeStyle = 'rgba(214,214,206,0.7)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, cr, Math.atan2(sy, sx) - 1.2, Math.atan2(sy, sx) + 1.2);
    ctx.strokeStyle = MOON_DARK;
    ctx.stroke();
  }
  const night = ctx.createLinearGradient(cx - sx * r * 0.07, cy - sy * r * 0.07, cx + sx * r * 0.07, cy + sy * r * 0.07);
  night.addColorStop(0, 'rgba(9,10,11,0.8)');
  night.addColorStop(1, 'rgba(9,10,11,0)');
  ctx.fillStyle = night;
  ctx.fillRect(cx - r, cy - r, 2 * r, 2 * r);
  ctx.restore();
  ring(ctx, cx, cy, r, line(0.3));
}

function drawLunarOrbit(ctx, W, H, view) {
  const st = view.state, t = view.t;
  halo = true;
  stars(ctx, W, H, 1);
  const cx = W / 2, cy = H / 2;
  const r = Math.min(0.275 * H, 0.3 * W);
  const mx = st.moonPos.x, my = st.moonPos.y;
  const radiusFor = (altKm) => r * (1 + 3 * clamp(altKm, 0, 20 * R_MOON) / R_MOON);   // altitudes drawn threefold
  const farSide = Math.atan2(my, mx);                                                 // away from the Earth

  drawMoonDisc(ctx, cx, cy, r);

  // Columbia's orbit; behind the Moon there is no line of sight to Earth.
  const orbit = radiusFor(111);
  ctx.beginPath();
  ctx.arc(cx, cy, orbit, -farSide + Math.PI / 2, -farSide + 1.5 * Math.PI);
  ctx.strokeStyle = line(0.36);
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, orbit, -farSide - Math.PI / 2, -farSide + Math.PI / 2);
  ctx.setLineDash([2, 5]);
  ctx.strokeStyle = line(0.3);
  ctx.stroke();
  ctx.setLineDash([]);
  for (const side of [-1, 1]) {
    const a = farSide + (side * Math.PI) / 2, ux = Math.cos(a), uy = -Math.sin(a);
    ctx.beginPath();
    ctx.moveTo(cx + ux * (orbit - 5), cy + uy * (orbit - 5));
    ctx.lineTo(cx + ux * (orbit + 5), cy + uy * (orbit + 5));
    ctx.strokeStyle = line(0.45);
    ctx.stroke();
  }
  const place = (p, moon, out) => {
    const dx = p.x - moon.x, dy = p.y - moon.y, d = Math.hypot(dx, dy) || 1;
    const rr = radiusFor(d - R_MOON);
    out.ux = dx / d; out.uy = -dy / d;
    out.x = cx + out.ux * rr; out.y = cy + out.uy * rr;
    out.alt = d - R_MOON;
    out.angle = Math.atan2(dy, dx);
  };
  const col = PLACE_A, lm = PLACE_B, site = PLACE_C;
  place(st.pos, st.moonPos, col);
  place(st.lmPos, st.moonPos, lm);
  place(landingSiteAt(t), st.moonPos, site);
  const apart = Math.hypot(st.pos.x - st.lmPos.x, st.pos.y - st.lmPos.y) > 1;
  const landed = t >= T.TOUCHDOWN && t < T.LM_LIFTOFF;

  // The label goes where it fits and where no spacecraft is passing.
  const turnBetween = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  const shadowLabel = 'Funkschatten', shadowWidth = ctx.measureText(shadowLabel).width;
  const offsets = [0.4, -0.4, 0.85, -0.85, 1.2, -1.2, 0];
  for (let i = 0; i < offsets.length; i++) {
    const a = farSide + offsets[i], ux = Math.cos(a), uy = -Math.sin(a);
    const lx = cx + ux * (orbit + 14), ly = cy + uy * (orbit + 14);
    const fits = (ux >= 0 ? lx + shadowWidth < W - 6 : lx - shadowWidth > 6) && ly > 10 && ly < H - 10;
    const clear = turnBetween(a, col.angle) > 0.3 && turnBetween(a, lm.angle) > 0.3;
    if ((fits && clear) || i === offsets.length - 1) {
      text(ctx, shadowLabel, lx, ly, ux >= 0 ? 'left' : 'right', 0.5);
      break;
    }
  }
  // The way home; it steps aside while a spacecraft and its label pass.
  const earthClear = Math.min(turnBetween(farSide + Math.PI, col.angle), turnBetween(farSide + Math.PI, lm.angle));
  const earthAlpha = smooth(0.22, 0.45, earthClear);
  if (earthAlpha > 0.02) {
    const ux = -Math.cos(farSide), uy = Math.sin(farSide);
    const ax = cx + ux * (orbit + 30), ay = cy + uy * (orbit + 30);
    const bx = ax + ux * 16, by = ay + uy * 16;
    ctx.beginPath();
    ctx.moveTo(ax, ay); ctx.lineTo(bx, by);
    ctx.moveTo(bx - ux * 5 - uy * 3.5, by - uy * 5 + ux * 3.5); ctx.lineTo(bx, by); ctx.lineTo(bx - ux * 5 + uy * 3.5, by - uy * 5 - ux * 3.5);
    ctx.strokeStyle = line(0.6 * earthAlpha);
    ctx.lineWidth = 1;
    ctx.stroke();
    tagCentred(ctx, W, H, 'zur Erde', (ax + bx) / 2, by + (uy < -0.5 ? -12 : 14), 0.55 * earthAlpha);
  }

  // Landing site on the limb.
  ctx.beginPath();
  ctx.moveTo(site.x + site.ux * 2, site.y + site.uy * 2);
  ctx.lineTo(site.x + site.ux * 9 - site.uy * 3.5, site.y + site.uy * 9 + site.ux * 3.5);
  ctx.lineTo(site.x + site.ux * 9 + site.uy * 3.5, site.y + site.uy * 9 - site.ux * 3.5);
  ctx.closePath();
  if (!landed) {
    ctx.fillStyle = AMBER;
    ctx.fill();
    // No name while Eagle is right over the place: its own label says enough.
    if (!apart || Math.hypot(lm.x - site.x, lm.y - site.y) > 46) {
      tag(ctx, W, H, t < T.TOUCHDOWN ? 'Landeplatz' : 'Tranquility Base', site.x + site.ux * 14, site.y + site.uy * 14, site.ux >= 0 ? 3 : -3, 0, 0.75, AMBER);
    }
  }

  // Trails: Columbia along its circle, Eagle along the last ten minutes of its own path.
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    ctx.arc(cx, cy, radiusFor(col.alt), -col.angle - (0.7 * (i + 1)) / 4, -col.angle - (0.7 * i) / 4);
    ctx.strokeStyle = line(0.9 * (1 - i / 4));
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  if (apart && !landed && t >= T.DOI) {
    ctx.beginPath();
    for (let i = 10; i >= 1; i--) {
      const past = stateAt(Math.max(T.UNDOCK, t - i * 70));
      place(past.lmPos, past.moonPos, PLACE_D);
      if (i === 10) ctx.moveTo(PLACE_D.x, PLACE_D.y);
      else ctx.lineTo(PLACE_D.x, PLACE_D.y);
    }
    ctx.lineTo(lm.x, lm.y);
    ctx.strokeStyle = 'rgba(201,162,75,0.75)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  if (st.burning) {
    const eagleBurns = apart && st.phase && st.phase.craft === 'LM';
    const who = eagleBurns ? lm : col;
    // Both craft fly clockwise here. Braking burns point the engine ahead.
    const ahead = Math.atan2(Math.cos(who.angle), Math.sin(who.angle));
    const braking = eagleBurns ? t < T.LM_LIFTOFF : t < T.TEI;
    plume(ctx, who.x, who.y, braking ? ahead : ahead + Math.PI, 20 * flicker(view), 6, 0.9);
  }

  const marker = (p, gold) => {
    if (gold) {
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - 5); ctx.lineTo(p.x + 5, p.y); ctx.lineTo(p.x, p.y + 5); ctx.lineTo(p.x - 5, p.y);
      ctx.closePath();
      ctx.fillStyle = GOLD;
      ctx.fill();
      ctx.strokeStyle = BG;
      ctx.lineWidth = 1;
      ctx.stroke();
    } else {
      disc(ctx, p.x, p.y, 3.5, LINE);
      ring(ctx, p.x, p.y, 7.5, line(0.6));
    }
  };
  // The full name where there is room beside the marker, else the short one.
  const labelAt = (p, full, short, colour) => {
    const x = p.x + p.ux * 13, room = p.ux >= 0 ? W - 9 - x : x - 9;
    const str = ctx.measureText(full).width <= room ? full : short;
    if (ctx.measureText(str).width <= room) text(ctx, str, x + (p.ux >= 0 ? 3 : -3), p.y + p.uy * 13, p.ux >= 0 ? 'left' : 'right', 0.85, colour);
    else tagCentred(ctx, W, H, str, p.x, p.y + (p.uy >= 0 ? 18 : -18), 0.85, colour);
  };
  if (!apart) {
    marker(col, false);
    labelAt(col, t < T.LM_JETTISON ? 'Columbia + Eagle' : 'Columbia', 'Columbia', LINE);
  } else {
    marker(col, false);
    marker(lm, true);
    if (Math.hypot(col.x - lm.x, col.y - lm.y) < 34) labelAt(col, 'Columbia · Eagle', 'Columbia', LINE);
    else {
      labelAt(col, 'Columbia', 'Columbia', LINE);
      labelAt(lm, landed ? 'Eagle · Tranquility Base' : 'Eagle', 'Eagle', GOLD);
    }
  }
}
const PLACE_A = {}, PLACE_B = {}, PLACE_C = {}, PLACE_D = {};

// ---------------------------------------------------------------- the lunar module

/**
 * Eagle from the side in metres, y up, origin on the ground between the footpads.
 * The hatch, ladder and windows face +x.
 */
function drawEagle(ctx, px) {
  const hair = px;                       // one screen pixel in metres
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // engine bell
  ctx.fillStyle = '#3b3b39';
  ctx.beginPath();
  ctx.moveTo(-0.45, 1.6); ctx.lineTo(0.45, 1.6); ctx.lineTo(0.8, 0.55); ctx.lineTo(-0.8, 0.55);
  ctx.closePath();
  ctx.fill();

  // legs on the far and near side, seen end-on
  ctx.strokeStyle = GOLD_DARK;
  ctx.lineWidth = Math.max(0.1, hair);
  ctx.beginPath();
  ctx.moveTo(-0.55, 1.9); ctx.lineTo(0, 0.2); ctx.lineTo(0.55, 1.9);
  ctx.stroke();

  // fore and aft legs
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = Math.max(0.13, hair);
  ctx.beginPath();
  for (const side of [-1, 1]) {
    ctx.moveTo(side * 2.05, 3.15); ctx.lineTo(side * 2.95, 3.0); ctx.lineTo(side * 4.3, 0.2);
    ctx.moveTo(side * 2.05, 1.65); ctx.lineTo(side * 3.72, 1.4);
    ctx.moveTo(side * 2.05, 3.0); ctx.lineTo(side * 3.72, 1.4);
  }
  ctx.stroke();
  ctx.fillStyle = GOLD;
  for (const x of [-4.3, 0, 4.3]) {
    ctx.beginPath();
    ctx.ellipse(x, 0.13, 0.48, 0.13, 0, 0, TAU);
    ctx.fill();
  }
  // ladder on the forward leg, and the porch
  ctx.strokeStyle = line(0.8);
  ctx.lineWidth = Math.max(0.05, hair * 0.8);
  ctx.beginPath();
  for (let i = 1; i <= 8; i++) {
    const f = i / 9.5, x = lerp(2.95, 4.3, f), y = lerp(3.0, 0.2, f);
    ctx.moveTo(x - 0.17, y - 0.08); ctx.lineTo(x + 0.17, y + 0.08);
  }
  ctx.moveTo(2.1, 3.42); ctx.lineTo(3.05, 3.42);
  ctx.stroke();

  // descent stage in gold foil
  ctx.fillStyle = GOLD;
  ctx.fillRect(-2.1, 1.6, 4.2, 1.62);
  ctx.fillStyle = GOLD_DARK;
  ctx.fillRect(-2.1, 1.6, 0.62, 1.62);
  ctx.fillRect(1.48, 1.6, 0.62, 1.62);
  ctx.fillStyle = SOOT;
  ctx.fillRect(-0.62, 1.9, 1.24, 1.0);

  // ascent stage
  ctx.fillStyle = HULL;
  ctx.beginPath();
  ctx.moveTo(-1.4, 3.22); ctx.lineTo(1.0, 3.22); ctx.lineTo(1.8, 3.45); ctx.lineTo(2.18, 4.1); ctx.lineTo(2.05, 4.65);
  ctx.lineTo(1.5, 5.5); ctx.lineTo(0.9, 5.8); ctx.lineTo(-0.9, 5.8); ctx.lineTo(-1.4, 5.45); ctx.lineTo(-2.35, 5.4);
  ctx.lineTo(-2.35, 3.7); ctx.lineTo(-1.4, 3.7);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#8f8f89';                                   // aft equipment bay
  ctx.fillRect(-2.35, 3.7, 0.95, 1.7);
  ctx.fillStyle = SOOT;                                        // dark thermal panels under the cabin
  ctx.beginPath();
  ctx.moveTo(1.0, 3.22); ctx.lineTo(1.8, 3.45); ctx.lineTo(2.18, 4.1); ctx.lineTo(1.0, 4.1);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();                                             // window
  ctx.moveTo(1.3, 4.72); ctx.lineTo(1.95, 4.68); ctx.lineTo(1.5, 5.32);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#77776f';                                 // propellant tank bulge
  ctx.lineWidth = Math.max(0.05, hair * 0.8);
  ctx.beginPath();
  ctx.arc(-0.3, 4.3, 0.92, 0, TAU);
  ctx.stroke();

  // docking tunnel, radar, antennas, thruster clusters
  ctx.fillStyle = HULL;
  ctx.fillRect(-0.4, 5.8, 0.8, 0.36);
  ctx.strokeStyle = line(0.85);
  ctx.lineWidth = Math.max(0.06, hair * 0.8);
  ctx.beginPath();
  ctx.moveTo(1.15, 5.68); ctx.lineTo(1.3, 6.12);
  ctx.moveTo(-0.95, 5.8); ctx.lineTo(-1.05, 6.4);
  ctx.moveTo(0.55, 5.8); ctx.lineTo(0.62, 6.75);
  ctx.moveTo(2.05, 5.0); ctx.lineTo(2.55, 5.12);
  ctx.moveTo(-2.35, 5.0); ctx.lineTo(-2.75, 5.12);
  ctx.stroke();
  ctx.fillStyle = line(0.9);
  ctx.beginPath();
  ctx.ellipse(1.38, 6.28, 0.34, 0.2, -0.5, 0, TAU);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(-1.08, 6.6, 0.36, 0.2, 0.3, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#3b3b39';
  ctx.fillRect(2.45, 4.92, 0.36, 0.4);
  ctx.fillRect(-3.0, 4.92, 0.36, 0.4);
}

// ---------------------------------------------------------------- 5 · powered descent

const MOON_R_M = R_MOON * 1000;
const CRATER_X = 10, CRATER_R = 90, CRATER_DEPTH = 10;
const BOULDERS_FROM = -150, BOULDERS_TO = 170;
const FREE_FROM = 200, TOUCHDOWN_X = 350;
const SUN_SLOPE = Math.tan(10.8 * RAD);

/** Height of the ground around the aim point, metres. */
function terrain(x) {
  const d = Math.abs(x - CRATER_X);
  if (d > 220) return 0;
  const rim = 2.4 * Math.exp(-(((d - CRATER_R - 2) / 15) ** 2));
  return d < CRATER_R ? rim - CRATER_DEPTH * (1 - (d / CRATER_R) ** 2) : rim;
}

const BOULDERS = (() => {
  const r = rng(1202);
  const list = [];
  let x = BOULDERS_FROM + 3;
  while (x < BOULDERS_TO - 3) {
    const size = 0.9 + 3.9 * r() ** 2.2;
    list.push({ x, w: size * (1.1 + 0.6 * r()), h: size * (0.6 + 0.35 * r()), skew: r() - 0.5, cut: 0.25 + 0.3 * r() });
    x += size * 1.2 + 1.5 + 9 * r();
  }
  return list;
})();

/** Stand-in when the descent simulation is not supplying its state: the recorded profile. */
function replayDescent(view) {
  const st = view.state;
  const f = clamp((view.t - T.PDI) / (T.TOUCHDOWN - T.PDI), 0, 1);
  const h = f >= 1 ? 0 : clamp(st.lmAltitudeKm * 1000, 0, 16000);
  REPLAY.t = view.t - T.PDI;
  REPLAY.prog = f < 0.68 ? '63' : f < 0.82 ? '64' : f < 1 ? '66' : '68';
  REPLAY.x = lerp(-480000, TOUCHDOWN_X, 1 - (1 - f) ** 2.4);
  REPLAY.h = h;
  REPLAY.vx = 1690 * (1 - f) ** 1.4;
  REPLAY.vz = -h / 60;
  REPLAY.pitchDeg = lerp(82, 6, f ** 1.6) * (f >= 1 ? 0 : 1);
  REPLAY.throttle = f >= 1 ? 0 : f < 0.5 ? 0.94 : 0.55;
  REPLAY.fuelPct = lerp(100, 5, f);
  REPLAY.manual = f >= 0.82;
  REPLAY.outcome = f >= 1 ? 'landed' : null;
  REPLAY.dust = h > 0 && h < 30;
  return REPLAY;
}
const REPLAY = {};

function drawDebris(ctx, px) {
  // Metres, y up, origin at the point of impact.
  const r = rng(505);
  ctx.fillStyle = 'rgba(0,0,0,0.5)';
  ctx.beginPath();
  ctx.ellipse(0, 0.1, 9, 0.45, 0, 0, TAU);
  ctx.fill();
  const shard = (x, y, w, h, turn, colour) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(turn);
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.moveTo(-w / 2, -h / 2); ctx.lineTo(w / 2, -h * 0.3); ctx.lineTo(w * 0.35, h / 2); ctx.lineTo(-w * 0.4, h * 0.35);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };
  // what is left of the two stages, then the scatter
  shard(-1.2, 0.8, 3.8, 1.5, 0.25, GOLD);
  shard(-1.9, 0.9, 0.9, 1.5, 0.25, GOLD_DARK);
  shard(2.3, 0.95, 2.6, 1.9, -0.5, HULL);
  shard(2.7, 1.1, 0.8, 0.7, -0.5, SOOT);
  for (let i = 0; i < 14; i++) {
    const x = (r() - 0.5) * (i < 8 ? 12 : 30), w = 0.4 + 1.3 * r(), h = 0.25 + 0.7 * r();
    shard(x, h * 0.45, w, h, (r() - 0.5) * 1.6, i % 3 === 0 ? HULL : i % 3 === 1 ? GOLD : GOLD_DARK);
  }
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = Math.max(0.13, px);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-2.6, 0.5); ctx.lineTo(-4.6, 3.1); ctx.lineTo(-5.4, 2.9);
  ctx.moveTo(0.6, 0.6); ctx.lineTo(1.2, 2.9);
  ctx.moveTo(3.4, 0.4); ctx.lineTo(5.9, 1.3);
  ctx.stroke();
}

function drawDescent(ctx, W, H, view) {
  const d = view.descent || replayDescent(view);
  const h = clamp(Number(d.h) || 0, 0, 60000);
  const x = clamp(Number(d.x) || 0, -900000, 100000);
  const pitch = clamp(Number(d.pitchDeg) || 0, -120, 120) * RAD;
  const throttle = clamp(Number(d.throttle) || 0, 0, 1);
  halo = true;
  stars(ctx, W, H, 1);

  // One camera for the whole approach: far out it shows the curve of the Moon,
  // close in the ground around the aim point.
  const wide = smooth(2000, 4500, h);
  const logStep = (a, b, v) => smooth(Math.log(a), Math.log(b), Math.log(Math.max(v, 1)));
  // Eagle is drawn larger than the ground around it, most of all near the surface,
  // where it has to be flown by hand while 130 m of terrain ahead stay in view.
  const eagleHeight = Math.max(18, H * lerp(lerp(0.16, 0.08, logStep(150, 600, h)), 0.06, logStep(600, 3000, h)));
  cam.R = MOON_R_M;
  cam.ex = W * lerp(0.32, 0.4, logStep(150, 1500, h));
  cam.gy = H * lerp(0.82, 0.64, wide);
  const fitHeight = (cam.gy - 0.05 * H - eagleHeight) / (h + 20);
  const fitAhead = (W - cam.ex) / (130 + 1.15 * Math.max(0, -x - 60));
  cam.s = Math.min(fitHeight, fitAhead);
  const s = cam.s;
  const close = smooth(0.05, 0.25, s);          // ground detail fades in with the scale
  const sit = close * (1 - smooth(0, 40, h));   // on the ground Eagle rests on the local surface
  const ground = terrain(x) * sit;
  const ex = cam.ex, ey = camY(0, h + ground);

  // --- ground
  const fill = ctx.createLinearGradient(0, cam.gy - 20, 0, H);
  fill.addColorStop(0, '#85857e');
  fill.addColorStop(1, MOON_DARK);
  const cols = close > 0 ? Math.ceil(W / 3) : 48;
  const surfaceY = (sx) => {
    if (close <= 0) return limbY(sx, 0);
    const wx = x + (sx - ex) / s;
    return limbY(sx, terrain(wx) * close);
  };
  if (close > 0) {
    // The far wall of the crater, seen over the near rim; its sunward half lies in shadow.
    const x0 = CRATER_X - CRATER_R - 6, x1 = CRATER_X + CRATER_R + 6;
    const rimY = camY(x0 - x, 2.2 * close);
    ctx.beginPath();
    ctx.moveTo(camX(x0 - x, 2.2 * close), rimY);
    ctx.lineTo(camX(x1 - x, 2.2 * close), camY(x1 - x, 2.2 * close));
    for (let i = 24; i >= 0; i--) {
      const wx = lerp(x0, x1, i / 24);
      ctx.lineTo(camX(wx - x, terrain(wx) * close - 0.3), camY(wx - x, terrain(wx) * close - 0.3));
    }
    ctx.closePath();
    ctx.fillStyle = '#4b4b48';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(camX(x0 - x, 2.2 * close), rimY);
    for (let i = 0; i <= 24; i++) {
      const wx = lerp(x0, x1, i / 24);
      const shade = 2.2 - (wx - x0) * SUN_SLOPE;
      if (shade < terrain(wx)) break;
      ctx.lineTo(camX(wx - x, shade * close), camY(wx - x, shade * close));
    }
    for (let i = 24; i >= 0; i--) {
      const wx = lerp(x0, x1, i / 24);
      if (2.2 - (wx - x0) * SUN_SLOPE < terrain(wx)) continue;
      ctx.lineTo(camX(wx - x, terrain(wx) * close - 0.3), camY(wx - x, terrain(wx) * close - 0.3));
    }
    ctx.closePath();
    ctx.fillStyle = '#1b1c1c';
    ctx.fill();
  }
  ctx.beginPath();
  for (let i = 0; i <= cols; i++) {
    const sx = -2 + ((W + 4) * i) / cols;
    if (i === 0) ctx.moveTo(sx, surfaceY(sx));
    else ctx.lineTo(sx, surfaceY(sx));
  }
  ctx.lineTo(W + 2, H + 2);
  ctx.lineTo(-2, H + 2);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.beginPath();
  for (let i = 0; i <= cols; i++) {
    const sx = -2 + ((W + 4) * i) / cols;
    if (i === 0) ctx.moveTo(sx, surfaceY(sx));
    else ctx.lineTo(sx, surfaceY(sx));
  }
  ctx.strokeStyle = '#b9b9b1';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Craters sliding by underneath, at three sizes so that there is always something to see.
  for (const [cell, size, lo, hi] of [[26000, 5200, 0.0004, 0.02], [1500, 260, 0.008, 0.3], [70, 9, 0.2, 9]]) {
    const show = smooth(lo, lo * 2.2, s) * (1 - smooth(hi * 0.5, hi, s));
    if (show <= 0.02) continue;
    const first = Math.floor((x - ex / s) / cell) - 1, last = Math.floor((x + (W - ex) / s) / cell) + 1;
    ctx.fillStyle = `rgba(52,52,50,${0.75 * show})`;
    for (let c = first; c <= last && c - first < 90; c++) {
      const wx = (c + 0.2 + 0.6 * hash(c * 3 + cell)) * cell;
      if (cell === 70 && wx > BOULDERS_FROM - 40) continue;       // the mapped ground near the aim point is drawn for real
      const rad = size * (0.35 + 0.65 * hash(c * 7 + cell + 1));
      const dAlong = wx - x;
      if (Math.abs(dAlong) > MOON_R_M * 1.2) continue;
      const cxp = camX(dAlong, 0), cyp = camY(dAlong, 0), rx = rad * s;
      const slope = Math.sin(dAlong / MOON_R_M);
      ctx.beginPath();
      ctx.ellipse(cxp, cyp + Math.max(1.5, rx * 0.2), rx, Math.max(1, rx * 0.16), slope, 0, TAU);
      ctx.fill();
    }
  }

  if (close > 0) {
    // Boulder field around West crater.
    const lit = '#b3b3ab';
    for (const b of BOULDERS) {
      const bx = camX(b.x - x, 0);
      if (bx < -60 || bx > W + 60) continue;
      const by = camY(b.x - x, terrain(b.x) * close - 0.15);
      const w = b.w * s, bh = b.h * s * close;
      if (w < 0.8) continue;
      ctx.fillStyle = 'rgba(18,18,18,0.6)';                     // long shadow down-Sun
      ctx.fillRect(bx, by - 1, Math.min(b.h / SUN_SLOPE, 40) * s * 0.55, 2);
      ctx.beginPath();
      ctx.moveTo(bx - w / 2, by);
      ctx.lineTo(bx - w * 0.42 + b.skew * w * 0.2, by - bh * 0.8);
      ctx.lineTo(bx - w * 0.05 + b.skew * w * 0.3, by - bh);
      ctx.lineTo(bx + w * 0.38, by - bh * 0.7);
      ctx.lineTo(bx + w / 2, by);
      ctx.closePath();
      ctx.fillStyle = '#3d3d3b';
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(bx - w / 2, by);
      ctx.lineTo(bx - w * 0.42 + b.skew * w * 0.2, by - bh * 0.8);
      ctx.lineTo(bx - w * 0.05 + b.skew * w * 0.3, by - bh);
      ctx.lineTo(bx - w * (0.5 - b.cut), by);
      ctx.closePath();
      ctx.fillStyle = lit;
      ctx.fill();
    }
    if (s > 0.35) {
      // Names go in the ground band, clear of the surface line.
      const floorY = camY(CRATER_X - x, -CRATER_DEPTH * close);
      const below = floorY + 15 <= H - 9;
      const lx = camX(CRATER_X + (below ? 0 : 42) - x, 0);
      if (lx > -80 && lx < W + 80) tagCentred(ctx, W, H, 'Westkrater', lx, below ? floorY + 15 : floorY - 15, 0.6 * close);

      // Where the boulders end, and the open ground beyond.
      const edgeX = camX(BOULDERS_TO - x, 0), edgeY = camY(BOULDERS_TO - x, terrain(BOULDERS_TO) * close);
      if (edgeX > -10 && edgeX < W + 10) {
        ctx.beginPath();
        ctx.moveTo(edgeX, edgeY - 9); ctx.lineTo(edgeX, edgeY + 9);
        ctx.strokeStyle = line(0.8 * close);
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      const freeX = camX(FREE_FROM - x, 0), freeY = camY(FREE_FROM - x, 0);
      if (freeX < W - 20) {
        const fromX = Math.max(freeX, 10);
        ctx.beginPath();
        if (freeX > 0) { ctx.moveTo(fromX, freeY + 4); ctx.lineTo(fromX, freeY + 10); }
        ctx.moveTo(fromX, freeY + 10); ctx.lineTo(W + 2, freeY + 10);
        ctx.strokeStyle = line(0.45 * close);
        ctx.lineWidth = 1;
        ctx.stroke();
        const fits = fromX + 6 + ctx.measureText('freies Gelände').width < W - 6;
        text(ctx, 'freies Gelände', fits ? fromX + 6 : W - 8, freeY + 23, fits ? 'left' : 'right', 0.7 * close);
      }
    }
  }

  // The point the autopilot steers for.
  if (!d.outcome) {
    const ax = camX(-x, 0), ay = camY(-x, terrain(0) * close);
    if (ax > -20 && ax < W + 20 && Math.abs(x) < MOON_R_M) {
      ctx.beginPath();
      ctx.moveTo(ax, ay - 3); ctx.lineTo(ax, ay - 20);
      ctx.strokeStyle = AMBER;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(ax, ay - 2); ctx.lineTo(ax - 4, ay - 9); ctx.lineTo(ax + 4, ay - 9);
      ctx.closePath();
      ctx.fillStyle = AMBER;
      ctx.fill();
      // The name steps aside when Eagle itself is standing over the mark.
      const crowded = Math.abs(ax - ex) < 0.11 * W && h * s < 0.3 * H;
      if (!crowded) tag(ctx, W, H, 'Autopilot-Ziel', ax, ay - 28, -ctx.measureText('Autopilot-Ziel').width / 2, 0, 0.8, AMBER);
    }
  }

  // --- altitude tape for the high part of the approach
  if (wide > 0.02) {
    const tx = Math.max(16, 0.035 * W), y0 = cam.gy, y1 = 0.14 * H;
    const yOf = (km) => lerp(y0, y1, km / 16);
    ctx.globalAlpha = wide;
    ctx.beginPath();
    ctx.moveTo(tx, y0); ctx.lineTo(tx, y1);
    for (let km = 0; km <= 16; km++) {
      ctx.moveTo(tx, yOf(km));
      ctx.lineTo(tx + (km % 5 === 0 ? 8 : 4), yOf(km));
    }
    ctx.strokeStyle = line(0.6);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.globalAlpha = 1;
    for (const km of [5, 10, 15]) text(ctx, `${km} km`, tx + 12, yOf(km), 'left', 0.55 * wide);
    text(ctx, 'Höhe', tx - 2, y1 - 14, 'left', 0.55 * wide);
    const py = yOf(clamp(h / 1000, 0, 16));
    ctx.globalAlpha = wide;
    ctx.beginPath();
    ctx.moveTo(tx - 1, py); ctx.lineTo(tx - 9, py - 5); ctx.lineTo(tx - 9, py + 5);
    ctx.closePath();
    ctx.fillStyle = AMBER;
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  // --- Eagle
  const u = Math.max(s, eagleHeight / 7);                     // screen pixels per metre of spacecraft
  const landedHere = d.outcome === 'landed';
  if (d.outcome === 'crashed') {
    ctx.save();
    ctx.translate(ex, ey);
    ctx.scale(u, -u);
    drawDebris(ctx, 1 / u);
    ctx.restore();
  } else {
    // Shadow thrown ahead by the low morning Sun, sliding in as Eagle comes down.
    const shadowX = camX((h / SUN_SLOPE), 0);
    if (close > 0.5 && shadowX < W + 30 && h < 400) {
      ctx.fillStyle = 'rgba(8,8,8,0.55)';
      ctx.beginPath();
      ctx.ellipse(shadowX, surfaceY(clamp(shadowX, 0, W)) + 1.5, 4.6 * u, Math.max(1.5, 0.28 * u), 0, 0, TAU);
      ctx.fill();
    }
    if (close > 0.5 && !d.outcome && h < 400 && u > 1.25 * s) {
      // Eagle's true footprint at ground scale: this is where the pads will come down.
      const fy = surfaceY(ex) + 5, half = 4.7 * s;
      ctx.beginPath();
      ctx.moveTo(ex - half, fy - 3); ctx.lineTo(ex - half, fy); ctx.lineTo(ex + half, fy); ctx.lineTo(ex + half, fy - 3);
      ctx.strokeStyle = amber(0.9 * (1 - smooth(250, 400, h)));
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    const tilt = d.outcome === 'damaged' ? 17 * RAD : -pitch;
    if (d.outcome === 'damaged') {
      // One footpad came down on a rock.
      ctx.fillStyle = '#3d3d3b';
      ctx.beginPath();
      ctx.moveTo(ex - 5.6 * u, ey + 0.2 * u); ctx.lineTo(ex - 5.2 * u, ey - 1.9 * u); ctx.lineTo(ex - 3.9 * u, ey - 2.5 * u);
      ctx.lineTo(ex - 2.8 * u, ey - 1.6 * u); ctx.lineTo(ex - 2.6 * u, ey + 0.2 * u);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#b3b3ab';
      ctx.beginPath();
      ctx.moveTo(ex - 5.6 * u, ey + 0.2 * u); ctx.lineTo(ex - 5.2 * u, ey - 1.9 * u); ctx.lineTo(ex - 3.9 * u, ey - 2.5 * u);
      ctx.lineTo(ex - 4.4 * u, ey + 0.2 * u);
      ctx.closePath();
      ctx.fill();
    }
    // A damaged Eagle pivots about its forward footpad; in flight it turns about its middle.
    const pose = () => {
      if (d.outcome === 'damaged') {
        ctx.translate(ex + 4.3 * u, ey);
        ctx.rotate(tilt);
        ctx.translate(-4.3 * u, 0);
      } else {
        const pivot = h > 0.5 ? 3.3 * u : 0;
        ctx.translate(ex, ey - pivot);
        ctx.rotate(tilt);
        ctx.translate(0, pivot);
      }
    };
    if (throttle > 0.01 && !d.outcome) {
      ctx.save();
      if (close > 0) {
        // the flame stops at the ground
        ctx.beginPath();
        ctx.rect(0, 0, W, surfaceY(ex) + 1);
        ctx.clip();
      }
      pose();
      plume(ctx, 0, -0.6 * u, Math.PI / 2, (2.5 + 9 * throttle) * u * flicker(view), 1.5 * u, 0.55 + 0.4 * throttle);
      ctx.restore();
    }
    ctx.save();
    pose();
    ctx.scale(u, -u);
    drawEagle(ctx, 1 / u);
    ctx.restore();

    if (d.dust && !d.outcome && close > 0) {
      const gyHere = surfaceY(ex);
      const shimmer = view.reducedMotion ? 0 : view.t * 9;
      ctx.lineWidth = 1;
      for (let i = 0; i < 26; i++) {
        const side = i % 2 ? 1 : -1;
        const phase = (hash(i * 13 + 5) + shimmer * (0.6 + 0.4 * hash(i))) % 1;
        const from = (1.5 + 15 * phase) * u, len = (2 + 6 * hash(i * 5 + 2)) * u * (0.5 + throttle);
        const up = (0.2 + 1.6 * hash(i * 11 + 3) * phase) * u;
        ctx.beginPath();
        ctx.moveTo(ex + side * from, gyHere - up);
        ctx.lineTo(ex + side * (from + len), gyHere - up * 1.25);
        ctx.strokeStyle = line(0.5 * (1 - phase));
        ctx.stroke();
      }
    }
  }

  if (landedHere && Math.abs(x - TOUCHDOWN_X) <= 75) {
    const top = ey - 7.4 * u;
    ctx.beginPath();
    ctx.moveTo(ex, top - 4); ctx.lineTo(ex, top - 22);
    ctx.strokeStyle = line(0.6);
    ctx.lineWidth = 1;
    ctx.stroke();
    tagCentred(ctx, W, H, 'Tranquility Base', ex, top - 32, 0.85);
  } else if (!d.outcome || d.outcome === 'landed') {
    tag(ctx, W, H, 'Eagle', ex - 5.5 * u, ey - 6.5 * u, -4, 0, 0.75);
  }
}

// ---------------------------------------------------------------- 6 · on the surface

const FLAG_UP = 110 * 3600 + 9 * 60 + 43;
const ALDRIN_OUT = 109 * 3600 + 43 * 60 + 16;
const EVA_END = 111 * 3600 + 39 * 60 + 13;

const SURFACE_MARKS = (() => {
  const r = rng(2017);
  const craters = [], rocks = [];
  for (let i = 0; i < 9; i++) craters.push({ x: r(), depth: r(), size: 0.012 + 0.05 * r() ** 2 });
  for (let i = 0; i < 14; i++) rocks.push({ x: r(), depth: r(), size: 0.004 + 0.012 * r() ** 2, skew: r() - 0.5 });
  return { craters, rocks };
})();

/** An astronaut in metres, y up, origin between the boots, facing -x. */
function drawAstronaut(ctx, px) {
  const SUIT = '#e9e8e0', SEAM = '#8d8d88';
  ctx.fillStyle = '#d2d1c8';
  ctx.fillRect(0.2, 0.92, 0.34, 0.82);                   // life-support backpack
  ctx.fillStyle = SUIT;
  ctx.fillRect(-0.24, 0.06, 0.2, 0.84);
  ctx.fillRect(0.04, 0.06, 0.2, 0.84);
  ctx.fillRect(-0.3, 0, 0.28, 0.12);
  ctx.fillRect(0.02, 0, 0.28, 0.12);
  ctx.fillRect(-0.28, 0.82, 0.56, 0.7);
  ctx.strokeStyle = SUIT;
  ctx.lineCap = 'round';
  ctx.lineWidth = 0.17;
  ctx.beginPath();
  ctx.moveTo(-0.22, 1.38); ctx.lineTo(-0.42, 1.02); ctx.lineTo(-0.5, 0.86);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(-0.02, 1.7, 0.23, 0, TAU);
  ctx.fill();
  ctx.fillStyle = GOLD;
  ctx.beginPath();
  ctx.ellipse(-0.12, 1.7, 0.13, 0.16, 0, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = SEAM;
  ctx.lineWidth = Math.max(0.03, px * 0.7);
  ctx.beginPath();
  ctx.moveTo(-0.28, 0.9); ctx.lineTo(0.28, 0.9);
  ctx.stroke();
}

function drawFlag(ctx, px) {
  ctx.strokeStyle = line(0.9);
  ctx.lineWidth = Math.max(0.04, px);
  ctx.beginPath();
  ctx.moveTo(0, 0); ctx.lineTo(0, 2.25);
  ctx.moveTo(0, 2.22); ctx.lineTo(1.3, 2.22);
  ctx.stroke();
  const stripe = 0.78 / 7;
  for (let i = 0; i < 7; i++) {
    ctx.fillStyle = i % 2 ? LINE : '#b4463c';
    ctx.fillRect(0.02, 1.42 + i * stripe, 1.26, stripe + 0.005);
  }
  ctx.fillStyle = '#2f4a7a';
  ctx.fillRect(0.02, 1.42 + 3 * stripe, 0.52, 4 * stripe);
}

function drawSurface(ctx, W, H, view) {
  const t = view.t;
  halo = true;
  stars(ctx, W, H, 0.6);

  // The Earth, high over Tranquility Base.
  const er = clamp(0.034 * H, 7, 20), ecx = 0.74 * W, ecy = 0.15 * H;
  disc(ctx, ecx, ecy, er, OCEAN);
  ctx.save();
  ctx.beginPath();
  ctx.arc(ecx, ecy, er, 0, TAU);
  ctx.clip();
  ctx.fillStyle = LAND;
  ctx.beginPath();
  ctx.ellipse(ecx - er * 0.25, ecy + er * 0.1, er * 0.38, er * 0.55, 0.5, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = 'rgba(242,241,234,0.75)';
  ctx.lineWidth = Math.max(1, er * 0.14);
  ctx.beginPath();
  ctx.arc(ecx - er * 0.2, ecy - er * 1.1, er * 1.2, 0.9, 2.0);
  ctx.moveTo(ecx - er * 0.9, ecy + er * 0.55);
  ctx.lineTo(ecx + er * 0.3, ecy + er * 0.75);
  ctx.stroke();
  // Sunlight comes from the lower left; seen from the Moon the Earth was a little over half lit.
  ctx.translate(ecx, ecy);
  ctx.rotate(-0.6);
  ctx.fillStyle = 'rgba(8,10,12,0.93)';
  ctx.beginPath();
  ctx.arc(0, 0, er + 1, -Math.PI / 2, Math.PI / 2);
  ctx.ellipse(0, 0, er * 0.3, er + 1, 0, Math.PI / 2, -Math.PI / 2, true);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ring(ctx, ecx, ecy, er, 'rgba(165,200,232,0.35)');
  text(ctx, 'Erde', ecx + er + 9, ecy, 'left', 0.6);

  // Ground: a near, gently curved horizon.
  const horizon = 0.6 * H, bulge = 0.035 * H;
  const g = ctx.createLinearGradient(0, horizon - bulge, 0, H);
  g.addColorStop(0, '#9c9c95');
  g.addColorStop(0.35, MOON_LIGHT);
  g.addColorStop(1, MOON_MID);
  ctx.beginPath();
  ctx.moveTo(-2, horizon);
  ctx.quadraticCurveTo(W / 2, horizon - 2 * bulge, W + 2, horizon);
  ctx.lineTo(W + 2, H + 2);
  ctx.lineTo(-2, H + 2);
  ctx.closePath();
  ctx.fillStyle = g;
  ctx.fill();
  const groundTop = (x) => horizon - 2 * bulge * 2 * (x / W) * (1 - x / W);

  const depthY = (x, depth) => lerp(groundTop(x) + 0.03 * H, H * 0.97, depth);
  for (const c of SURFACE_MARKS.craters) {
    const x = c.x * W, y = depthY(x, c.depth), near = 0.35 + 0.65 * c.depth;
    const rx = c.size * W * near, ry = Math.max(1, rx * 0.2);
    ctx.fillStyle = '#7b7b76';
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = 'rgba(40,40,38,0.75)';                // the sunward wall is in shadow
    ctx.beginPath();
    ctx.ellipse(x - rx * 0.22, y, rx * 0.75, ry * 0.8, 0, 0, TAU);
    ctx.fill();
  }
  const shadow = '#2f2f2d';
  for (const k of SURFACE_MARKS.rocks) {
    const x = k.x * W, y = depthY(x, k.depth), near = 0.35 + 0.65 * k.depth, w = k.size * W * near;
    ctx.fillStyle = shadow;
    ctx.fillRect(x, y - Math.max(1, w * 0.12), w * 5, Math.max(1.5, w * 0.2));
    ctx.beginPath();
    ctx.moveTo(x - w / 2, y); ctx.lineTo(x - w * 0.3 + k.skew * w * 0.3, y - w * 0.55); ctx.lineTo(x + w * 0.3, y - w * 0.4); ctx.lineTo(x + w / 2, y);
    ctx.closePath();
    ctx.fillStyle = '#b9b9b1';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x + w * 0.05, y); ctx.lineTo(x + w * 0.1 + k.skew * w * 0.3, y - w * 0.5); ctx.lineTo(x + w * 0.3, y - w * 0.4); ctx.lineTo(x + w / 2, y);
    ctx.closePath();
    ctx.fillStyle = '#4a4a47';
    ctx.fill();
  }

  // Eagle and what the crew set up, to one scale.
  const u = Math.min((0.37 * H) / 7.1, (0.9 * W) / 26);        // pixels per metre
  const lx = clamp(0.34 * W, 6 * u, W), ly = 0.81 * H;
  const flagX = lx + 9.6 * u, flagY = ly + 0.035 * H;
  const outside = t >= T.FIRST_STEP && t < EVA_END;
  const flagUp = t >= FLAG_UP;

  // Long shadows of a Sun 11° to 14° up, running away to the right.
  const band = (x0, x1, y, thick) => {
    ctx.beginPath();
    ctx.moveTo(x0, y - thick / 2);
    ctx.lineTo(x1, y - thick * 0.42);
    ctx.lineTo(x1, y + thick * 0.42);
    ctx.lineTo(x0, y + thick / 2);
    ctx.closePath();
    ctx.fill();
  };
  ctx.fillStyle = shadow;
  {
    // Eagle's shadow in one piece: legs and descent stage, then the narrower ascent stage, then the antennas.
    const k = 4.4 * u, x0 = lx - 4.6 * u;
    ctx.beginPath();
    ctx.moveTo(x0, ly - 0.5 * u);
    ctx.lineTo(lx + 4.6 * u, ly - 0.62 * u);
    ctx.lineTo(lx + 3.0 * k, ly - 0.6 * u);
    ctx.lineTo(lx + 3.4 * k, ly - 0.42 * u);
    ctx.lineTo(lx + 5.9 * k, ly - 0.4 * u);
    ctx.lineTo(lx + 6.2 * k, ly - 0.08 * u);
    ctx.lineTo(lx + 6.9 * k, ly - 0.06 * u);
    ctx.lineTo(lx + 6.9 * k, ly + 0.06 * u);
    ctx.lineTo(lx + 6.2 * k, ly + 0.1 * u);
    ctx.lineTo(lx + 5.9 * k, ly + 0.42 * u);
    ctx.lineTo(lx + 3.4 * k, ly + 0.46 * u);
    ctx.lineTo(lx + 3.0 * k, ly + 0.64 * u);
    ctx.lineTo(lx + 4.6 * u, ly + 0.66 * u);
    ctx.lineTo(x0, ly + 0.5 * u);
    ctx.closePath();
    ctx.fill();
  }

  ctx.save();
  ctx.translate(lx, ly);
  ctx.scale(u, -u);
  drawEagle(ctx, 1 / u);
  ctx.restore();
  tag(ctx, W, H, 'Eagle', lx - 2.6 * u, ly - 6.6 * u, -6, 0, 0.75);

  if (t >= T.FIRST_STEP) {
    // bootprints from the ladder to the flag
    ctx.fillStyle = 'rgba(40,40,38,0.6)';
    const n = flagUp ? 12 : 4;
    for (let i = 0; i < n; i++) {
      const f = i / 11;
      ctx.beginPath();
      ctx.ellipse(lx + lerp(5.0, 9.1, f) * u, lerp(ly + 0.1 * u, flagY, f) + (i % 2 ? 0.1 : -0.1) * u, 0.16 * u, 0.06 * u, 0, 0, TAU);
      ctx.fill();
    }
  }
  if (flagUp) {
    ctx.fillStyle = shadow;
    band(flagX, flagX + 2.3 * u * 4.4, flagY, 0.09 * u);
    band(flagX + 1.45 * u * 4.4, flagX + 2.25 * u * 4.4, flagY + 0.25 * u, 0.5 * u);
    ctx.save();
    ctx.translate(flagX, flagY);
    ctx.scale(u, -u);
    drawFlag(ctx, 1 / u);
    ctx.restore();
  }
  if (outside) {
    const figures = [[flagUp ? 8.1 : 5.6, flagUp ? 0.03 * H : 0.012 * H, 1]];
    if (t >= ALDRIN_OUT) figures.push([flagUp ? 12.3 : 7.4, 0.05 * H, -1]);
    for (const [mx, drop, facing] of figures) {
      const ax = lx + mx * u, ay = ly + drop;
      ctx.fillStyle = shadow;
      band(ax, ax + 1.9 * u * 4.4, ay, 0.42 * u);
      ctx.save();
      ctx.translate(ax, ay);
      ctx.scale(u * facing, -u);
      drawAstronaut(ctx, 1 / u);
      ctx.restore();
    }
  }
}

// ---------------------------------------------------------------- 7 · entry and splashdown

// As for the ascent: the recorded points of the entry, with the corners rounded.
const ENTRY_N = Math.floor(T.SPLASHDOWN - T.ENTRY) + 1;
const [ENTRY_ALT, ENTRY_RNG] = (() => {
  const alt = new Float64Array(ENTRY_N), rng = new Float64Array(ENTRY_N);
  for (let i = 0; i < ENTRY_N; i++) {
    const s = stateAt(T.ENTRY + i);
    alt[i] = s.altitudeKm;
    rng[i] = s.downrangeKm;
  }
  return [eased(alt, 10), eased(rng, 10)];
})();
const DROGUES_AT = T.ENTRY + 540, MAINS_AT = T.ENTRY + 594;

/** The command module in metres, heat shield towards +x, origin at the middle of the shield. */
function drawCapsule(ctx, px, scorched) {
  ctx.fillStyle = scorched ? '#a9a59a' : HULL;
  ctx.beginPath();
  ctx.moveTo(-0.05, -1.95);
  ctx.lineTo(-2.75, -0.42);
  ctx.quadraticCurveTo(-3.05, 0, -2.75, 0.42);
  ctx.lineTo(-0.05, 1.95);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#3a332c';
  ctx.beginPath();
  ctx.moveTo(-0.08, -1.95);
  ctx.quadraticCurveTo(0.95, 0, -0.08, 1.95);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = SOOT;
  ctx.fillRect(-1.6, -0.2, 0.42, 0.4);
  ctx.strokeStyle = 'rgba(11,13,14,0.35)';
  ctx.lineWidth = Math.max(0.05, px * 0.8);
  ctx.beginPath();
  ctx.moveTo(-2.1, -0.8); ctx.lineTo(-2.1, 0.8);
  ctx.stroke();
}

/** One canopy in metres hanging from the origin, y up: orange and white gores. */
function drawCanopy(ctx, px, span, lines, rise, open) {
  const half = (span / 2) * open, crown = span * 0.36 * (0.6 + 0.4 * open);
  ctx.strokeStyle = line(0.45);
  ctx.lineWidth = px * 0.8;
  ctx.beginPath();
  for (let i = 0; i <= 4; i++) {
    ctx.moveTo(0, 0);
    ctx.lineTo(lerp(-half, half, i / 4), lines);
  }
  ctx.stroke();
  const gores = 8;
  for (let i = 0; i < gores; i++) {
    const x0 = -half * Math.cos((Math.PI * i) / gores), x1 = -half * Math.cos((Math.PI * (i + 1)) / gores);
    ctx.beginPath();
    ctx.moveTo(x0, lines);
    ctx.quadraticCurveTo(x0 * 0.9, lines + crown * 0.85, 0, lines + crown);
    ctx.quadraticCurveTo(x1 * 0.9, lines + crown * 0.85, x1, lines);
    ctx.quadraticCurveTo((x0 + x1) / 2, lines + rise, x0, lines);
    ctx.closePath();
    ctx.fillStyle = i % 2 ? LINE : CHUTE;
    ctx.fill();
  }
}

function drawEntry(ctx, W, H, view) {
  const st = view.state, t = view.t;
  const alt = sample(ENTRY_ALT, t - T.ENTRY), range = sample(ENTRY_RNG, t - T.ENTRY);
  const down = t >= T.SPLASHDOWN;
  cam.R = R_EARTH;
  // Under the parachutes the capsule rides low in the window, to leave room for the canopies.
  const rise = lerp(lerp(0.5, 0.22, smooth(5, 122, alt)), 0.27, smooth(DROGUES_AT - 60, MAINS_AT, t));
  cam.s = (rise * H) / (alt + 0.07);
  cam.ex = W * lerp(0.5, 0.6, smooth(3, 40, alt));
  cam.gy = H * 0.8;
  const s = cam.s;
  halo = alt > 45;

  stars(ctx, W, H, smooth(40, 90, alt));
  earthSky(ctx, W, H);
  earthSea(ctx, W, H);
  limbLine(ctx, W, line(0.28));

  const now = clamp(Math.floor(t - T.ENTRY), 0, ENTRY_N - 1);
  const cx = cam.ex, cy = camY(0, alt);
  // planned path ahead, faint; flown path behind
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  traceProfile(ctx, ENTRY_RNG, ENTRY_ALT, range, now + 1, ENTRY_N - 1);
  ctx.strokeStyle = line(0.2);
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(camX(-range, ENTRY_ALT[0]), camY(-range, ENTRY_ALT[0]));
  traceProfile(ctx, ENTRY_RNG, ENTRY_ALT, range, 1, now);
  ctx.lineTo(cx, cy);
  ctx.strokeStyle = line(0.85);
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Pixels per metre of capsule; once it floats, the view closes in on it.
  const u = Math.max(s / 1000, Math.max(10, H * lerp(0.04, 0.1, smooth(T.SPLASHDOWN, T.SPLASHDOWN + 25, t))) / 3.9);
  // Heat shield first along the path; under the parachutes it hangs shield down.
  const i0 = clamp(now - 6, 0, ENTRY_N - 1), i1 = clamp(now + 6, 0, ENTRY_N - 1);
  const along = Math.atan2(-(ENTRY_ALT[i1] - ENTRY_ALT[i0]), Math.max(1e-6, ENTRY_RNG[i1] - ENTRY_RNG[i0]));
  const hang = smooth(DROGUES_AT - 25, DROGUES_AT + 5, t);
  const bob = down && !view.reducedMotion ? 0.05 * Math.sin(t * 1.3) : 0;
  const attitude = lerp(along, Math.PI / 2, hang) + bob;

  const heat = clamp(st.gLoad / 6.5, 0, 1) * smooth(0.8, 4, st.speedKms);
  if (heat > 0.01) {
    const k = flicker(view), size = 3.9 * u;
    // wake
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(attitude + Math.PI);
    const reach = size * (3 + 13 * heat) * k;
    const wake = ctx.createLinearGradient(0, 0, reach, 0);
    wake.addColorStop(0, `rgba(255,217,160,${0.75 * heat})`);
    wake.addColorStop(0.3, `rgba(255,138,61,${0.5 * heat})`);
    wake.addColorStop(1, 'rgba(255,138,61,0)');
    ctx.fillStyle = wake;
    ctx.beginPath();
    ctx.moveTo(0, -size * 0.62);
    ctx.quadraticCurveTo(reach * 0.4, -size * 0.5, reach, 0);
    ctx.quadraticCurveTo(reach * 0.4, size * 0.5, 0, size * 0.62);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    // shock layer ahead of the shield
    const fx = cx + Math.cos(attitude) * size * 0.25, fy = cy + Math.sin(attitude) * size * 0.25;
    const glow = ctx.createRadialGradient(fx, fy, 0, fx, fy, size * (0.9 + 1.5 * heat) * k);
    glow.addColorStop(0, `rgba(255,246,230,${0.95 * heat})`);
    glow.addColorStop(0.35, `rgba(255,217,160,${0.7 * heat})`);
    glow.addColorStop(0.7, `rgba(255,138,61,${0.3 * heat})`);
    glow.addColorStop(1, 'rgba(255,138,61,0)');
    disc(ctx, fx, fy, size * (0.9 + 1.5 * heat) * k, glow);
  }

  if (!down && t >= DROGUES_AT) {
    // Parachutes hang from the apex, which is 3 m above the shield.
    const ax = cx - Math.cos(attitude) * 3 * u, ay = cy - Math.sin(attitude) * 3 * u;
    const sway = view.reducedMotion ? 0 : 0.03 * Math.sin(t * 0.9);
    ctx.save();
    ctx.translate(ax, ay);
    ctx.scale(u, -u);
    if (t < MAINS_AT) {
      const open = smooth(DROGUES_AT, DROGUES_AT + 3, t);
      for (const lean of [-0.16, 0.16]) {
        ctx.save();
        ctx.rotate(lean + sway);
        drawCanopy(ctx, 1 / u, 5, 14, 0.5, open);
        ctx.restore();
      }
    } else {
      const open = lerp(0.3, 1, smooth(MAINS_AT, MAINS_AT + 9, t));
      for (const lean of [0, -0.42, 0.42]) {
        ctx.save();
        ctx.rotate(lean * (0.5 + 0.5 * open) + sway);
        drawCanopy(ctx, 1 / u, 25.4, lean ? 30 : 33, 2, open);
        ctx.restore();
      }
    }
    ctx.restore();
  }

  ctx.save();
  if (down) {
    // Afloat: the heat shield is under water.
    ctx.beginPath();
    ctx.rect(0, 0, W, cy);
    ctx.clip();
    ctx.translate(0, 0.85 * u);
  }
  ctx.translate(cx, cy);
  ctx.rotate(attitude);
  ctx.scale(u, u);
  if (down) {
    ctx.fillStyle = '#dcdbd3';                      // the three bags that turned it upright
    for (const y of [-0.5, 0, 0.5]) {
      ctx.beginPath();
      ctx.arc(-3.15, y, 0.34, 0, TAU);
      ctx.fill();
    }
  }
  drawCapsule(ctx, 1 / u, heat > 0.05 || t > T.ENTRY + 60);
  ctx.restore();

  if (down) {
    ctx.strokeStyle = line(0.5);
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const [x0, x1, dy] of [[-3.6, -1.7, 0], [1.7, 3.8, 0], [-5.6, -4.4, 0.45], [4.3, 6.0, 0.4], [-2.6, 2.4, 0.9], [-1.2, 3.4, 1.7]]) {
      ctx.moveTo(cx + x0 * u, cy + dy * u + 1);
      ctx.lineTo(cx + x1 * u, cy + dy * u + 1);
    }
    ctx.stroke();
  }
  tag(ctx, W, H, 'Columbia', cx + 3.2 * u, cy, 10, down ? -3.4 * u : 2.4 * u, 0.75);
}

// ---------------------------------------------------------------- entry point

const SCENES = {
  ascent: drawAscent,
  earthOrbit: drawEarthOrbit,
  cislunar: drawCislunar,
  lunarOrbit: drawLunarOrbit,
  descent: drawDescent,
  surface: drawSurface,
  entry: drawEntry,
};

/**
 * Paint one frame of the mission window.
 * @param {CanvasRenderingContext2D} ctx already scaled so that 1 unit = 1 CSS pixel
 * @param {{width: number, height: number}} size CSS pixels of the drawing area
 * @param {{scene: string, t: number, state: import('../mission/model.js').MissionState, descent: object|null, reducedMotion: boolean}} view
 */
export function drawScene(ctx, size, view) {
  const W = Math.max(1, size.width), H = Math.max(1, size.height);
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.setLineDash([]);
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  ctx.clip();
  ctx.font = `500 ${W < 420 ? 11 : 12}px Jost, "Helvetica Neue", Arial, sans-serif`;
  const draw = Object.hasOwn(SCENES, view.scene) ? SCENES[view.scene] : null;
  if (draw && view.state) draw(ctx, W, H, view);
  ctx.restore();
}
