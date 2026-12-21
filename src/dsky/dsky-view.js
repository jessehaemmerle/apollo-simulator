// The DSKY as hardware on the page: status lamps, the electroluminescent
// display and the nineteen keys in their flight arrangement. It shows whatever
// snapshot it is given and reports key presses; it knows nothing about who is
// driving it.

const SVG = 'http://www.w3.org/2000/svg';

// Left column lamps are white, right column amber, as on the flight units.
// Apollo 11's DSKYs left the bottom left positions unused; the command
// module's also had no ALT and VEL lamps.
const LAMPS = [
  ['uplinkActy', 'UPLINK\nACTY', 'white'], ['temp', 'TEMP', 'amber'],
  ['noAtt', 'NO ATT', 'white'], ['gimbalLock', 'GIMBAL\nLOCK', 'amber'],
  ['stby', 'STBY', 'white'], ['prog', 'PROG', 'amber'],
  ['keyRel', 'KEY REL', 'white'], ['restart', 'RESTART', 'amber'],
  ['oprErr', 'OPR ERR', 'white'], ['tracker', 'TRACKER', 'amber'],
  [null, '', 'white'], ['alt', 'ALT', 'amber'],
  [null, '', 'white'], ['vel', 'VEL', 'amber'],
];

// Column by column, left to right. The outer columns hold two keys, set half a row lower.
const KEYS = [
  ['VERB', 1, 2], ['NOUN', 1, 4],
  ['+', 2, 1], ['-', 2, 3], ['0', 2, 5],
  ['7', 3, 1], ['4', 3, 3], ['1', 3, 5],
  ['8', 4, 1], ['5', 4, 3], ['2', 4, 5],
  ['9', 5, 1], ['6', 5, 3], ['3', 5, 5],
  ['CLR', 6, 1], ['PRO', 6, 3], ['KEY REL', 6, 5],
  ['ENTR', 7, 2], ['RSET', 7, 4],
];

// Spoken names begin with what is printed on the key, so that speech input finds it.
const KEY_LABELS = {
  '+': 'Plus', '-': 'Minus', CLR: 'CLR, clear', PRO: 'PRO, proceed',
  'KEY REL': 'KEY REL, key release', ENTR: 'ENTR, enter', RSET: 'RSET, reset',
};
const LAMP_LEGENDS = Object.fromEntries(LAMPS.filter(([name]) => name).map(([name, text]) => [name, text.replace('\n', ' ')]));

// Seven-segment shapes in a 30 x 50 cell: a top, b upper right, c lower right,
// d bottom, e lower left, f upper left, g middle.
const SEGMENTS = {
  a: '5,2 25,2 21,7 9,7', b: '27,4 27,23 24,25 22,22 22,9', c: '27,27 27,46 22,41 22,28 24,25',
  d: '5,48 25,48 21,43 9,43', e: '3,27 8,28 8,41 3,46 3,27', f: '3,4 8,9 8,22 6,25 3,23', g: '8,25 10,22.5 20,22.5 22,25 20,27.5 10,27.5',
};
const DIGIT_SEGMENTS = {
  0: 'abcdef', 1: 'bc', 2: 'abdeg', 3: 'abcdg', 4: 'bcfg', 5: 'acdfg', 6: 'acdefg', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg', ' ': '',
};

function el(name, attrs = {}, parent) {
  const node = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (parent) parent.appendChild(node);
  return node;
}

function makeDigit(parent, x, y) {
  const g = el('g', { transform: `translate(${x} ${y}) skewX(-5)`, class: 'seg-digit' }, parent);
  const segments = {};
  for (const [name, points] of Object.entries(SEGMENTS)) segments[name] = el('polygon', { points }, g);
  let shown = null;
  return (ch) => {
    if (ch === shown) return;
    shown = ch;
    const on = DIGIT_SEGMENTS[ch] ?? '';
    for (const name of Object.keys(segments)) segments[name].classList.toggle('on', on.includes(name));
  };
}

function makeSign(parent, x, y) {
  const g = el('g', { transform: `translate(${x} ${y})`, class: 'seg-digit' }, parent);
  const bar = el('rect', { x: 3, y: 22, width: 20, height: 6 }, g);
  const post = [el('rect', { x: 10, y: 9, width: 6, height: 11 }, g), el('rect', { x: 10, y: 30, width: 6, height: 11 }, g)];
  let shown = null;
  return (ch) => {
    if (ch === shown) return;
    shown = ch;
    bar.classList.toggle('on', ch === '+' || ch === '-');
    for (const p of post) p.classList.toggle('on', ch === '+');
  };
}

/**
 * @param {HTMLElement} container
 * @param {{onKey: (key: string, down: boolean) => void}} options
 */
export function createDsky(container, { onKey }) {
  const root = document.createElement('div');
  root.className = 'dsky';
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', 'DSKY, Anzeige und Tastatur des Bordcomputers');

  // ---- status lamps ----
  const lampPanel = document.createElement('div');
  lampPanel.className = 'dsky__lamps';
  lampPanel.setAttribute('aria-hidden', 'true');   // the lit lamps are named in the display's description
  lampPanel.lang = 'en';
  const lampNodes = {};
  for (const [name, text, colour] of LAMPS) {
    const lamp = document.createElement('div');
    lamp.className = `lamp lamp--${colour}`;
    lamp.textContent = text;
    if (name) lampNodes[name] = lamp;
    lampPanel.appendChild(lamp);
  }

  // ---- electroluminescent display ----
  const elPanel = document.createElement('div');
  elPanel.className = 'dsky__el';
  const svg = el('svg', { viewBox: '0 0 250 330', role: 'img' }, elPanel);
  const title = el('title', {}, svg);
  const compActy = el('g', { class: 'el-label el-label--acty' }, svg);
  el('rect', { x: 22, y: 20, width: 74, height: 58, rx: 3 }, compActy);
  el('text', { x: 59, y: 45, 'text-anchor': 'middle' }, compActy).textContent = 'COMP';
  el('text', { x: 59, y: 63, 'text-anchor': 'middle' }, compActy).textContent = 'ACTY';
  const label = (x, y, text) => {
    const g = el('g', { class: 'el-label on' }, svg);
    el('rect', { x, y, width: 74, height: 15, rx: 2 }, g);
    el('text', { x: x + 37, y: y + 11.5, 'text-anchor': 'middle' }, g).textContent = text;
  };
  label(154, 20, 'PROG');
  label(22, 96, 'VERB');
  label(154, 96, 'NOUN');
  const pair = (x, y) => [makeDigit(svg, x, y), makeDigit(svg, x + 38, y)];
  const prog = pair(155, 38), verb = pair(23, 114), noun = pair(155, 114);
  const registers = [174, 226, 278].map((y) => {
    el('rect', { x: 22, y: y - 5, width: 206, height: 2, class: 'el-rule' }, svg);
    return [makeSign(svg, 22, y), ...[0, 1, 2, 3, 4].map((i) => makeDigit(svg, 50 + i * 36, y))];
  });

  // ---- keys ----
  const keyPanel = document.createElement('div');
  keyPanel.className = 'dsky__keys';
  keyPanel.lang = 'en';
  const keyNodes = {};
  for (const [name, column, row] of KEYS) {
    const key = document.createElement('button');
    key.type = 'button';
    key.className = `key${/^[0-9+-]$/.test(name) ? ' key--figure' : ''}`;
    key.style.gridColumn = String(column);
    key.style.gridRow = `${row} / span 2`;
    key.textContent = name === '-' ? '\u2212' : name === 'KEY REL' ? 'KEY\nREL' : name;
    key.setAttribute('aria-label', KEY_LABELS[name] ?? name);
    key.dataset.key = name;
    let held = false;
    const down = () => {
      if (held) return;
      held = true;
      key.classList.add('is-down');
      onKey(name, true);
    };
    const up = () => {
      if (!held) return;
      held = false;
      key.classList.remove('is-down');
      onKey(name, false);
    };
    const tap = () => {
      if (held) return;
      down();
      setTimeout(up, 120);
    };
    let pointerDid = false, touching = false;
    key.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      pointerDid = true;
      if (e.pointerType === 'touch') {
        // A finger may be starting a scroll: the key counts only if the touch ends on it.
        touching = true;
        key.classList.add('is-down');
        return;
      }
      key.setPointerCapture?.(e.pointerId);
      down();
    });
    key.addEventListener('pointerup', () => {
      if (touching) {
        touching = false;
        key.classList.remove('is-down');
        tap();
      } else up();
    });
    const cancel = () => {
      pointerDid = false;
      if (touching) {
        touching = false;
        key.classList.remove('is-down');
      } else up();
    };
    key.addEventListener('pointercancel', cancel);
    key.addEventListener('lostpointercapture', cancel);
    // Whatever activates the button without a pointer (Enter, Space, assistive technology) arrives as a bare click.
    key.addEventListener('click', () => {
      if (pointerDid) pointerDid = false;
      else tap();
    });
    keyNodes[name] = key;
    keyPanel.appendChild(key);
  }

  const top = document.createElement('div');
  top.className = 'dsky__top';
  top.append(lampPanel, elPanel);
  root.append(top, keyPanel);
  container.appendChild(root);

  let lastJson = '';
  return {
    element: root,

    /** @param {import('../agc/dsky-decode.js').DskySnapshot} s */
    render(s) {
      const json = JSON.stringify(s);
      if (json === lastJson) return;
      lastJson = json;
      root.classList.toggle('is-dark', s.dark);
      prog.forEach((set, i) => set(s.prog[i]));
      verb.forEach((set, i) => set(s.verbNounBlank ? ' ' : s.verb[i]));
      noun.forEach((set, i) => set(s.verbNounBlank ? ' ' : s.noun[i]));
      [s.r1, s.r2, s.r3].forEach((text, r) => registers[r].forEach((set, i) => set(text[i] ?? ' ')));
      compActy.classList.toggle('on', s.lamps.compActy);
      for (const [name, node] of Object.entries(lampNodes)) node.classList.toggle('on', Boolean(s.lamps[name]));
      const reg = (t) => (t.trim() ? t.replace(/ /g, '\u2423') : 'dunkel');
      const lit = Object.keys(LAMP_LEGENDS).filter((name) => s.lamps[name]).map((name) => LAMP_LEGENDS[name]);
      title.textContent = `Programm ${s.prog.trim() || 'dunkel'}, Verb ${s.verb.trim() || 'dunkel'}, Noun ${s.noun.trim() || 'dunkel'}. `
        + `Register 1 ${reg(s.r1)}, Register 2 ${reg(s.r2)}, Register 3 ${reg(s.r3)}. `
        + (lit.length ? `Lampen an: ${lit.join(', ')}.` : 'Keine Warnlampe an.');
    },

    /** The command module's DSKY has no ALT and VEL lamps. */
    setCraft(craft) {
      root.dataset.craft = craft;
      for (const name of ['alt', 'vel']) lampNodes[name].textContent = craft === 'CM' ? '' : name.toUpperCase();
    },

    /** Show a key going down and up, for key strokes that did not come from the pointer. */
    flashKey(name, ms = 140) {
      const key = keyNodes[name];
      if (!key) return;
      key.classList.add('is-down');
      setTimeout(() => key.classList.remove('is-down'), ms);
    },
  };
}
