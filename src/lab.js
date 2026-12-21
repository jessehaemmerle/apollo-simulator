// "Originalsoftware": the emulated guidance computers running the flight
// programs, and the card that shows what they are doing.

import { AGC, MCT_PER_SECOND, REG } from './agc/agc.js';
import { parseRope } from './agc/rope.js';
import { DskyState } from './agc/dsky-decode.js';
import { KEY_CODES } from './agc/keys.js';

export const PROGRAMS = Object.freeze({
  LM: { name: 'Luminary099', title: 'Luminary 099', craft: 'Eagle, die Mondfähre' },
  CM: { name: 'Comanche055', title: 'Comanche 055', craft: 'Columbia, das Kommandomodul' },
});

const SAMPLE_EVERY = 61;   // machine cycles between program-counter samples; prime, so it does not beat with the timers
const octal = (v, width = 5) => v.toString(8).padStart(width, '0');

/** The guided things to try, typed for the user on request. */
export const EXERCISES = [
  { keys: 'R', title: 'Alarm quittieren', text: 'Nach dem Einschalten mit leerem Speicher meldet die Software Alarm 1107. RSET löscht die Lampen.' },
  { keys: 'V35E', title: 'Lampentest', text: 'Verb 35 lässt fünf Sekunden lang jede Ziffer und jede Lampe leuchten.' },
  { keys: 'V37E00E', title: 'Programm 00', text: 'Verb 37 wechselt das Programm. P00 ist der Leerlauf: „Poo“, wie die Astronauten sagten.' },
  { keys: 'V16N36E', title: 'Uhr beobachten', text: 'Noun 36 ist die Uhr des Computers. Mit Verb 16 läuft sie sichtbar mit.' },
  { keys: 'V05N09E', title: 'Alarmcodes lesen', text: 'Noun 09 enthält die letzten Alarmcodes, oktal in den drei Registern.' },
  { keys: 'V21N27E10E', title: 'Selbsttest starten', text: 'Noun 27 ist der Schalter für den eingebauten Selbsttest. 10 prüft Rechenwerk und Speicher in Dauerschleife.' },
  { keys: 'V91E', title: 'Speicher-Prüfsummen', text: 'Verb 91 summiert jede Speicherbank. R1 muss gleich R2 sein, der Banknummer. Verb 33 geht zur nächsten Bank, Verb 34 beendet.' },
];

export class Lab {
  /** @param {(path: string) => Promise<Response>} load fetches a file of the site */
  constructor(load = (path) => fetch(path)) {
    this.load = load;
    /** @type {Record<string, {agc: AGC, dsky: DskyState, symbols: object, labelAt: Int32Array, labels: any[], counts: Map<number, number>, busy: [number, number][], sampleClock: number, secondClock: number}>} */
    this.computers = {};
    this.sources = new Map();
  }

  /** Power up the computer of a spacecraft ('LM' or 'CM') the first time it is needed. */
  async computer(craft) {
    if (this.computers[craft]) return this.computers[craft];
    const { name } = PROGRAMS[craft];
    const [rom, symbols] = await Promise.all([
      this.load(`roms/${name}.bin`).then((r) => r.arrayBuffer()),
      this.load(`roms/${name}.symbols.json`).then((r) => r.json()),
    ]);
    const agc = new AGC(parseRope(rom));
    const dsky = new DskyState();
    agc.onChannel = (channel, value) => dsky.channelOut(channel, value);

    // For every fixed-memory word, the label at or before it: labels that name a
    // word of the program, not SETLOC tags.
    const equated = new Set(symbols.equated ?? []);
    const labels = symbols.fixed.filter(([, , label]) => !equated.has(label));
    const labelAt = new Int32Array(36 * 1024).fill(-1);
    labels.forEach(([bank, offset], i) => { labelAt[bank * 1024 + offset] = i; });
    for (let bank = 0; bank < 36; bank++) {
      let last = -1;
      for (let o = 0; o < 1024; o++) {
        const i = bank * 1024 + o;
        if (labelAt[i] >= 0) last = labelAt[i];
        else labelAt[i] = last;
      }
    }
    this.computers[craft] = { agc, dsky, symbols, labels, labelAt, counts: new Map(), busy: [], sampleClock: 0, secondClock: 0 };
    return this.computers[craft];
  }

  /** Run a computer for `dt` seconds of its own time, sampling where it executes. */
  run(craft, dt) {
    const c = this.computers[craft];
    if (!c) return;
    const { agc, counts, labelAt } = c;
    const cycles = Math.round(dt * MCT_PER_SECOND);
    for (let i = 0; i < cycles; i++) {
      agc.cycle();
      if (++c.sampleClock >= SAMPLE_EVERY) {
        c.sampleClock = 0;
        const loc = agc.location;
        const label = loc ? labelAt[loc.bank * 1024 + loc.offset] : -1;
        counts.set(label, (counts.get(label) ?? 0) + 1);
      }
    }
    c.secondClock += dt;
    if (c.secondClock >= 1) {
      c.secondClock = 0;
      const total = [...counts.values()].reduce((a, b) => a + b, 0) || 1;
      c.busy = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([label, n]) => [label, n / total]);
      counts.clear();
    }
  }

  key(craft, name, down) {
    const c = this.computers[craft];
    if (!c) return;
    if (name === 'PRO') c.agc.setProceed(down);
    else if (down) c.agc.pressKey(KEY_CODES[name]);
  }

  /** Set the computer's clock (TIME2, TIME1: centiseconds in double precision) to a mission time. */
  setClock(craft, seconds) {
    const c = this.computers[craft];
    if (!c) return;
    const cs = Math.floor(Math.max(0, seconds) * 100);
    c.agc.poke(REG.TIME1, cs & 0o37777);
    c.agc.poke(REG.TIME2, (cs >> 14) & 0o37777);
  }

  registers(craft) {
    const { agc } = this.computers[craft];
    return [
      ['Z · Befehlszähler', octal(agc.peek(REG.Z), 4)],
      ['A · Akkumulator', octal(agc.peek(REG.A), 6)],
      ['L', octal(agc.peek(REG.L), 6)],
      ['Q · Rücksprung', octal(agc.peek(REG.Q), 6)],
      ['BB · Speicherbänke', octal(agc.peek(REG.BB))],
      ['Hardware-Neustarts', String(agc.restarts) + (agc.lastAlarm ? ` (${agc.lastAlarm})` : '')],
    ];
  }

  /** Lines of the assembly source around a label, with the label's own line number. */
  async sourceAround(craft, labelIndex, before = 3, after = 9) {
    const c = this.computers[craft];
    const entry = c?.labels[labelIndex];
    if (!entry) return null;
    const [, , label, fileIndex, line] = entry;
    const file = c.symbols.files[fileIndex];
    const path = `third_party/Apollo-11/${PROGRAMS[craft].name}/${file}`;
    if (!this.sources.has(path)) {
      this.sources.set(path, this.load(path).then((r) => (r.ok ? r.text() : '')).then((t) => t.split('\n')));
    }
    const lines = await this.sources.get(path);
    const from = Math.max(0, line - 1 - before);
    return { label, file, line, from: from + 1, lines: lines.slice(from, line + after) };
  }
}
