// Turns what the computer writes to its output channels into what a crewman
// sees on the DSKY.
//
// Channel 10 addresses fourteen latching relay rows: bits 15-12 pick the row,
// bit 11 is a sign (or spare) and bits 10-6 and 5-1 each hold one digit in a
// five-bit segment code. Row 12 switches status lamps instead of digits.

import { LAMP163 } from './agc.js';

const SEGMENT_CODE = { 0: ' ', 21: '0', 3: '1', 25: '2', 27: '3', 15: '4', 30: '5', 28: '6', 19: '7', 29: '8', 31: '9' };

export const LAMP_NAMES = Object.freeze([
  'uplinkActy', 'noAtt', 'stby', 'keyRel', 'oprErr', 'prioDisp', 'noDap',
  'temp', 'gimbalLock', 'prog', 'restart', 'tracker', 'alt', 'vel', 'compActy',
]);

/** @returns {DskySnapshot} a display with nothing lit */
export function blankSnapshot() {
  return {
    prog: '  ', verb: '  ', noun: '  ', r1: '      ', r2: '      ', r3: '      ',
    verbNounBlank: false, dark: false,
    lamps: Object.fromEntries(LAMP_NAMES.map((n) => [n, false])),
  };
}

/**
 * @typedef {object} DskySnapshot
 * @property {string} prog two characters, digits or spaces
 * @property {string} verb
 * @property {string} noun
 * @property {string} r1 sign (+, - or space) followed by five digits or spaces
 * @property {string} r2
 * @property {string} r3
 * @property {boolean} verbNounBlank verb and noun are in the dark part of their flash
 * @property {boolean} dark the whole electroluminescent panel is off (standby)
 * @property {Record<string, boolean>} lamps
 */

export class DskyState {
  constructor() {
    this.rows = new Uint16Array(16);
    this.channel11 = 0;
    this.lampWord = 0;
    /** Bumped on every change, so a view can skip redrawing. */
    this.version = 0;
  }

  /** Feed one channel write from the computer. */
  channelOut(channel, value) {
    if (channel === 0o10) {
      const row = (value >> 11) & 0o17;
      if (this.rows[row] === value) return;
      this.rows[row] = value;
    } else if (channel === 0o11) {
      if (this.channel11 === value) return;
      this.channel11 = value;
    } else if (channel === 0o163) {
      if (this.lampWord === value) return;
      this.lampWord = value;
    } else return;
    this.version++;
  }

  digit(row, left) {
    const code = left ? (this.rows[row] >> 5) & 0o37 : this.rows[row] & 0o37;
    return SEGMENT_CODE[code] ?? ' ';
  }

  sign(plusRow, minusRow) {
    const plus = this.rows[plusRow] & 0o2000, minus = this.rows[minusRow] & 0o2000;
    if (minus) return '-';
    return plus ? '+' : ' ';
  }

  /** True while the lamp is on, counting the lit part of a flashing lamp. */
  lit(name) {
    return this.snapshot().lamps[name];
  }

  /** @returns {DskySnapshot} */
  snapshot() {
    const d = (row, left) => this.digit(row, left);
    const lampRow = this.rows[12];
    const w = this.lampWord;
    return {
      prog: d(11, true) + d(11, false),
      verb: d(10, true) + d(10, false),
      noun: d(9, true) + d(9, false),
      r1: this.sign(7, 6) + d(8, false) + d(7, true) + d(7, false) + d(6, true) + d(6, false),
      r2: this.sign(5, 4) + d(5, true) + d(5, false) + d(4, true) + d(4, false) + d(3, true),
      r3: this.sign(2, 1) + d(3, false) + d(2, true) + d(2, false) + d(1, true) + d(1, false),
      verbNounBlank: Boolean(w & LAMP163.VN_FLASH),
      dark: Boolean(w & LAMP163.EL_OFF),
      lamps: {
        uplinkActy: Boolean(this.channel11 & 0o4),
        noAtt: Boolean(lampRow & 0o10),
        stby: Boolean(w & LAMP163.STBY),
        keyRel: Boolean(w & LAMP163.KEY_REL),
        oprErr: Boolean(w & LAMP163.OPR_ERR),
        prioDisp: Boolean(lampRow & 0o1),
        noDap: Boolean(lampRow & 0o2),
        temp: Boolean(w & LAMP163.TEMP),
        gimbalLock: Boolean(lampRow & 0o40),
        prog: Boolean(lampRow & 0o400),
        restart: Boolean(w & LAMP163.RESTART),
        tracker: Boolean(lampRow & 0o200),
        alt: Boolean(lampRow & 0o20),
        vel: Boolean(lampRow & 0o4),
        compActy: Boolean(this.channel11 & 0o2),
      },
    };
  }
}
