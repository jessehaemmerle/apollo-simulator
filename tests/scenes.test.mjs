import { test } from 'node:test';
import assert from 'node:assert/strict';

import { drawScene } from '../src/viz/scenes.js';
import { stateAt } from '../src/mission/model.js';
import { PHASES, T } from '../src/mission/timeline.js';

const DRAWING = new Set(['fill', 'stroke', 'fillRect', 'strokeRect', 'fillText', 'strokeText']);

/**
 * A stand-in for CanvasRenderingContext2D that records what is called and is
 * as strict as a browser about the things that make a real canvas throw:
 * non-finite numbers and negative radii.
 */
function recordingContext() {
  const calls = new Map();
  const finite = (name, args) => {
    for (const a of args) {
      if (typeof a === 'number' && !Number.isFinite(a)) throw new TypeError(`${name}: non-finite argument (${args.join(', ')})`);
    }
  };
  const gradient = () => ({
    addColorStop(offset, colour) {
      if (!(offset >= 0 && offset <= 1)) throw new RangeError(`addColorStop: offset ${offset}`);
      if (typeof colour !== 'string' || /NaN|undefined|Infinity/.test(colour)) throw new SyntaxError(`addColorStop: colour ${colour}`);
    },
  });
  const methods = {
    createLinearGradient: (...a) => { finite('createLinearGradient', a); return gradient(); },
    createRadialGradient: (...a) => {
      finite('createRadialGradient', a);
      if (a[2] < 0 || a[5] < 0) throw new RangeError(`createRadialGradient: negative radius (${a.join(', ')})`);
      return gradient();
    },
    measureText: (text) => ({ width: String(text).length * 6 }),
    arc: (...a) => { finite('arc', a); if (a[2] < 0) throw new RangeError(`arc: negative radius ${a[2]}`); },
    ellipse: (...a) => { finite('ellipse', a); if (a[2] < 0 || a[3] < 0) throw new RangeError(`ellipse: negative radius ${a[2]}, ${a[3]}`); },
    setLineDash: (list) => { finite('setLineDash', list); },
  };
  const state = {};
  let depth = 0;
  const ctx = new Proxy(state, {
    get(target, name) {
      if (name === 'calls') return calls;
      if (name === 'depth') return depth;
      if (name in target) return target[name];
      return (...args) => {
        calls.set(name, (calls.get(name) || 0) + 1);
        if (name === 'save') depth++;
        if (name === 'restore') depth--;
        if (methods[name]) return methods[name](...args);
        finite(name, args);
        return undefined;
      };
    },
    set(target, name, value) {
      if (typeof value === 'number' && !Number.isFinite(value)) throw new TypeError(`${String(name)} = ${value}`);
      if (typeof value === 'string' && /NaN|undefined|Infinity/.test(value)) throw new SyntaxError(`${String(name)} = ${value}`);
      target[name] = value;
      return true;
    },
  });
  return ctx;
}

const drawn = (ctx) => [...ctx.calls].reduce((n, [name, count]) => n + (DRAWING.has(name) ? count : 0), 0);

const SIZES = [{ width: 320, height: 240 }, { width: 1100, height: 700 }];

function paint(scene, t, size, extra = {}) {
  const ctx = recordingContext();
  drawScene(ctx, size, { scene, t, state: stateAt(t), descent: null, reducedMotion: false, ...extra });
  assert.equal(ctx.depth, 0, `${scene} at ${t}: save and restore are balanced`);
  return ctx;
}

test('every phase paints at both sizes without throwing', () => {
  for (const phase of PHASES) {
    for (let i = 0; i < 8; i++) {
      const t = phase.start + ((phase.end - phase.start) * (i + 0.5)) / 8;
      for (const size of SIZES) {
        let ctx;
        assert.doesNotThrow(() => { ctx = paint(phase.scene, t, size); }, `${phase.id} (${phase.scene}) at t=${t}, ${size.width}x${size.height}`);
        assert.ok(drawn(ctx) > 1, `${phase.id} at t=${t} draws something`);
      }
    }
  }
});

test('phase boundaries and the instants of the big events paint', () => {
  const instants = [...PHASES.flatMap((p) => [p.start, p.end - 0.001, p.end]), ...Object.values(T), 162, 548, 197, T.ENTRY + 540, T.ENTRY + 594];
  for (const t of instants) {
    for (const phase of PHASES) {
      if (t < phase.start || t > phase.end) continue;
      for (const reducedMotion of [false, true]) {
        assert.doesNotThrow(() => paint(phase.scene, t, SIZES[0], { reducedMotion }), `${phase.scene} at t=${t}`);
      }
    }
  }
});

test('every scene survives any time in the mission', () => {
  const scenes = [...new Set(PHASES.map((p) => p.scene))];
  assert.deepEqual(scenes.sort(), ['ascent', 'cislunar', 'descent', 'earthOrbit', 'entry', 'lunarOrbit', 'surface']);
  const first = PHASES[0].start, last = PHASES[PHASES.length - 1].end;
  for (const scene of scenes) {
    for (let i = 0; i <= 60; i++) {
      const t = first + ((last - first) * i) / 60;
      assert.doesNotThrow(() => paint(scene, t, SIZES[1]), `${scene} at t=${t}`);
    }
  }
});

test('the descent scene paints a sweep of descent states', () => {
  const outcomes = [null, 'landed', 'damaged', 'crashed'];
  let n = 0;
  for (let i = 0; i <= 40; i++) {
    const f = i / 40;
    const h = 15240 * (1 - f) ** 2.2;
    for (const outcome of outcomes) {
      for (const manual of [false, true]) {
        for (const dust of [false, true]) {
          const descent = {
            t: 755 * f,
            prog: f < 0.7 ? '63' : f < 0.85 ? '64' : manual ? '66' : '68',
            x: -480000 * (1 - f) ** 2.4 + (manual ? 350 * f : 0),
            h: outcome ? 0 : h,
            vx: 1690 * (1 - f),
            vz: -40 * (1 - f),
            pitchDeg: 80 * (1 - f),
            throttle: outcome ? 0 : 1 - 0.6 * f,
            fuelPct: 100 - 95 * f,
            manual,
            outcome,
            dust,
          };
          for (const size of SIZES) {
            let ctx;
            assert.doesNotThrow(() => { ctx = paint('descent', T.PDI + 755 * f, size, { descent, reducedMotion: i % 2 === 0 }); },
              `h=${h.toFixed(0)} outcome=${outcome} manual=${manual} dust=${dust}`);
            assert.ok(drawn(ctx) > 1);
            n++;
          }
        }
      }
    }
  }
  assert.ok(n > 1000);
});

test('odd descent values are tolerated', () => {
  const base = { t: 0, prog: '66', x: 0, h: 100, vx: 0, vz: 0, pitchDeg: 0, throttle: 0.5, fuelPct: 50, manual: true, outcome: null, dust: true };
  const odd = [{ x: 5000 }, { x: -2e6 }, { h: -5 }, { h: 1e6 }, { pitchDeg: 400 }, { throttle: 3 }, { throttle: -1 }, { x: 350, h: 0, outcome: 'landed' }, { h: NaN }, { x: undefined }];
  for (const change of odd) {
    assert.doesNotThrow(() => paint('descent', T.PDI + 600, SIZES[0], { descent: { ...base, ...change } }), JSON.stringify(change));
  }
  // a state left over from the landing does not disturb the surface scene
  assert.doesNotThrow(() => paint('surface', T.TOUCHDOWN + 60, SIZES[0], { descent: { ...base, h: 0, outcome: 'landed' } }));
});

test('an unknown scene paints the empty window', () => {
  for (const scene of ['nope', '', undefined, 'constructor', 'toString']) {
    let ctx;
    assert.doesNotThrow(() => { ctx = paint(scene, 1000, SIZES[0]); });
    assert.equal(ctx.calls.get('fillRect'), 1, 'only the background is painted');
    assert.equal(drawn(ctx), 1);
  }
});

test('the same input paints the same frame', () => {
  for (const phase of PHASES) {
    const t = (phase.start + phase.end) / 2;
    const a = paint(phase.scene, t, SIZES[1]), b = paint(phase.scene, t, SIZES[1]);
    assert.deepEqual([...a.calls], [...b.calls], phase.id);
  }
});

test('a frame stays cheap', () => {
  // A generous ceiling on canvas calls per frame, to catch a runaway loop rather than to tune.
  for (const phase of PHASES) {
    for (let i = 0; i < 5; i++) {
      const t = phase.start + ((phase.end - phase.start) * (i + 0.5)) / 5;
      const ctx = paint(phase.scene, t, SIZES[1]);
      const total = [...ctx.calls.values()].reduce((a, b) => a + b, 0);
      assert.ok(total < 12000, `${phase.id} at t=${t}: ${total} canvas calls`);
    }
  }
});
