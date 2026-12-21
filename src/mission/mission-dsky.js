// The DSKY as driven by the mission replay instead of the flight software.
//
// It reproduces the crew-facing behaviour of the keyboard and display program
// ("Pinball"): verb and noun entry, monitor and display verbs, program change,
// proceed, key release, error reset and the lamp test. What the registers show
// comes from the mission model through `nounValues`.

import { blankSnapshot, LAMP_NAMES } from '../agc/dsky-decode.js';
import { octal } from './format.js';

const FLASH_PERIOD = 1.28;      // seconds, dark for the first quarter
const LAMP_TEST_SECONDS = 5;
const DISPLAY_VERBS = new Set(['05', '06', '16']);

export class MissionDsky {
  constructor() {
    /** (noun) => three register strings, or null if the mission has no such data right now. */
    this.nounValues = () => null;
    /** ({type:'program',prog} | {type:'proceed'} | {type:'verb',verb,noun}) => true if the mission accepted it. */
    this.onCommand = () => false;
    /** Told what the crew just did: 'V16N36', 'V35', 'P63', 'PRO', 'RSET' or 'KEYREL'. */
    this.onInput = () => {};
    this.now = 0;
    this.prog = '  ';
    this.program = null;        // display the running program asks for: {verb, noun, flash}
    this.crew = null;           // display the crew has called up: {verb, noun}
    this.entry = null;          // 'verb' | 'noun' | 'program' while digits are being keyed
    this.verbDigits = '';
    this.nounDigits = '';
    this.lastNoun = '';
    this.alarms = [0, 0, 0];    // first, second and most recent alarm, like FAILREG
    this.lamps = Object.fromEntries(LAMP_NAMES.map((n) => [n, false]));
    this.lampTestUntil = -1;
    this.activityUntil = -1;
    this.keyRelWanted = false;
  }

  /** Advance the model's clock (seconds); drives flashing and the lamp test. */
  tick(now) { this.now = now; }

  setProgram(prog) { this.prog = prog; }

  /** What the running program wants on the display, or null for nothing. */
  programDisplay(display) {
    const changed = JSON.stringify(display) !== JSON.stringify(this.program);
    this.program = display;
    if (changed && (this.crew || this.entry)) this.keyRelWanted = Boolean(display);
    if (changed) this.busy();
  }

  alarm(code) {
    if (!this.alarms[0]) this.alarms[0] = code;
    else if (!this.alarms[1]) this.alarms[1] = code;
    this.alarms[2] = code;
    this.lamps.prog = true;
  }

  setLamp(name, on) { this.lamps[name] = on; }

  busy(seconds = 0.35) { this.activityUntil = this.now + seconds; }

  /** One key going down. `key` is the legend on the key cap. */
  press(key) {
    this.busy(0.15);
    if (/^[0-9]$/.test(key)) return this.digit(key);
    switch (key) {
      case 'VERB':
        this.entry = 'verb';
        this.verbDigits = '';
        break;
      case 'NOUN':
        this.entry = 'noun';
        this.nounDigits = '';
        break;
      case 'CLR':
        if (this.entry === 'verb') this.verbDigits = '';
        else if (this.entry) this.nounDigits = '';
        break;
      case 'ENTR': this.enter(); break;
      case 'PRO':
        if (!this.onCommand({ type: 'proceed' })) this.lamps.oprErr = true;
        this.onInput('PRO');
        break;
      case 'KEY REL':
        this.entry = null;
        this.crew = null;
        this.keyRelWanted = false;
        this.onInput('KEYREL');
        break;
      case 'RSET':
        this.lamps.oprErr = false;
        this.lamps.prog = false;
        this.lamps.restart = false;
        this.onInput('RSET');
        break;
      default:
        this.lamps.oprErr = true;   // a sign key outside a data load
    }
    return undefined;
  }

  digit(d) {
    if (this.entry === 'verb' && this.verbDigits.length < 2) this.verbDigits += d;
    else if ((this.entry === 'noun' || this.entry === 'program') && this.nounDigits.length < 2) this.nounDigits += d;
    else if (!this.entry) this.lamps.oprErr = true;
  }

  enter() {
    if (this.entry === 'program') {
      const prog = this.nounDigits;
      this.entry = null;
      this.crew = null;
      if (prog.length !== 2 || !this.onCommand({ type: 'program', prog })) this.lamps.oprErr = true;
      else this.onInput(`P${prog}`);
      return;
    }
    if (!this.entry) return;
    const verb = this.verbDigits.padStart(2, '0');
    const noun = this.nounDigits ? this.nounDigits.padStart(2, '0') : this.lastNoun;
    this.entry = null;
    this.busy();

    if (verb === '37') {
      this.entry = 'program';
      this.nounDigits = '';
    } else if (verb === '35') {
      this.lampTestUntil = this.now + LAMP_TEST_SECONDS;
      this.crew = null;
    } else if (verb === '34') {
      this.crew = null;
    } else if (verb === '33') {
      if (!this.onCommand({ type: 'proceed' })) this.lamps.oprErr = true;
    } else if (DISPLAY_VERBS.has(verb)) {
      if (this.valuesFor(noun)) {
        this.crew = { verb, noun };
        this.lastNoun = noun;
      } else this.lamps.oprErr = true;
    } else {
      const result = this.onCommand({ type: 'verb', verb, noun });
      if (!result) this.lamps.oprErr = true;
      else if (typeof result === 'object') this.crew = result;   // e.g. V82 answers with V16N44
      else this.crew = null;
    }
    if (!this.lamps.oprErr) this.onInput(DISPLAY_VERBS.has(verb) ? `V${verb}N${noun}` : `V${verb}`);
  }

  valuesFor(noun) {
    if (noun === '09') return this.alarms.map(octal);
    return this.nounValues(noun);
  }

  /** @returns {import('../agc/dsky-decode.js').DskySnapshot} */
  snapshot() {
    const s = blankSnapshot();
    const flashDark = (this.now % FLASH_PERIOD) < FLASH_PERIOD / 4;
    if (this.now < this.lampTestUntil) {
      for (const name of LAMP_NAMES) s.lamps[name] = name !== 'compActy' && name !== 'prioDisp' && name !== 'noDap';
      s.lamps.oprErr = s.lamps.keyRel = !flashDark;
      return { ...s, prog: '88', verb: '88', noun: '88', r1: '+88888', r2: '+88888', r3: '+88888', verbNounBlank: flashDark };
    }

    s.prog = this.prog;
    Object.assign(s.lamps, this.lamps);
    s.lamps.compActy = this.now < this.activityUntil;
    let shown = null, flash = false;

    if (this.entry) {
      const base = this.crew ?? this.program;
      s.verb = this.entry === 'verb' ? this.verbDigits.padEnd(2) : (this.verbDigits || base?.verb || '').padEnd(2);
      s.noun = this.entry === 'verb' ? (base?.noun ?? '  ') : this.nounDigits.padEnd(2);
      if (this.entry === 'program') {
        s.verb = '37';
        flash = true;
      }
    } else {
      shown = this.crew ?? this.program;
      if (shown) {
        s.verb = shown.verb;
        s.noun = shown.noun;
        flash = Boolean(shown.flash) && !this.crew;
        const values = this.valuesFor(shown.noun);
        if (values) [s.r1, s.r2, s.r3] = values.map((v) => (v ?? '').padEnd(6));
      }
    }
    s.verbNounBlank = flash && flashDark;
    s.lamps.keyRel = this.keyRelWanted && !flashDark;
    s.lamps.oprErr = this.lamps.oprErr && !flashDark;
    return s;
  }
}
