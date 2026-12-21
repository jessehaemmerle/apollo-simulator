// The replay itself: the mission clock, what the computer shows in each part
// of the flight, and the moments where the crew has to key something in.

import { T, MISSION_START, MISSION_END, EVENTS, phaseAt, get } from './timeline.js';
import { stateAt } from './model.js';
import { Descent, HIGH_GATE } from './descent.js';
import { MissionDsky } from './mission-dsky.js';
import { scaled, minSec, clockRegisters, KM_PER_NMI, M_PER_FT } from './format.js';

const FPS = 1000 / M_PER_FT;          // km/s to ft/s
const NMI = 1 / KM_PER_NMI;

/** Main-engine burns the crew starts with PRO: ignition time, duration and velocity change in ft/s. */
const BURNS = [
  { id: 'loi', craft: 'CM', tig: T.LOI1, duration: 357.5, dv: 2917.5 },
  { id: 'loi2', craft: 'CM', tig: T.LOI2, duration: 16.8, dv: 158.8, automatic: true },
  { id: 'doi', craft: 'LM', tig: T.DOI, duration: 30, dv: 76.4 },
  { id: 'tei', craft: 'CM', tig: T.TEI, duration: 151.4, dv: 3279.0 },
];

/**
 * @typedef {object} Step
 * @property {string} id
 * @property {number} at GET from which the step is offered
 * @property {number} [hold] GET at which the clock stops until the step is done
 * @property {number} [expires] GET after which an optional step is dropped
 * @property {string} expect the input that completes it (see MissionDsky.onInput), or 'P66' / 'CHOICE'
 * @property {string} [keys] the key strokes, in shorthand, for display and for the automatic crew
 * @property {string} title
 * @property {string} why
 */

/** @type {Step[]} */
export const STEPS = [
  { id: 'lamp-test', at: MISSION_START + 15, expires: -20, expect: 'V35', keys: 'V35E',
    title: 'Lampentest', why: 'Vor dem Start prüft die Crew, ob jede Ziffer und jede Warnlampe des DSKY leuchtet. Verb 35 schaltet fünf Sekunden lang alles ein.' },
  { id: 'orbit-check', at: T.ORBIT + 45, expires: T.TLI_ON - 900, expect: 'V82', keys: 'V82E',
    title: 'Umlaufbahn prüfen', why: 'Verb 82 lässt den Computer die Bahn ausrechnen: höchster und tiefster Punkt in Seemeilen. Geplant waren 100 mal 100.' },
  { id: 'orbit-release', at: T.ORBIT + 45, expires: T.TLI_ON - 900, after: 'orbit-check', expect: 'KEYREL', keys: 'K',
    title: 'Anzeige freigeben', why: 'KEY REL gibt die Anzeige an das laufende Programm zurück.' },
  { id: 'tli-monitor', at: T.TLI_ON - 420, hold: T.TLI_ON - 15, expect: 'P47', keys: 'V37E47E',
    title: 'Schub überwachen', why: 'Die Saturn zündet selbst. Der Bordcomputer misst in Programm 47 mit, wie viel Geschwindigkeit dazukommt. Verb 37 wechselt das Programm.' },
  { id: 'clock', at: get(4, 30, 0), expires: get(60, 0, 0), expect: 'V16N36', keys: 'V16N36E',
    title: 'Missionsuhr aufrufen', why: 'Verb 16 beobachtet laufend, Noun 36 ist die Uhr des Computers: Stunden, Minuten und Sekunden seit dem Abheben.' },
  { id: 'clock-release', at: get(4, 30, 0), expires: get(60, 0, 0), after: 'clock', expect: 'KEYREL', keys: 'K',
    title: 'Anzeige freigeben', why: 'KEY REL gibt die Anzeige wieder frei.' },
  { id: 'loi-p40', at: T.LOI1 - 900, hold: T.LOI1 - 120, expect: 'P40', keys: 'V37E40E',
    title: 'Programm 40 wählen', why: 'P40 steuert Zündungen des Haupttriebwerks. Es zeigt die Zeit bis zur Zündung, die noch fehlende und die schon erreichte Geschwindigkeit.' },
  { id: 'loi-go', at: T.LOI1 - 5, hold: T.LOI1 - 1, expect: 'PRO', keys: 'P',
    title: 'Triebwerk freigeben', why: 'Fünf Sekunden vor der Zündung blinkt Verb 99: „Bitte Triebwerk freigeben“. Erst mit PRO zündet der Computer.' },
  { id: 'doi-p40', at: T.DOI - 900, hold: T.DOI - 120, expect: 'P40', keys: 'V37E40E',
    title: 'Programm 40 wählen', why: 'Auch in der Fähre steuert P40 das große Triebwerk – hier das der Landestufe.' },
  { id: 'doi-go', at: T.DOI - 5, hold: T.DOI - 1, expect: 'PRO', keys: 'P',
    title: 'Triebwerk freigeben', why: 'Verb 99 blinkt. PRO gibt die 30-Sekunden-Zündung frei.' },
  { id: 'pdi-p63', at: T.PDI - 900, hold: T.PDI - 300, expect: 'P63', keys: 'V37E63E',
    title: 'Programm 63 wählen', why: 'P63 ist die Bremsphase des Landeanflugs. Der Computer rechnet den Zündzeitpunkt aus.' },
  { id: 'pdi-n61', at: T.PDI - 900, hold: T.PDI - 60, after: 'pdi-p63', expect: 'PRO', keys: 'P',
    title: 'Zündrechnung bestätigen', why: 'Noun 61 blinkt: Brenndauer bis zur nächsten Phase, Zeit bis zur Zündung, seitliche Ablage. PRO bestätigt.' },
  { id: 'pdi-go', at: T.PDI - 5, hold: T.PDI - 1, expect: 'PRO', keys: 'P',
    title: 'Triebwerk freigeben', why: 'Verb 99 blinkt zum letzten Mal vor der Landung. PRO – und das Abstiegstriebwerk zündet.' },
  { id: 'radar', at: T.PDI + 290, expires: T.PDI + 316, expect: 'V57', keys: 'V57E',
    title: 'Landeradar freigeben', why: 'Das Radar hat den Boden erfasst. Verb 57 erlaubt dem Computer, seine Höhe mit den Radardaten zu korrigieren.' },
  { id: 'alarm-read', at: T.PDI + 317, expires: T.PDI + 500, expect: 'V05N09', keys: 'V05N09E',
    title: 'Alarm ablesen', why: 'Die PROG-Lampe brennt. Verb 05 Noun 09 zeigt die Alarmcodes: 1202 heißt, der Rechner hat mehr Arbeit, als er schafft, und wirft Unwichtiges ab.' },
  { id: 'alarm-reset', at: T.PDI + 317, expires: T.PDI + 500, after: 'alarm-read', expect: 'RSET', keys: 'R',
    title: 'Alarm quittieren', why: 'Houston meldet: „We\u2019re go on that alarm.“ RSET löscht die Lampe.' },
  { id: 'alarm-release', at: T.PDI + 317, expires: T.PDI + 500, after: 'alarm-reset', expect: 'KEYREL', keys: 'K',
    title: 'Zurück zur Flugführung', why: 'KEY REL bringt Geschwindigkeit, Sinkrate und Höhe zurück auf die Anzeige.' },
  { id: 'takeover', at: T.PDI + HIGH_GATE + 30, hold: T.PDI + 615, expect: 'CHOICE',
    title: 'Wer landet?', why: 'Der Autopilot steuert auf ein Feld voller Felsbrocken am Westkrater zu. Armstrong hat an dieser Stelle selbst übernommen.' },
  { id: 'p68', at: T.TOUCHDOWN + 5, expires: T.TOUCHDOWN + 1200, expect: 'P68', keys: 'V37E68E',
    title: 'Landung bestätigen', why: 'P68 beendet die Flugführung und zeigt, wo Eagle steht: Breite, Länge und Höhe.' },
  { id: 'ascent-p12', at: T.LM_LIFTOFF - 900, hold: T.LM_LIFTOFF - 120, expect: 'P12', keys: 'V37E12E',
    title: 'Programm 12 wählen', why: 'P12 führt den Aufstieg vom Mond in die Umlaufbahn.' },
  { id: 'ascent-go', at: T.LM_LIFTOFF - 5, hold: T.LM_LIFTOFF - 1, expect: 'PRO', keys: 'P',
    title: 'Aufstiegstriebwerk freigeben', why: 'Dieses Triebwerk hat keine Reserve und keinen zweiten Versuch. PRO.' },
  { id: 'tei-p40', at: T.TEI - 900, hold: T.TEI - 120, expect: 'P40', keys: 'V37E40E',
    title: 'Programm 40 wählen', why: 'Die Zündung für den Heimflug, wieder hinter dem Mond und ohne Funkkontakt.' },
  { id: 'tei-go', at: T.TEI - 5, hold: T.TEI - 1, expect: 'PRO', keys: 'P',
    title: 'Triebwerk freigeben', why: 'Verb 99 blinkt. PRO bringt die Crew nach Hause.' },
  { id: 'entry-p61', at: T.ENTRY - 1500, hold: T.ENTRY - 600, expect: 'P61', keys: 'V37E61E',
    title: 'Eintrittsprogramm starten', why: 'P61 bereitet den Wiedereintritt vor und zeigt den berechneten Wasserungsort.' },
];

const byId = Object.fromEntries(STEPS.map((s) => [s.id, s]));
const EARLY = 120;   // seconds before a step is offered in which its input already counts

export class Mission {
  constructor(startAt = MISSION_START) {
    this.dsky = new MissionDsky();
    this.dsky.nounValues = (noun) => this.nounValues(noun);
    this.dsky.onCommand = (c) => this.command(c);
    this.dsky.onInput = (input) => this.signal(input);
    /** Called with each timeline event as the clock passes it. */
    this.onEvent = null;
    /** Called after the clock has been moved by hand. */
    this.onJump = null;
    this.rate = 1;
    this.paused = false;
    this.done = new Set();
    this.radarAccepted = false;
    /** Set once the landing has gone wrong and the user must choose how to go on. */
    this.verdictPending = false;
    this.jumpTo(startAt);
  }

  /** Move the clock to `t`. Steps before it count as done by the historical crew. */
  jumpTo(t) {
    this.t = Math.min(Math.max(t, MISSION_START), MISSION_END);
    // The last two minutes of the approach are flown, not jumped into: beyond the decision point a
    // jump lands where history did.
    if (this.t > T.PDI + 612 && this.t < T.TOUCHDOWN) this.t = T.TOUCHDOWN;
    this.done = new Set(STEPS.filter((s) => (s.hold ?? s.expires ?? s.at) < this.t).map((s) => s.id));
    this.verdictPending = false;
    this.holding = false;
    this.radarAccepted = this.t > T.PDI + 316;
    this.descent = null;
    this.dsky.crew = null;
    this.dsky.entry = null;
    this.dsky.lamps.prog = false;
    this.dsky.alarms = [0, 0, 0];
    this.eventIndex = EVENTS.findIndex((e) => e.t > this.t);
    if (this.eventIndex < 0) this.eventIndex = EVENTS.length;
    if (this.t >= T.PDI && this.t < T.TOUCHDOWN) {
      this.startDescent();
      this.descent.onAlarm = null;
      this.descent.step(this.t - T.PDI);
      this.attachDescent();
    }
    this.refresh();
    if (this.onJump) this.onJump();
  }

  startDescent() {
    this.descent = new Descent();
    this.attachDescent();
  }

  attachDescent() {
    this.descent.onAlarm = (code) => {
      this.dsky.alarm(parseInt(String(code), 8));
    };
    this.descent.onEvent = (name) => {
      if (name === 'fuel60') this.say('60 Sekunden', 'Treibstoff für eine Minute bis zur Abbruchgrenze.', { who: 'Houston', line: '60 seconds.' });
      if (name === 'fuel30') this.say('30 Sekunden', '', { who: 'Houston', line: '30 seconds.' });
      if (name === 'bingo') this.say('Abbruchgrenze erreicht', 'Ab jetzt reicht der Treibstoff nicht mehr für einen sicheren Abbruch.');
      if (name === 'contact') this.landed();
    };
  }

  say(title, text, quote) {
    if (this.onEvent) this.onEvent({ id: `live-${title}`, t: this.t, title, text, quote, live: true });
  }

  landed() {
    const { outcome, verdict } = this.descent.state;
    if (outcome === 'landed') {
      this.t = T.TOUCHDOWN;
      this.done.add('takeover');
      this.dsky.lamps.prog = false;   // the crew reset the last alarm on the way down
    } else {
      this.verdictPending = true;
      this.say(outcome === 'crashed' ? 'Absturz' : 'Bruchlandung', verdict);
    }
  }

  /** After a failed landing: fly the approach again from high gate. */
  retryLanding() {
    this.jumpTo(T.PDI + HIGH_GATE);
  }

  /** After a failed landing: carry on with the mission as it really went. */
  continueAsFlown() {
    this.jumpTo(T.TOUCHDOWN);
  }

  /** The step the crew should work on now, or null. */
  get activeStep() {
    for (const s of STEPS) {
      if (this.done.has(s.id) || this.t < s.at) continue;
      if (s.expires !== undefined && this.t >= s.expires) continue;
      if (s.after && !this.done.has(s.after)) continue;
      return s;
    }
    return null;
  }

  /** Something the crew did; completes the step that was waiting for it. */
  signal(input) {
    const early = input === 'PRO' ? 0 : EARLY;
    const step = STEPS.find((s) => !this.done.has(s.id) && s.expect === input
      && this.t >= s.at - early && (s.expires === undefined || this.t < s.expires)
      && (!s.after || this.done.has(s.after)));
    if (step) {
      this.done.add(step.id);
      this.holding = false;
    }
    if (input === 'V57') this.radarAccepted = true;
    this.refresh();
  }

  /** The decision at the end of the approach. */
  choose(option) {
    if (!this.descent || this.descent.state.prog === '63') return;
    if (option === 'manual' || option === 'armstrong') {
      this.descent.takeOver();
      this.descent.setAutopilot(option === 'armstrong');
    }
    this.done.add('takeover');
    this.holding = false;
    this.refresh();
  }

  command(c) {
    if (c.type === 'proceed') return true;
    if (c.type === 'program') {
      if (c.prog === '00') return true;
      return STEPS.some((s) => !this.done.has(s.id) && s.expect === `P${c.prog}` && this.t >= s.at - EARLY && this.t < (s.hold ?? s.expires ?? Infinity) + 1);
    }
    if (c.verb === '82') return this.nounValues('44') ? { verb: '16', noun: '44' } : false;
    if (c.verb === '57') return phaseAt(this.t).id === 'descent';
    return false;
  }

  /** Advance by `dt` seconds of real time. */
  advance(dt) {
    this.dsky.tick(this.dsky.now + dt);
    if (this.paused || this.verdictPending || this.t >= MISSION_END) return this.refresh();
    const flying = this.descent && !this.descent.state.outcome;
    const rate = flying ? (this.descent.state.manual ? 1 : Math.min(this.rate, 10)) : this.rate;
    let next = this.t + dt * rate;

    // The clock waits at a hold point until the crew has done its part.
    this.holding = false;
    for (const s of STEPS) {
      if (s.hold === undefined || this.done.has(s.id) || s.hold < this.t - 1e-6) continue;
      if (next >= s.hold) {
        next = s.hold;
        this.holding = true;
        break;
      }
    }

    if (next >= T.PDI && this.t < T.TOUCHDOWN) {
      // Ignition is never skipped over: the descent starts exactly at PDI.
      if (this.t < T.PDI) next = T.PDI;
      if (!this.descent) this.startDescent();
      if (!this.descent.state.outcome) {
        if (!this.holding) this.descent.step(next - Math.max(this.t, T.PDI));
        if (this.descent.state.outcome === 'landed') next = T.TOUCHDOWN;
        // The surface comes when Eagle gets there, not when the history book says.
        else next = Math.min(next, T.TOUCHDOWN - 0.001);
      }
    }
    this.t = Math.min(next, MISSION_END);

    while (this.eventIndex < EVENTS.length && EVENTS[this.eventIndex].t <= this.t) {
      if (this.onEvent) this.onEvent(EVENTS[this.eventIndex]);
      this.eventIndex++;
    }
    return this.refresh();
  }

  /** Jump to just before the next thing worth seeing. */
  skipAhead() {
    if (this.descent && !this.descent.state.outcome) return;
    const candidates = [
      ...STEPS.filter((s) => !this.done.has(s.id)).map((s) => s.hold ?? s.at),
      ...EVENTS.filter((e) => e.major).map((e) => e.t),
    ].filter((t) => t > this.t + 0.5);
    if (!candidates.length) return;
    // Stop a few seconds short, so that the moment itself is seen; if it is already that close, go to it.
    const next = Math.min(...candidates);
    const target = next - 8 > this.t ? next - 8 : next;
    // Steps that lapse on the way are not marked done; they simply expire.
    const done = new Set(this.done);
    this.jumpTo(target);
    for (const id of done) this.done.add(id);
    this.refresh();
  }

  get state() { return stateAt(this.t); }

  /** What the running program shows on its own at the current time. */
  programAndDisplay() {
    const t = this.t, done = this.done;
    const phase = phaseAt(t);
    if (phase.id === 'tli' || (phase.id === 'earthOrbit' && done.has('tli-monitor')) || (t >= T.TLI_OFF && t < T.TLI_OFF + 90)) {
      return { prog: '47', display: { verb: '16', noun: '83' } };
    }
    for (const b of BURNS) {
      const armed = b.automatic ? t >= b.tig - 90 : done.has(`${b.id}-p40`);
      if (armed && t < b.tig + b.duration + 60 && t >= b.tig - 900) {
        const flash = t >= b.tig - 5 && t < b.tig && !b.automatic && !done.has(`${b.id}-go`);
        return { prog: '40', display: flash ? { verb: '99', noun: '40', flash: true } : { verb: '06', noun: '40' } };
      }
    }
    if (t < T.PDI && done.has('pdi-p63')) {
      if (!done.has('pdi-n61')) return { prog: '63', display: { verb: '06', noun: '61', flash: true } };
      if (t >= T.PDI - 5 && !done.has('pdi-go')) return { prog: '63', display: { verb: '99', noun: '62', flash: true } };
      if (t >= T.PDI - 35 && t < T.PDI - 5) return { prog: '63', display: null };   // the display blanks before ignition
      return { prog: '63', display: { verb: '06', noun: '62' } };
    }
    if (phase.id === 'descent' && this.descent) {
      const prog = this.descent.state.prog;
      return { prog, display: { verb: '06', noun: prog === '63' ? '63' : prog === '64' ? '64' : '60' } };
    }
    if (phase.id === 'surface') {
      if (t >= T.LM_LIFTOFF - 900 && done.has('ascent-p12')) {
        const flash = t >= T.LM_LIFTOFF - 5 && !done.has('ascent-go');
        return { prog: '12', display: flash ? { verb: '99', noun: '74', flash: true } : { verb: '06', noun: '33' } };
      }
      if (!done.has('p68') && t < byId.p68.expires) return { prog: '66', display: { verb: '06', noun: '60' } };
      if (t < T.TOUCHDOWN + 1800) return { prog: '68', display: { verb: '06', noun: '43' } };
      return { prog: '00', display: null };
    }
    if (phase.id === 'lunarAscent') {
      if (t < T.LM_ORBIT + 120) return { prog: '12', display: { verb: '06', noun: '63' } };
      return { prog: '20', display: { verb: '16', noun: '54' } };
    }
    if (t >= T.ENTRY - 1500 && t < T.ENTRY - 300 && done.has('entry-p61')) return { prog: '61', display: { verb: '06', noun: '61' } };
    if (t >= T.ENTRY - 300 && t < T.ENTRY + 28) return { prog: '63', display: { verb: '06', noun: '64' } };
    if (t >= T.ENTRY + 28 && t < T.ENTRY + 260) return { prog: '64', display: { verb: '06', noun: '74' } };
    if (t >= T.ENTRY + 260 && t < T.ENTRY + 540) return { prog: '67', display: { verb: '06', noun: '66' } };
    if (t >= T.ENTRY + 540) return { prog: '67', display: { verb: '16', noun: '67' } };
    if (phase.id === 'ascent') return { prog: '11', display: { verb: '06', noun: '62' } };
    if (phase.id === 'prelaunch') return { prog: '02', display: null };
    return { prog: '00', display: null };
  }

  refresh() {
    const { prog, display } = this.programAndDisplay();
    this.dsky.setProgram(prog);
    this.dsky.programDisplay(display);
    const lm = phaseAt(this.t).craft === 'LM';
    const d = this.descent?.state;
    // Altitude and velocity lamps: the landing radar has no lock yet (or has lost it).
    this.dsky.setLamp('alt', Boolean(lm && d && !d.outcome && d.t < 285));
    this.dsky.setLamp('vel', Boolean(lm && d && !d.outcome && d.t < 285));
  }

  /** Register contents for a noun, or null when the mission has nothing to show for it. */
  nounValues(noun) {
    const t = this.t;
    const s = stateAt(t);
    const phase = s.phase;
    const hdot = () => ((stateAt(t + 0.5).altitudeKm - stateAt(t - 0.5).altitudeKm) * FPS);
    if (noun === '36') return clockRegisters(t);

    if (phase.craft === 'CM') {
      const burn = BURNS.find((b) => b.craft === 'CM' && t >= b.tig - 900 && t < b.tig + b.duration + 60);
      switch (noun) {
        case '62':
          if (s.body !== 'earth') return null;
          return [scaled(s.speedKms * FPS, 'XXXXX.'), scaled(hdot(), 'XXXXX.'), scaled(s.altitudeKm * NMI, 'XXXX.X')];
        case '44':
          if (t >= T.ORBIT && t < T.TLI_ON) return [scaled(103.6, 'XXXX.X'), scaled(101.4, 'XXXX.X'), minSec(-3599)];
          if (t >= T.LOI1_OFF && t < T.LOI2) return [scaled(169.7, 'XXXX.X'), scaled(60.0, 'XXXX.X'), minSec(-3599)];
          if (t >= T.LOI2 && t < T.TEI) return [scaled(65.7, 'XXXX.X'), scaled(53.8, 'XXXX.X'), minSec(-3599)];
          return null;
        case '83': {
          const f = Math.min(1, Math.max(0, (t - T.TLI_ON) / (T.TLI_OFF - T.TLI_ON)));
          return [scaled(10435 * f, 'XXXX.X'), scaled(0, 'XXXX.X'), scaled(0, 'XXXX.X')];
        }
        case '40': return burn ? burnRegisters(burn, t) : null;
        case '61': return [scaled(13.32, 'XXX.XX'), scaled(-169.15, 'XXX.XX'), '+00001'];
        case '64': return [scaled(s.gLoad, 'XXX.XX'), scaled(s.speedKms * FPS, 'XXXXX.'), scaled((2770 - s.downrangeKm) * NMI, 'XXXX.X')];
        case '74': return [scaled(rollCommand(t), 'XXX.XX'), scaled(s.speedKms * FPS, 'XXXXX.'), scaled(s.gLoad, 'XXX.XX')];
        case '66': return [scaled(rollCommand(t), 'XXX.XX'), scaled(1.2, 'XXXX.X'), scaled(Math.max(0, 2770 - s.downrangeKm) * NMI * 0.02, 'XXXX.X')];
        case '67': return [scaled(Math.max(0, 2770 - s.downrangeKm) * NMI, 'XXXX.X'), scaled(13.32, 'XXX.XX'), scaled(-169.15, 'XXX.XX')];
        default: return null;
      }
    }

    // Lunar module
    const d = phase.id === 'descent' || phase.id === 'surface' ? this.descent?.state : undefined;
    const feet = (m) => m / M_PER_FT;
    switch (noun) {
      case '40': {
        const burn = BURNS.find((b) => b.craft === 'LM' && t >= b.tig - 900 && t < b.tig + b.duration + 60);
        return burn ? burnRegisters(burn, t) : null;
      }
      case '44':
        if (t < T.DOI + 30) return [scaled(63.3, 'XXXX.X'), scaled(55.9, 'XXXX.X'), minSec(-3599)];
        if (t < T.PDI) return [scaled(57.2, 'XXXX.X'), scaled(8.5, 'XXXX.X'), minSec(-3599)];
        if (t >= T.LM_ORBIT && t < T.DOCKING) return [scaled(45.2, 'XXXX.X'), scaled(9.1, 'XXXX.X'), minSec(-3599)];
        return null;
      case '61': return t < T.PDI + HIGH_GATE ? [minSec(HIGH_GATE), minSec(t - T.PDI), scaled(0, 'XXXX.X')] : null;
      case '62': return t < T.PDI + 60 ? [scaled(5560, 'XXXX.X'), minSec(t - T.PDI), scaled(0, 'XXXX.X')] : null;
      case '63':
        if (d) return [scaled(feet(Math.hypot(d.vx, d.vz)), 'XXXX.X'), scaled(feet(d.vz), 'XXXX.X'), scaled(feet(d.h), 'XXXXX.')];
        if (phase.id === 'lunarAscent') {
          return [scaled(s.speedKms * FPS * Math.min(1, (t - T.LM_LIFTOFF) / 435), 'XXXX.X'),
            scaled((stateAt(t + 0.5).lmAltitudeKm - stateAt(t - 0.5).lmAltitudeKm) * FPS, 'XXXX.X'),
            scaled(s.lmAltitudeKm * FPS, 'XXXXX.')];
        }
        return null;
      case '64':
        if (!d) return null;
        // Seconds left in which the landing point can still be moved, and where to look for it in the window.
        return [`+${String(Math.min(99, Math.max(0, Math.round(615 - d.t)))).padStart(2, '0')} ${String(Math.round(35 + d.pitchDeg * 0.3)).padStart(2, '0')}`,
          scaled(feet(d.vz), 'XXXX.X'), scaled(feet(d.h), 'XXXXX.')];
      case '60':
        if (d) return [scaled(feet(d.vx), 'XXXX.X'), scaled(feet(d.vz), 'XXXX.X'), scaled(feet(d.h), 'XXXXX.')];
        return phase.id === 'surface' ? [scaled(0, 'XXXX.X'), scaled(0, 'XXXX.X'), scaled(0, 'XXXXX.')] : null;
      case '68':
        if (!d) return null;
        return [scaled(Math.hypot(d.x, d.h) / 1852, 'XXXX.X'), minSec(Math.max(0, HIGH_GATE - d.t)),
          scaled(d.t > 285 ? (this.radarAccepted ? -120 : -2900) : 0, 'XXXXX.')];
      case '43': return t >= T.TOUCHDOWN ? [scaled(0.67, 'XXX.XX'), scaled(23.47, 'XXX.XX'), scaled(0, 'XXXX.X')] : null;
      case '33': return clockRegisters(T.LM_LIFTOFF);
      case '74': return t < T.LM_LIFTOFF ? [minSec(t - T.LM_LIFTOFF), scaled(0, 'XXX.XX'), scaled(0, 'XXX.XX')] : null;
      case '54': {
        if (phase.id !== 'lunarAscent') return null;
        const range = (tt) => { const q = stateAt(tt); return Math.hypot(q.pos.x - q.lmPos.x, q.pos.y - q.lmPos.y); };
        return [scaled(range(t) * NMI, 'XXX.XX'), scaled((range(t + 0.5) - range(t - 0.5)) * FPS, 'XXXX.X'), scaled(0, 'XXX.XX')];
      }
      default: return null;
    }
  }
}

function burnRegisters(burn, t) {
  const f = Math.min(1, Math.max(0, (t - burn.tig) / burn.duration));
  const clock = t < burn.tig ? t - burn.tig : Math.max(0, burn.tig + burn.duration - t);
  return [minSec(clock), scaled(burn.dv * (1 - f), 'XXXX.X'), scaled(burn.dv * f, 'XXXX.X')];
}

/** The entry guidance rolls the capsule to steer its lift; a plausible command history. */
function rollCommand(t) {
  const dt = t - T.ENTRY;
  if (dt < 28) return 0;
  if (dt < 120) return 0;
  if (dt < 260) return 180 - 60 * Math.sin((dt - 120) / 45);
  return 55 * Math.sin((dt - 260) / 38);
}

export { byId as STEP_BY_ID };
