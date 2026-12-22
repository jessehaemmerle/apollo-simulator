// Apollo Guidance Computer (Block II) emulator.
//
// The instruction, counter, interrupt and alarm semantics follow the Virtual
// AGC project's reference emulator, yaAGC/agc_engine.c by Ronald S. Burkey and
// contributors (GPL-2.0-or-later, https://github.com/virtualagc/virtualagc).
// This file is a JavaScript re-implementation of that behaviour.
//
// One call to cycle() is one machine cycle time (MCT) of 12/1.024 MHz, about
// 11.72 microseconds. Words are 15 bits in ones-complement; A, L and Q carry
// a 16th bit so that an overflow can be seen and corrected.

import { NUM_BANKS, BANK_SIZE } from './rope.js';

export const MCT_PER_SECOND = 1024000 / 12;

// Central registers (addresses in unswitched erasable memory).
export const REG = Object.freeze({
  A: 0o0, L: 0o1, Q: 0o2, EB: 0o3, FB: 0o4, Z: 0o5, BB: 0o6, ZERO: 0o7,
  ARUPT: 0o10, LRUPT: 0o11, QRUPT: 0o12, ZRUPT: 0o15, BBRUPT: 0o16, BRUPT: 0o17,
  CYR: 0o20, SR: 0o21, CYL: 0o22, EDOP: 0o23,
  TIME2: 0o24, TIME1: 0o25, TIME3: 0o26, TIME4: 0o27, TIME5: 0o30, TIME6: 0o31,
  CDUX: 0o32, CDUY: 0o33, CDUZ: 0o34, OPTY: 0o35, OPTX: 0o36,
  PIPAX: 0o37, PIPAY: 0o40, PIPAZ: 0o41, INLINK: 0o45,
});

// Interrupt numbers; the vector is 4000 + 4 * number.
export const RUPT = Object.freeze({
  T6: 1, T5: 2, T3: 3, T4: 4, KEY1: 5, KEY2: 6, UPLINK: 7, DOWNLINK: 8, RADAR: 9, HAND: 10,
});

// Bits of the lamp word this emulator reports on pseudo-channel 163: the DSKY
// lamps that the computer hardware, not the software, switches.
export const LAMP163 = Object.freeze({
  AGC_WARN: 0o1, TEMP: 0o10, KEY_REL: 0o20, VN_FLASH: 0o40, OPR_ERR: 0o100,
  RESTART: 0o200, STBY: 0o400, EL_OFF: 0o1000,
});

const REG16 = 3; // registers below this address are 16 bits wide
const P0 = 0, M0 = 0o77777, P1 = 1, M1 = 0o77776;
const ERASABLE_WORDS = 8 * 256;
const FIXED_BASE = ERASABLE_WORDS;
const CH_SCALER2 = 0o3, CH_SCALER1 = 0o4;
const CH77_TC_TRAP = 0o4, CH77_RUPT_LOCK = 0o10, CH77_NIGHT_WATCHMAN = 0o20;
const WARNING_FILTER_INCREMENT = 15000, WARNING_FILTER_DECREMENT = 15;
const WARNING_FILTER_MAX = 140000, WARNING_FILTER_THRESHOLD = 20000;
const DSKY_FLASH_TICKS = 81920, DSKY_FLASH_PERIOD = 4;
const RNRAD = 0o46, ALTM = 0o60;
// Hand controller counters (ERASABLE_ASSIGNMENTS: Q-RHCCTR EQUALS 42, P-RHCCTR EQUALS 43, R-RHCCTR EQUALS 44).
const Q_RHCCTR = 0o42, P_RHCCTR = 0o43, R_RHCCTR = 0o44;

/** Output counters: a count the program loads, sent out as a pulse train (addresses in erasable). */
export const OUT_COUNTER = Object.freeze({ GYROCTR: 0o47, CDUXCMD: 0o50, CDUYCMD: 0o51, CDUZCMD: 0o52, THRUST: 0o55 });
// [counter, channel 14 bit that enables its pulse train] (INPUT_OUTPUT_CHANNEL_BIT_DESCRIPTIONS, channel 14).
const OUT_DRIVES = [
  [OUT_COUNTER.GYROCTR, 0o1000], [OUT_COUNTER.CDUXCMD, 0o40000], [OUT_COUNTER.CDUYCMD, 0o20000],
  [OUT_COUNTER.CDUZCMD, 0o10000], [OUT_COUNTER.THRUST, 0o10],
];
const CH14_OUT_DRIVES = OUT_DRIVES.reduce((mask, [, bit]) => mask | bit, 0);
const CH14_ALTM = 0o4, CH14_ALTM_RATE = 0o2;
const CH13_RHC_ENABLE = 0o200, CH13_RHC_START = 0o400;

// Extra machine cycles per instruction, indexed by the top five opcode bits.
const BASIC_TIMING = [0, 0, 0, 0, 1, 0, 0, 0, 2, 1, 1, 1, 1, 1, 1, 1,
  1, 1, 1, 1, 1, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1];
const EXTRA_TIMING = [1, 1, 1, 1, 5, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2,
  2, 2, 2, 2, 1, 1, 1, 1, 1, 0, 0, 0, 2, 2, 2, 2];

/** Move the overflow bit of a 16-bit register value down into a 15-bit word. */
export function overflowCorrected(value) {
  return (value & 0o37777) | ((value >> 1) & 0o40000);
}

/** Widen a 15-bit word to the 16-bit register format by copying its sign. */
export function signExtend(word) {
  return (word & 0o77777) | ((word << 1) & 0o100000);
}

/** Ones-complement addition of two 16-bit values with end-around carry. */
export function addSP16(a, b) {
  let sum = a + b;
  if (sum & 0o200000) sum = (sum + 1) & 0o177777;
  return sum;
}

/** +1, -1 or +0 (as 15-bit words) for a 16-bit value with or without overflow. */
function valueOverflowed(value) {
  switch (value & 0o140000) {
    case 0o040000: return P1;
    case 0o100000: return M1;
    default: return P0;
  }
}

const absSP = (v) => (v & 0o40000 ? 0o77777 & ~v : v);
const negateSP = (v) => 0o77777 & ~v;
const agc2cpu = (v) => (v & 0o40000 ? -(0o37777 & ~v) : 0o37777 & v);
const cpu2agc = (v) => (v < 0 ? 0o77777 & ~(-v) : 0o77777 & v);
const agc2cpu2 = (v) => (v & 0o2000000000 ? -(0o1777777777 & ~v) : 0o1777777777 & v);
const cpu2agc2 = (v) => (v < 0 ? 0o3777777777 & ~(0o1777777777 & -v) : 0o1777777777 & v);

function dabs(v) {
  if (v & 0o40000) v = 0o37777 & ~v;
  return v > 1 ? v - 1 : P0;
}

function odabs(v) {
  if (v & 0o100000) v = 0o177777 & ~v;
  return v > 1 ? v - 1 : P0;
}

export class AGC {
  /** @param {Uint16Array[]} rope 36 banks of 1024 fixed-memory words */
  constructor(rope) {
    if (rope.length !== NUM_BANKS) throw new Error(`Rope has ${rope.length} banks, expected ${NUM_BANKS}`);
    this.rope = rope;
    /** Called for every channel the computer writes: (channel, value). */
    this.onChannel = null;
    /**
     * Called for every pulse an output counter sends to the spacecraft: (register, +1 | -1).
     * While it is set, GYROCTR, CDUXCMD..CDUZCMD and THRUST count down at 3200 pulses a second
     * whenever their channel 14 bit enables them, as the hardware's DINC sequence did.
     */
    this.onCounterOut = null;
    /** Called when the altitude meter word is shifted out: (word, isRate). */
    this.onAltitudeMeter = null;
    /**
     * Called when a radar read cycle ends, with channel 13 bits 3-1 (the radar selection).
     * The word it returns is strobed into RNRAD before RADARUPT; undefined leaves RNRAD alone.
     */
    this.onRadarRead = null;
    /**
     * Called when the program starts a hand controller read (channel 13 bits 8 and 9).
     * Returns the counts for [P-RHCCTR, Q-RHCCTR, R-RHCCTR] as signed integers, or undefined.
     */
    this.onRhcRead = null;
    this.mem = new Uint16Array(ERASABLE_WORDS + 40 * BANK_SIZE);
    this.channels = new Uint16Array(0o1000);
    this.interruptRequests = new Uint8Array(11);
    this.reset();
  }

  /** Power-on state. Erasable memory is cleared, as after a long power loss. */
  reset() {
    this.rope.forEach((bank, b) => this.mem.set(bank, FIXED_BASE + b * BANK_SIZE));
    this.mem.fill(0, 0, ERASABLE_WORDS);
    this.channels.fill(0);
    this.channels[0o30] = 0o37777;
    this.channels[0o31] = 0o77777;
    this.channels[0o32] = 0o77777;
    this.channels[0o33] = 0o77777;
    this.mem[REG.Z] = 0o4000;
    this.interruptRequests.fill(0);
    this.cycleCounter = 0;
    this.extraCode = false;
    this.allowInterrupt = true;
    this.inIsr = false;
    this.pendFlag = false;
    this.pendDelay = 0;
    this.extraDelay = 0;
    this.outputChannel7 = 0;
    this.indexValue = 0;
    this.substituteInstruction = false;
    this.downruptTimeValid = true;
    this.downruptTime = 0;
    this.downlink = 0;
    this.nightWatchman = false;
    this.nightWatchmanTripped = false;
    this.ruptLock = false;
    this.noRupt = false;
    this.tcTrap = false;
    this.noTC = false;
    this.warningFilter = 0;
    this.generatedWarning = false;
    this.restartLight = false;
    this.standby = false;
    this.sbyPressed = false;
    this.sbyStillPressed = false;
    this.nextZ = 0;
    this.scalerCounter = 0;
    this.dskyTimer = 0;
    this.dskyFlash = 0;
    this.lampWord = 0;
    this.tookBZF = false;
    this.tookBZMF = false;
    this.trap31A = false;
    this.trap31B = false;
    this.trap32 = false;
    this.radarGateCounter = 0;
    /** Hardware restarts (GOJAM) since reset: night watchman, rupt lock, TC trap. */
    this.restarts = 0;
    /** Why the last hardware restart happened, for display. */
    this.lastAlarm = '';
    this.pendingCounterPulses = [];
  }

  /**
   * Resume from a saved state of the yaAGC engine, such as the `agc` object of a pad load built by
   * tools/build-padload.mjs. Everything the state does not mention is as after reset().
   * Channels 10, 11 and 163 are replayed to onChannel so that an attached DSKY shows the saved display.
   * @param {object} state erasable (2048 words), channels (keyed by octal number), channel10 (the
   *   sixteen relay rows), interruptRequests, flags, nextZ, scalerCounter, cycleCounter,
   *   outputChannel7, indexValue, radarGateCounter, lampWord, warningFilter
   */
  restore(state) {
    this.reset();
    this.mem.set(state.erasable.slice(0, ERASABLE_WORDS));
    for (const [channel, value] of Object.entries(state.channels)) this.channels[parseInt(channel, 8)] = value;
    const f = state.flags ?? {};
    this.extraCode = Boolean(f.extraCode);
    this.allowInterrupt = f.allowInterrupt ?? true;
    this.inIsr = Boolean(f.inIsr);
    this.substituteInstruction = Boolean(f.substituteInstruction);
    this.pendFlag = Boolean(f.pendFlag);
    this.pendDelay = f.pendDelay ?? 0;
    this.extraDelay = f.extraDelay ?? 0;
    this.nightWatchman = Boolean(f.nightWatchman);
    this.nightWatchmanTripped = Boolean(f.nightWatchmanTripped);
    this.ruptLock = Boolean(f.ruptLock);
    this.noRupt = Boolean(f.noRupt);
    this.tcTrap = Boolean(f.tcTrap);
    this.noTC = Boolean(f.noTC);
    this.standby = Boolean(f.standby);
    this.sbyPressed = Boolean(f.sbyPressed);
    this.sbyStillPressed = Boolean(f.sbyStillPressed);
    this.generatedWarning = Boolean(f.generatedWarning);
    this.tookBZF = Boolean(f.tookBZF);
    this.tookBZMF = Boolean(f.tookBZMF);
    this.trap31A = Boolean(f.trap31A);
    this.trap31B = Boolean(f.trap31B);
    this.trap32 = Boolean(f.trap32);
    this.nextZ = state.nextZ ?? 0;
    this.scalerCounter = state.scalerCounter ?? 0;
    // Cycle 0 is the power-on cycle that lights RESTART; a resumed computer is past it.
    this.cycleCounter = Math.max(1, state.cycleCounter ?? 1);
    this.outputChannel7 = state.outputChannel7 ?? 0;
    this.indexValue = state.indexValue ?? 0;
    this.radarGateCounter = state.radarGateCounter ?? 0;
    this.warningFilter = state.warningFilter ?? 0;
    this.lampWord = state.lampWord ?? 0;
    (state.interruptRequests ?? []).forEach((requested, i) => {
      if (i >= 1 && i < this.interruptRequests.length) this.interruptRequests[i] = requested ? 1 : 0;
    });
    // The telemetry system asks for the next downlink word fifty times a second. The saved state
    // was taken between two such requests, so the next one is due within 20 ms.
    this.downruptTimeValid = true;
    this.downruptTime = this.cycleCounter + Math.floor(MCT_PER_SECOND / 50);
    for (const row of state.channel10 ?? []) if (row) this.emit(0o10, row);
    this.emit(0o11, this.channels[0o11]);
    this.emit(0o163, this.lampWord);
  }

  get A() { return this.mem[REG.A]; }
  get Z() { return this.mem[REG.Z]; }
  /** True while a multi-cycle instruction or counter update is still in progress. */
  get busy() { return this.pendFlag || this.extraDelay > 0; }

  /** Read a word through the current bank registers. */
  peek(address12) { return this.mem[this.find(address12)]; }

  /** Write an erasable word directly, bypassing the editing registers. */
  poke(address12, value) {
    const i = this.find(address12);
    if (i < ERASABLE_WORDS) this.mem[i] = value & (i < REG16 ? 0o177777 : 0o77777);
  }

  /** Read or write a word of erasable memory by bank (0..7) and offset (0..255). */
  peekErasable(bank, offset) { return this.mem[bank * 256 + offset]; }
  pokeErasable(bank, offset, value) { this.mem[bank * 256 + offset] = value & 0o77777; }

  /** The fixed bank (0..43 octal) and offset the program counter points into, or null in erasable. */
  get location() {
    const i = this.find(this.mem[REG.Z] & 0o7777, true);
    if (i < FIXED_BASE) return null;
    return { bank: (i - FIXED_BASE) >> 10, offset: (i - FIXED_BASE) & 0o1777 };
  }

  run(cycles) {
    for (let i = 0; i < cycles; i++) this.cycle();
  }

  // ---- inputs from the outside world -------------------------------------

  /** A DSKY key other than PRO: its 5-bit code goes to channel 15 and raises KEYRUPT1. */
  pressKey(code) {
    this.writeInput(0o15, code & 0o37);
    this.interruptRequests[RUPT.KEY1] = 1;
  }

  /** The PRO key is wired to channel 32 bit 14, active low. */
  setProceed(down) {
    const v = this.channels[0o32];
    this.writeInput(0o32, down ? v & ~0o20000 : v | 0o20000);
  }

  /** One uplinked word, as from the ground: goes to INLINK and raises UPRUPT. */
  uplink(word) {
    this.mem[REG.INLINK] = word & 0o77777;
    this.interruptRequests[RUPT.UPLINK] = 1;
  }

  /** Set an input channel from outside the computer. */
  writeInput(channel, value) {
    value &= 0o77777;
    if (channel === REG.L || channel === REG.Q) this.mem[channel] = value;
    if (channel === 0o10) return;
    if ((channel === 0o15 || channel === 0o16) && value === 0o22) this.restartLight = false;
    else if (channel === 0o33) value = (this.channels[0o33] & 0o76000) | (value & 0o1777);
    this.channels[channel] = value;
  }

  /**
   * Queue a pulse for one of the counter registers (CDUs, PIPAs, ...).
   * @param {number} register counter address, e.g. REG.CDUX
   * @param {'PINC'|'MINC'|'PCDU'|'MCDU'} kind
   */
  counterPulse(register, kind) {
    this.pendingCounterPulses.push(register, kind);
  }

  // ---- memory ------------------------------------------------------------

  /** Index into this.mem for a 12-bit address under the current bank registers. */
  find(address12, quiet = false) {
    address12 &= 0o7777;
    if (address12 === 0o67 && !quiet) this.nightWatchman = false; // NEWJOB was looked at
    if (address12 < 0o1400) return address12;
    if (address12 < 0o2000) return ((this.mem[REG.EB] >> 8) & 7) * 256 + (address12 & 0o377);
    let bank;
    if (address12 < 0o4000) {
      bank = (this.mem[REG.FB] >> 10) & 0o37;
      if ((bank & 0o30) === 0o30 && (this.outputChannel7 & 0o100)) bank += 0o10;
    } else if (address12 < 0o6000) bank = 2;
    else bank = 3;
    return FIXED_BASE + bank * BANK_SIZE + (address12 & 0o1777);
  }

  /** Store to erasable memory, applying the editing registers. Fixed memory ignores writes. */
  assign(index, value) {
    if (index < 0 || index >= ERASABLE_WORDS) return;
    if (index < 256) {
      switch (index) {
        case REG.Z: this.nextZ = value; break;
        case REG.CYR:
          value &= 0o77777;
          value = value & 1 ? (value >> 1) | 0o40000 : value >> 1;
          break;
        case REG.SR:
          value &= 0o77777;
          value = value & 0o40000 ? (value >> 1) | 0o40000 : value >> 1;
          break;
        case REG.CYL:
          value &= 0o77777;
          value = value & 0o40000 ? (value << 1) + 1 : value << 1;
          break;
        case REG.EDOP:
          value = (value >> 7) & 0o177;
          break;
        case REG.ZERO: value = P0; break;
        default: break;
      }
      this.mem[index] = index >= REG16 ? value & 0o77777 : value & 0o177777;
    } else this.mem[index] = value & 0o77777;
  }

  // ---- input/output channels --------------------------------------------

  readIO(channel) {
    if (channel === REG.L || channel === REG.Q) return this.mem[channel];
    return this.channels[channel];
  }

  emit(channel, value) {
    if (channel === 7) {
      this.channels[7] = this.outputChannel7 = value & 0o160;
      return;
    }
    if (this.onChannel) this.onChannel(channel, value);
  }

  /** A channel write made by the program itself. */
  cpuWriteIO(channel, value) {
    if (channel === 0o13) {
      if (value & 0o4000) this.trap31A = true;
      if (value & 0o10000) this.trap31B = true;
      if (value & 0o20000) this.trap32 = true;
      value &= 0o43777;
    }
    if (channel === 0o33) {
      // Writing channel 33 resets its latched input bits 11-15.
      this.channels[0o33] |= 0o76000;
      if (this.warningFilter > WARNING_FILTER_THRESHOLD) this.channels[0o33] &= 0o57777;
      value = this.channels[0o33];
    } else if (channel === 0o77) {
      value = this.nightWatchmanTripped ? CH77_NIGHT_WATCHMAN : 0;
    } else if (channel === 0o11 && (value & 0o1000)) {
      this.restartLight = false;
    }
    this.writeInput(channel, value);
    if (channel === 0o10) this.channels[0o10] = value & 0o77777;
    if (channel === 0o13 && this.onRhcRead && (value & CH13_RHC_ENABLE) && (value & CH13_RHC_START)) this.readHandController();
    this.emit(channel, value & 0o77777);
    if (channel === 0o34) this.downlink |= 1;
    else if (channel === 0o35) this.downlink |= 2;
    if (this.downlink === 3) {
      this.downruptTimeValid = true;
      this.downruptTime = this.cycleCounter + Math.floor(MCT_PER_SECOND / 50);
      this.downlink = 0;
    }
  }

  // ---- counters ----------------------------------------------------------

  /** Ones-complement increment of a counter; returns true on overflow. */
  pinc(reg) {
    let i = this.mem[reg];
    if (i === 0o37777) {
      this.mem[reg] = P0;
      return true;
    }
    i = (i + 1) & 0o77777;
    if (i === P0) i++; // -0 steps to +1
    this.mem[reg] = i;
    return false;
  }

  minc(reg) {
    let i = this.mem[reg];
    if (i === 0o40000) {
      this.mem[reg] = M0;
      return true;
    }
    i = (i - 1) & 0o77777;
    if (i === M0) i--; // +0 steps to -1
    this.mem[reg] = i;
    return false;
  }

  /** Twos-complement increment and decrement, as used by the CDU angle counters. */
  pcdu(reg) { this.mem[reg] = (this.mem[reg] + 1) & 0o77777; }
  mcdu(reg) { this.mem[reg] = (this.mem[reg] - 1) & 0o77777; }

  /** Count a register towards zero; returns true once it is there. */
  dinc(reg) {
    const i = this.mem[reg];
    if (i === P0 || i === M0) return true;
    const step = i & 0o40000 ? P1 : signExtend(M1);
    this.mem[reg] = addSP16(signExtend(i), step) & 0o77777;
    return false;
  }

  /** INCR and AUG on a timer register overflow exactly as the hardware count would. */
  timerOverflow(address10, sum) {
    if (valueOverflowed(sum) === P0) return;
    if (address10 === REG.TIME1) this.pinc(REG.TIME2);
    else if (address10 === REG.TIME5) this.interruptRequests[RUPT.T5] = 1;
    else if (address10 === REG.TIME3) this.interruptRequests[RUPT.T3] = 1;
    else if (address10 === REG.TIME4) this.interruptRequests[RUPT.T4] = 1;
  }

  // ---- output counters and strobed inputs -------------------------------

  /**
   * One 3200 Hz step of the output pulse trains. An enabled counter moves one count towards zero
   * and sends one pulse (DINC); at zero it drops its own enable bit in channel 14 (ZOUT).
   */
  driveOutputCounters() {
    const ch = this.channels;
    for (const [reg, bit] of OUT_DRIVES) {
      if (!(ch[0o14] & bit)) continue;
      const count = this.mem[reg];
      if (this.dinc(reg)) ch[0o14] &= ~bit;
      else {
        this.extraDelay++;
        this.onCounterOut(reg, count & 0o40000 ? -1 : 1);
      }
    }
  }

  /** The hand controller's three axes are counted into their registers in one burst. */
  readHandController() {
    const counts = this.onRhcRead();
    if (!counts) return;
    [P_RHCCTR, Q_RHCCTR, R_RHCCTR].forEach((reg, i) => { this.mem[reg] = cpu2agc(Math.trunc(counts[i])); });
  }

  // ---- hardware-driven DSKY lamps ---------------------------------------

  updateLamps() {
    let w = this.lampWord & ~(LAMP163.KEY_REL | LAMP163.VN_FLASH | LAMP163.OPR_ERR | LAMP163.RESTART
      | LAMP163.STBY | LAMP163.AGC_WARN | LAMP163.TEMP);
    const ch11 = this.channels[0o11];
    if (this.channels[0o13] & 0o1000) w |= LAMP163.RESTART | LAMP163.STBY; // lamp test
    if (this.standby) w |= LAMP163.STBY;
    if (this.restartLight) w |= LAMP163.RESTART;
    if ((ch11 & 0o10) || (this.channels[0o30] & 0o40000)) w |= LAMP163.TEMP;
    if (ch11 & 0o20) w |= LAMP163.KEY_REL;
    if (ch11 & 0o100) w |= LAMP163.OPR_ERR;
    if (this.warningFilter > WARNING_FILTER_THRESHOLD) {
      w |= LAMP163.AGC_WARN;
      this.channels[0o33] &= 0o57777;
    }
    while (this.dskyTimer >= DSKY_FLASH_TICKS) {
      this.dskyTimer -= DSKY_FLASH_TICKS;
      this.dskyFlash = (this.dskyFlash + 1) % DSKY_FLASH_PERIOD;
    }
    // Flashing lamps have a 1.28 s period and are dark for a quarter of it.
    if (!this.standby && this.dskyFlash === 0) {
      if (ch11 & 0o40) w |= LAMP163.VN_FLASH;
      w &= ~(LAMP163.KEY_REL | LAMP163.OPR_ERR);
    }
    if (w !== this.lampWord) {
      this.lampWord = w;
      this.emit(0o163, w);
    }
  }

  // ---- restart -----------------------------------------------------------

  /** GOJAM: the hardware restart that every alarm forces. */
  gojam(reason) {
    this.restarts++;
    this.lastAlarm = reason;
    this.extraDelay += 2;
    this.mem[REG.Q] = this.mem[REG.Z];
    this.mem[REG.Z] = 0o4000;
    this.inIsr = false;
    this.allowInterrupt = true;
    this.trap31A = this.trap31B = this.trap32 = false;
    this.interruptRequests.fill(0);
    for (const ch of [0o5, 0o6, 0o10, 0o11, 0o12, 0o13, 0o14]) this.cpuWriteIO(ch, 0);
    this.channels[0o33] |= 0o2000;
    this.cpuWriteIO(0o34, 0);
    this.cpuWriteIO(0o35, 0);
    this.downruptTimeValid = false;
    this.indexValue = P0;
    this.extraCode = false;
    this.substituteInstruction = false;
    this.pendFlag = false;
    this.pendDelay = 0;
    this.tookBZF = this.tookBZMF = false;
    if (!this.standby) {
      this.restartLight = true;
      this.generatedWarning = true;
    }
  }

  // ---- the scaler: timers and alarm watchdogs ----------------------------

  /** Runs 3200 times a second of machine time. Returns true if it used up the cycle. */
  scalerTick() {
    const ch = this.channels;
    let alarm = '';
    ch[CH_SCALER1]++;
    if (ch[CH_SCALER1] === 0o40000) {
      ch[CH_SCALER1] = 0;
      ch[CH_SCALER2] = (ch[CH_SCALER2] + 1) & 0o37777;
    }
    const s = ch[CH_SCALER1];

    if ((s & 0o7777) === 0o4000) {
      if (!this.standby) this.nightWatchman = true;
      if (this.sbyPressed && ((ch[0o13] & 0o2000) || this.standby)) {
        if (!this.standby) {
          this.standby = true;
          this.sbyStillPressed = true;
          alarm = 'standby';
          this.lampWord |= LAMP163.STBY | LAMP163.EL_OFF;
          this.emit(0o163, this.lampWord);
        } else if (!this.sbyStillPressed) {
          this.standby = false;
          this.lampWord &= ~(LAMP163.STBY | LAMP163.EL_OFF);
          this.emit(0o163, this.lampWord);
        }
      }
    } else if ((s & 0o7777) === 0) {
      if (!(ch[0o32] & 0o20000)) this.sbyPressed = true;
      if (!this.standby && this.nightWatchman) {
        alarm = 'night watchman';
        ch[0o77] |= CH77_NIGHT_WATCHMAN;
        this.nightWatchmanTripped = true;
      } else this.nightWatchmanTripped = false;
    } else if ((s & 0o7) === 0) {
      if ((s & 0o777) === 0o400 && (this.generatedWarning || (ch[0o13] & 0o1000))) {
        this.generatedWarning = false;
        this.warningFilter = Math.min(this.warningFilter + WARNING_FILTER_INCREMENT, WARNING_FILTER_MAX);
      } else this.warningFilter = Math.max(this.warningFilter - WARNING_FILTER_DECREMENT, 0);
    }

    if (!this.standby) {
      if ((s & 0o777) === 0o400) {
        this.ruptLock = true;
        this.noRupt = true;
      } else if ((this.ruptLock || this.noRupt) && (s & 0o777) === 0o300) {
        alarm = this.ruptLock ? 'rupt lock' : 'no rupt';
        ch[0o77] |= CH77_RUPT_LOCK;
      }
      if ((s & 0o37) === 0o20) {
        this.tcTrap = true;
        this.noTC = true;
      } else if ((this.tcTrap || this.noTC) && (s & 0o37) === 0) {
        alarm = this.tcTrap ? 'TC trap' : 'no TC';
        ch[0o77] |= CH77_TC_TRAP;
      }

      // TIME1 and TIME3 count together every 10 ms; TIME5 runs 5 ms and TIME4 7.5 ms out of phase.
      if ((s & 0o37) === 0o20) {
        this.extraDelay++;
        if (this.pinc(REG.TIME1)) {
          this.extraDelay++;
          this.pinc(REG.TIME2);
        }
        this.extraDelay++;
        if (this.pinc(REG.TIME3)) this.interruptRequests[RUPT.T3] = 1;
      }
      if ((s & 0o37) === 0) {
        this.extraDelay++;
        if (this.pinc(REG.TIME5)) this.interruptRequests[RUPT.T5] = 1;
        if (ch[0o13] & 0o10) this.radarGateCounter++;
      }
      if ((s & 0o37) === 0o10) {
        this.extraDelay++;
        if (this.pinc(REG.TIME4)) this.interruptRequests[RUPT.T4] = 1;
      }
      // TIME6 counts down at 1600 Hz while channel 13 bit 15 enables it.
      if ((ch[0o13] & 0o40000) && (s & 1) === 1) {
        this.extraDelay++;
        if (this.dinc(REG.TIME6)) {
          this.interruptRequests[RUPT.T6] = 1;
          this.cpuWriteIO(0o13, ch[0o13] & 0o37777);
        }
      }

      if (this.trap31A && (ch[0o31] & 0o77) !== 0o77) {
        this.trap31A = false;
        this.interruptRequests[RUPT.HAND] = 1;
      }
      if (this.trap31B && (ch[0o31] & 0o7700) !== 0o7700) {
        this.trap31B = false;
        this.interruptRequests[RUPT.HAND] = 1;
      }
      if (this.trap32 && (ch[0o32] & 0o1777) !== 0o1777) {
        this.trap32 = false;
        this.interruptRequests[RUPT.HAND] = 1;
      }
      if (this.radarGateCounter === 9 && (s & 0o37) === 0o36) {
        this.radarGateCounter = 0;
        ch[0o13] &= ~0o10;
        if (this.onRadarRead) {
          const word = this.onRadarRead(ch[0o13] & 0o7);
          if (word !== undefined) this.mem[RNRAD] = word & 0o77777;
        }
        this.interruptRequests[RUPT.RADAR] = 1;
      }
      if (this.onCounterOut && (ch[0o14] & CH14_OUT_DRIVES)) this.driveOutputCounters();
      if (this.onAltitudeMeter && (ch[0o14] & CH14_ALTM)) {
        this.onAltitudeMeter(this.mem[ALTM], Boolean(ch[0o14] & CH14_ALTM_RATE));
        this.mem[ALTM] = 0;
        ch[0o14] &= ~CH14_ALTM;
      }
    }

    if (alarm) {
      this.gojam(alarm);
      this.emit(0o77, ch[0o77]);
    }
    if (this.extraDelay) {
      this.extraDelay--;
      return true;
    }
    return false;
  }

  // ---- one machine cycle -------------------------------------------------

  cycle() {
    const m = this.mem;

    if (this.downruptTimeValid && this.cycleCounter >= this.downruptTime) {
      this.interruptRequests[RUPT.DOWNLINK] = 1;
      this.downruptTimeValid = false;
    }
    if (this.cycleCounter === 0) this.restartLight = true;
    this.cycleCounter++;
    this.scalerCounter += 3;
    this.dskyTimer += 3;
    this.updateLamps();

    // Counter pulses from outside steal a cycle each, as on the real machine.
    if (this.pendingCounterPulses.length) {
      const reg = this.pendingCounterPulses.shift();
      const kind = this.pendingCounterPulses.shift();
      if (kind === 'PINC') this.pinc(reg);
      else if (kind === 'MINC') this.minc(reg);
      else if (kind === 'PCDU') this.pcdu(reg);
      else this.mcdu(reg);
      return;
    }

    if (this.extraDelay) {
      this.extraDelay--;
      return;
    }
    if (this.pendFlag && this.pendDelay > 0) {
      this.pendDelay--;
      return;
    }
    if (this.channels[0o32] & 0o20000) {
      this.sbyPressed = false;
      this.sbyStillPressed = false;
    }

    // 1/3200 s is 80/3 machine cycles.
    while (this.scalerCounter >= 80) {
      this.scalerCounter -= 80;
      if (this.scalerTick()) return;
    }
    if (this.standby) return;

    const currentEB = m[REG.EB], currentFB = m[REG.FB], currentBB = m[REG.BB];
    let accumulator = m[REG.A];
    const overflow = valueOverflowed(accumulator) !== P0;
    const programCounter = m[REG.Z] & 0o7777;
    let where = this.find(programCounter);

    let instruction;
    if (this.substituteInstruction) instruction = m[REG.BRUPT];
    else instruction = overflowCorrected(addSP16(signExtend(this.indexValue), signExtend(m[where])));
    instruction &= 0o77777;

    let opcode = instruction >> 9;
    if (this.extraCode) opcode |= 0o100;
    const address12 = instruction & 0o7777;
    const address10 = instruction & 0o1777;
    const address9 = instruction & 0o777;

    let keepExtraCode = false, executedTC = false, tcTransient = false;
    let justTookBZF = false, justTookBZMF = false;

    // ---- interrupts ----
    let interrupted = false;
    if ((!this.inIsr && this.allowInterrupt && !this.extraCode && !this.pendFlag && !overflow
        && instruction !== 3 && instruction !== 4 && instruction !== 6) || opcode === 0o107) {
      let requested = false;
      for (let i = 1; i <= 10; i++) {
        if (this.interruptRequests[i]) {
          this.interruptRequests[i] = 0;
          this.nextZ = 0o4000 + 4 * i;
          requested = true;
          break;
        }
      }
      if (!requested && opcode === 0o107) {
        this.nextZ = 0;
        requested = true;
      }
      if (requested) {
        m[REG.ZRUPT] = programCounter + 1;
        m[REG.BRUPT] = instruction;
        this.extraCode = false;
        this.indexValue = P0;
        this.substituteInstruction = false;
        this.inIsr = true;
        this.extraDelay++;
        interrupted = true;
      }
    }

    if (!interrupted) {
      // Multi-cycle instructions do their work on their last cycle.
      if (!this.pendFlag) {
        const t = (this.extraCode ? EXTRA_TIMING : BASIC_TIMING)[(instruction >> 10) & 0o37];
        if (t) {
          this.pendFlag = true;
          this.pendDelay = t - 1;
          return;
        }
      } else this.pendFlag = false;

      this.indexValue = P0;
      this.substituteInstruction = false;
      this.nextZ = 1 + m[REG.Z];
      m[REG.Z] = this.nextZ & 0o77777;

      if (this.tookBZF && !(opcode === 0 && address12 === 6)) tcTransient = true;

      switch (opcode) {
        case 0o0: case 0o1: case 0o2: case 0o3: case 0o4: case 0o5: case 0o6: case 0o7: // TC
          if (address12 === 3) { // RELINT
            this.allowInterrupt = true;
            if (this.tookBZF || this.tookBZMF) tcTransient = true;
          } else if (address12 === 4) { // INHINT
            this.allowInterrupt = false;
            if (this.tookBZF || this.tookBZMF) tcTransient = true;
          } else if (address12 === 6) { // EXTEND
            this.extraCode = true;
            keepExtraCode = true;
          } else {
            if (address12 !== REG.Q) m[REG.Q] = 0o177777 & this.nextZ;
            this.nextZ = address12;
            executedTC = true;
          }
          break;

        case 0o10: case 0o11: { // CCS
          let valueK = 0, operand;
          if (address10 < REG16) {
            valueK = m[address10];
            operand = overflowCorrected(valueK);
            m[REG.A] = odabs(valueK);
          } else {
            where = this.find(address10);
            operand = m[where] & 0o77777;
            m[REG.A] = dabs(operand);
            this.assign(where, operand);
          }
          if (address10 < REG16 && valueOverflowed(valueK) === P1) this.nextZ += 0;
          else if (address10 < REG16 && valueOverflowed(valueK) === M1) this.nextZ += 2;
          else if (operand === P0) this.nextZ += 1;
          else if (operand === M0) this.nextZ += 3;
          else if (operand & 0o40000) this.nextZ += 2;
          break;
        }

        case 0o12: case 0o13: case 0o14: case 0o15: case 0o16: case 0o17: // TCF
          this.nextZ = address12;
          executedTC = true;
          break;

        case 0o20: case 0o21: { // DAS
          let msw, lsw;
          if (address10 === REG.L) { // DDOUBL
            lsw = addSP16(m[REG.L], m[REG.L]);
            msw = addSP16(accumulator, accumulator);
            if ((lsw & 0o140000) === 0o040000) msw = addSP16(msw, P1);
            else if ((lsw & 0o140000) === 0o100000) msw = addSP16(msw, signExtend(M1));
            lsw = overflowCorrected(lsw);
            m[REG.A] = msw;
            m[REG.L] = signExtend(lsw);
            break;
          }
          where = this.find(address10);
          lsw = address10 < REG16 ? addSP16(m[REG.L], m[address10]) : addSP16(m[REG.L], signExtend(m[where]));
          msw = address10 < REG16 + 1
            ? addSP16(accumulator, m[address10 - 1])
            : addSP16(accumulator, signExtend(m[where - 1]));
          if ((lsw & 0o140000) === 0o040000) msw = addSP16(msw, P1);
          else if ((lsw & 0o140000) === 0o100000) msw = addSP16(msw, signExtend(M1));
          lsw = overflowCorrected(lsw);
          if ((msw & 0o140000) === 0o100000) m[REG.A] = signExtend(M1);
          else if ((msw & 0o140000) === 0o040000) m[REG.A] = P1;
          else m[REG.A] = P0;
          m[REG.L] = P0;
          if (address10 < REG16) m[address10] = signExtend(lsw);
          else this.assign(where, lsw);
          if (address10 < REG16 + 1) m[address10 - 1] = msw;
          else this.assign(where - 1, overflowCorrected(msw));
          break;
        }

        case 0o22: case 0o23: // LXCH
          if (address10 === REG.L) break;
          if (address10 === REG.ZERO) m[REG.L] = P0;
          else if (address10 < REG16) {
            const t = m[REG.L];
            m[REG.L] = m[address10];
            m[address10] = t;
          } else {
            where = this.find(address10);
            const t = m[where];
            this.assign(where, overflowCorrected(m[REG.L]));
            m[REG.L] = signExtend(t);
          }
          break;

        case 0o24: case 0o25: // INCR
          where = this.find(address10);
          if (address10 < REG16) m[address10] = addSP16(P1, m[address10]);
          else {
            const sum = addSP16(P1, signExtend(m[where]));
            this.assign(where, overflowCorrected(sum));
            this.timerOverflow(address10, sum);
          }
          break;

        case 0o26: case 0o27: // ADS
          where = this.find(address10);
          if (address10 === REG.A) accumulator = addSP16(accumulator, accumulator);
          else if (address10 < REG16) accumulator = addSP16(accumulator, m[address10]);
          else accumulator = addSP16(accumulator, signExtend(m[where]));
          m[REG.A] = accumulator;
          if (address10 === REG.A) { /* nothing more to store */ }
          else if (address10 < REG16) m[address10] = accumulator;
          else this.assign(where, overflowCorrected(accumulator));
          break;

        case 0o30: case 0o31: case 0o32: case 0o33: case 0o34: case 0o35: case 0o36: case 0o37: // CA
          if (address12 === REG.A) break; // NOOP
          if (address12 < REG16) {
            m[REG.A] = m[address12];
            break;
          }
          where = this.find(address12);
          m[REG.A] = signExtend(m[where]);
          this.assign(where, m[where]);
          break;

        case 0o40: case 0o41: case 0o42: case 0o43: case 0o44: case 0o45: case 0o46: case 0o47: // CS
          tcTransient = true;
          if (address12 === REG.A) {
            m[REG.A] = ~accumulator;
            break;
          }
          if (address12 < REG16) {
            m[REG.A] = ~m[address12];
            break;
          }
          where = this.find(address12);
          m[REG.A] = signExtend(negateSP(m[where]));
          this.assign(where, m[where]);
          break;

        case 0o50: case 0o51: // INDEX, or RESUME when the operand is BRUPT
          if (address10 === 0o17) this.resume();
          else if (address10 < REG16) this.indexValue = overflowCorrected(m[address10]);
          else this.indexValue = m[this.find(address10)];
          break;

        case 0o150: case 0o151: case 0o152: case 0o153: case 0o154: case 0o155: case 0o156: case 0o157:
          if (address12 === 0o17 << 1) this.resume();
          else {
            if (address12 < REG16) this.indexValue = overflowCorrected(m[address12]);
            else this.indexValue = m[this.find(address12)];
            keepExtraCode = true;
          }
          break;

        case 0o52: case 0o53: { // DXCH
          tcTransient = true;
          if (address10 === REG.L) {
            m[REG.L] = signExtend(overflowCorrected(m[REG.L]));
            break;
          }
          where = this.find(address10);
          let t;
          if (address10 < REG16) {
            t = m[address10];
            m[address10] = m[REG.L];
            m[REG.L] = t;
          } else {
            t = signExtend(m[where]);
            this.assign(where, overflowCorrected(m[REG.L]));
            m[REG.L] = t;
          }
          m[REG.L] = signExtend(overflowCorrected(m[REG.L]));
          if (address10 < REG16 + 1) {
            t = m[address10 - 1];
            m[address10 - 1] = m[REG.A];
            m[REG.A] = t;
          } else {
            t = signExtend(m[where - 1]);
            this.assign(where - 1, overflowCorrected(m[REG.A]));
            m[REG.A] = t;
          }
          if (address10 === REG.Z + 1) this.nextZ = m[REG.Z];
          break;
        }

        case 0o54: case 0o55: // TS
          tcTransient = true;
          if (address10 === REG.A) { // OVSK
            if (overflow) this.nextZ += 1;
          } else if (address10 === REG.Z) { // TCAA
            this.nextZ = 0o77777 & accumulator;
            if (overflow) m[REG.A] = signExtend(valueOverflowed(accumulator));
          } else {
            where = this.find(address10);
            if (address10 < REG16) m[address10] = accumulator;
            else this.assign(where, overflowCorrected(accumulator));
            if (overflow) {
              m[REG.A] = signExtend(valueOverflowed(accumulator));
              this.nextZ += 1;
            }
          }
          break;

        case 0o56: case 0o57: // XCH
          tcTransient = true;
          if (address10 === REG.A) break;
          if (address10 < REG16) {
            m[REG.A] = m[address10];
            m[address10] = accumulator;
            break;
          }
          where = this.find(address10);
          m[REG.A] = signExtend(m[where]);
          this.assign(where, overflowCorrected(accumulator));
          break;

        case 0o60: case 0o61: case 0o62: case 0o63: case 0o64: case 0o65: case 0o66: case 0o67: // AD
          if (address12 === REG.A) accumulator = addSP16(accumulator, accumulator);
          else if (address12 < REG16) accumulator = addSP16(accumulator, m[address12]);
          else {
            where = this.find(address12);
            accumulator = addSP16(accumulator, signExtend(m[where]));
            this.assign(where, m[where]);
          }
          m[REG.A] = accumulator;
          break;

        case 0o70: case 0o71: case 0o72: case 0o73: case 0o74: case 0o75: case 0o76: case 0o77: // MASK
          if (address12 < REG16) m[REG.A] = accumulator & m[address12];
          else m[REG.A] = signExtend(overflowCorrected(accumulator) & m[this.find(address12)]);
          break;

        case 0o100: // READ
          if (address9 === REG.L || address9 === REG.Q) m[REG.A] = m[address9];
          else m[REG.A] = signExtend(this.readIO(address9));
          break;
        case 0o101: // WRITE
          if (address9 === REG.L || address9 === REG.Q) m[address9] = accumulator;
          else this.cpuWriteIO(address9, overflowCorrected(accumulator));
          break;
        case 0o102: // RAND
          if (address9 === REG.L || address9 === REG.Q) m[REG.A] = accumulator & m[address9];
          else m[REG.A] = signExtend(overflowCorrected(accumulator) & this.readIO(address9));
          break;
        case 0o103: // WAND
          if (address9 === REG.L || address9 === REG.Q) m[REG.A] = m[address9] = accumulator & m[address9];
          else {
            const v = overflowCorrected(accumulator) & this.readIO(address9);
            this.cpuWriteIO(address9, v);
            m[REG.A] = signExtend(v);
          }
          break;
        case 0o104: // ROR
          if (address9 === REG.L || address9 === REG.Q) m[REG.A] = accumulator | m[address9];
          else m[REG.A] = signExtend(overflowCorrected(accumulator) | this.readIO(address9));
          break;
        case 0o105: // WOR
          if (address9 === REG.L || address9 === REG.Q) m[REG.A] = m[address9] = accumulator | m[address9];
          else {
            const v = overflowCorrected(accumulator) | this.readIO(address9);
            this.cpuWriteIO(address9, v);
            m[REG.A] = signExtend(v);
          }
          break;
        case 0o106: // RXOR
          if (address9 === REG.L || address9 === REG.Q) m[REG.A] = accumulator ^ m[address9];
          else m[REG.A] = signExtend(overflowCorrected(accumulator) ^ this.readIO(address9));
          break;
        case 0o107: // EDRUPT is handled with the interrupts above
          break;

        case 0o110: case 0o111: // DV
          this.divide(address10, accumulator);
          break;

        case 0o112: case 0o113: case 0o114: case 0o115: case 0o116: case 0o117: // BZF
          if (accumulator === 0 || accumulator === 0o177777) {
            this.nextZ = address12;
            justTookBZF = true;
          }
          break;

        case 0o120: case 0o121: { // MSU
          where = this.find(address10);
          let ui, uj;
          if (address10 < REG16) {
            ui = accumulator;
            uj = 0o177777 & ~m[address10];
          } else {
            ui = overflowCorrected(accumulator);
            uj = 0o77777 & ~m[where];
          }
          let diff = ui + uj + 1;
          if (diff & 0o40000) {
            diff |= 0o100000;
            diff--;
          }
          if (address10 === REG.Q) m[REG.A] = 0o177777 & diff;
          else m[REG.A] = signExtend(0o77777 & diff);
          if (address10 >= 0o20 && address10 <= 0o23) this.assign(where, m[where]);
          break;
        }

        case 0o122: case 0o123: // QXCH
          if (address10 === REG.Q) break;
          if (address10 === REG.ZERO) m[REG.Q] = P0;
          else if (address10 < REG16) {
            const t = m[REG.Q];
            m[REG.Q] = m[address10];
            m[address10] = t;
          } else {
            where = this.find(address10);
            const t = overflowCorrected(m[REG.Q]);
            m[REG.Q] = signExtend(m[where]);
            this.assign(where, t);
          }
          break;

        case 0o124: case 0o125: { // AUG
          where = this.find(address10);
          const operand = address10 < REG16 ? m[address10] : signExtend(m[where]);
          const sum = addSP16(operand & 0o100000 ? signExtend(M1) : P1, operand);
          if (address10 < REG16) m[address10] = sum;
          else {
            this.assign(where, overflowCorrected(sum));
            this.timerOverflow(address10, sum);
          }
          break;
        }

        case 0o126: case 0o127: { // DIM
          where = this.find(address10);
          const operand = address10 < REG16 ? m[address10] : signExtend(m[where]);
          if (operand === P0 || operand === signExtend(M0)) break;
          const sum = addSP16(operand & 0o100000 ? P1 : signExtend(M1), operand);
          if (address10 < REG16) m[address10] = sum;
          else this.assign(where, overflowCorrected(sum));
          break;
        }

        case 0o130: case 0o131: case 0o132: case 0o133: case 0o134: case 0o135: case 0o136: case 0o137: // DCA
          if (address12 === REG.L) {
            m[REG.L] = signExtend(overflowCorrected(m[REG.L]));
            break;
          }
          where = this.find(address12);
          m[REG.L] = address12 < REG16 ? m[address12] : signExtend(m[where]);
          m[REG.L] = signExtend(overflowCorrected(m[REG.L]));
          m[REG.A] = address12 < REG16 + 1 ? m[address12 - 1] : signExtend(m[where - 1]);
          if (address12 >= 0o20 && address12 <= 0o23) this.assign(where, m[where]);
          if (address12 >= 0o21 && address12 <= 0o24) this.assign(where - 1, m[where - 1]);
          break;

        case 0o140: case 0o141: case 0o142: case 0o143: case 0o144: case 0o145: case 0o146: case 0o147: // DCS
          if (address12 === REG.L) { // DCOM
            m[REG.A] = ~accumulator;
            m[REG.L] = signExtend(overflowCorrected(~m[REG.L] & 0o177777));
            break;
          }
          where = this.find(address12);
          m[REG.L] = address12 < REG16 ? ~m[address12] : ~signExtend(m[where]);
          m[REG.L] = signExtend(overflowCorrected(m[REG.L]));
          m[REG.A] = address12 < REG16 + 1 ? ~m[address12 - 1] : ~signExtend(m[where - 1]);
          if (address12 >= 0o20 && address12 <= 0o23) this.assign(where, m[where]);
          if (address12 >= 0o21 && address12 <= 0o24) this.assign(where - 1, m[where - 1]);
          break;

        case 0o160: case 0o161: // SU
          if (address10 === REG.A) accumulator = signExtend(M0);
          else if (address10 < REG16) accumulator = addSP16(accumulator, 0o177777 & ~m[address10]);
          else {
            where = this.find(address10);
            accumulator = addSP16(accumulator, signExtend(negateSP(m[where])));
            this.assign(where, m[where]);
          }
          m[REG.A] = accumulator;
          break;

        case 0o162: case 0o163: case 0o164: case 0o165: case 0o166: case 0o167: // BZMF
          if (accumulator === 0 || (accumulator & 0o100000)) {
            this.nextZ = address12;
            justTookBZMF = true;
          }
          break;

        case 0o170: case 0o171: case 0o172: case 0o173: case 0o174: case 0o175: case 0o176: case 0o177: { // MP
          where = this.find(address12);
          const a = overflowCorrected(accumulator);
          const k = address12 < REG16 ? overflowCorrected(m[address12]) : m[where];
          let msw, lsw;
          if (k === P0 || k === M0) msw = lsw = P0;
          else if (a === P0 || a === M0) {
            const negative = (a === P0 && (k & 0o40000)) || (a === M0 && !(k & 0o40000));
            msw = lsw = negative ? M0 : P0;
          } else {
            let product = cpu2agc2(agc2cpu(a) * agc2cpu(k));
            if (product & 0o2000000000) product |= 0o4000000000;
            lsw = (0o37777 & product) | (product & 0o4000000000 ? 0o40000 : 0);
            msw = overflowCorrected(0o177777 & (product >> 14));
          }
          m[REG.A] = signExtend(msw);
          m[REG.L] = signExtend(lsw);
          break;
        }

        default: break;
      }
    }

    // ---- end of instruction ----
    if (!this.pendFlag) {
      m[REG.ZERO] = P0;
      this.channels[7] = this.outputChannel7 &= 0o160;
      m[REG.Z] = this.substituteInstruction ? this.nextZ & 0o177777 : this.nextZ & 0o7777;
      if (!keepExtraCode) this.extraCode = false;
      // EB and FB mirror into BB and back.
      if (currentBB !== m[REG.BB]) {
        m[REG.FB] = m[REG.BB] & 0o76000;
        m[REG.EB] = (m[REG.BB] & 0o7) << 8;
      } else if (currentEB !== m[REG.EB] || currentFB !== m[REG.FB]) {
        m[REG.BB] = (m[REG.FB] & 0o76000) | ((m[REG.EB] & 0o3400) >> 8);
      }
      m[REG.EB] &= 0o3400;
      m[REG.FB] &= 0o76000;
      m[REG.BB] &= 0o76007;
      m[REG.L] = signExtend(overflowCorrected(m[REG.L]));

      if (this.inIsr) this.noRupt = false;
      else this.ruptLock = false;
      if (executedTC || tcTransient) this.noTC = false;
      if (!executedTC) this.tcTrap = false;
      this.tookBZF = justTookBZF;
      this.tookBZMF = justTookBZMF;
    }
  }

  resume() {
    this.nextZ = this.mem[REG.ZRUPT] - 1;
    this.inIsr = false;
    this.substituteInstruction = true;
  }

  /** DV: divide the double word A,L by the operand; quotient to A, remainder to L. */
  divide(address10, accumulator) {
    const m = this.mem;
    const a15 = overflowCorrected(accumulator);
    const l15 = m[REG.L] & 0o77777;

    // Bring A,L into one signed 29-bit value and back, which makes the signs of both halves agree.
    let msb = a15, lsb = l15;
    let dividend;
    if (msb === P0 || msb === M0) {
      dividend = signExtend(lsb);
      if (dividend & 0o100000) dividend |= ~0o177777;
      dividend &= 0o7777777777;
    } else {
      if ((lsb & 0o40000) !== (msb & 0o40000)) {
        if (lsb === P0 || lsb === M0) lsb = msb & 0o40000 ? M0 : P0;
        else {
          const complement = msb & 0o40000;
          if (complement) {
            msb = 0o77777 & ~msb;
            lsb = 0o77777 & ~lsb;
          }
          msb--;
          lsb = (lsb + 0o40000 + 1) & 0o77777;
          if (complement) {
            msb = 0o77777 & ~msb;
            lsb = 0o77777 & ~lsb;
          }
        }
      }
      dividend = (0o3777740000 & (msb << 14)) | (0o37777 & lsb);
      if (dividend & 0o2000000000) dividend |= 0o4000000000;
    }
    const pairLsb = (0o37777 & dividend) | (dividend & 0o4000000000 ? 0o40000 : 0);
    const pairMsb = overflowCorrected(0o177777 & (dividend >> 14));
    const absA = absSP(pairMsb);
    const absL = absSP(pairLsb);
    const negativeDividend = (absA === 0 && (m[REG.L] & 0o100000)) || (absA !== 0 && (m[REG.A] & 0o100000));

    let div16;
    if (address10 === REG.A) {
      div16 = m[REG.A];
      if (!(div16 & 0o100000)) div16 = 0o177777 & ~div16;
    } else if (address10 === REG.L) {
      div16 = m[REG.L];
      if (negativeDividend) div16 = 0o177777 & ~div16;
      div16 = signExtend(overflowCorrected(addSP16(div16, 0o40000)));
    } else if (address10 === REG.Z) {
      div16 = m[REG.Z];
      if (negativeDividend) div16 |= 0o100000;
    } else if (address10 < REG16) div16 = m[address10];
    else div16 = signExtend(m[this.find(address10)]);

    const divisor15 = overflowCorrected(div16);
    const absK = absSP(divisor15);
    if (absA > absK || (absA === absK && absL !== P0) || valueOverflowed(div16) !== P0) {
      this.divideLikeHardware(div16);
    } else if (absA === 0 && absL === 0) {
      let q;
      if ((m[REG.L] & 0o40000) === (divisor15 & 0o40000)) q = absK === 0 ? 0o37777 : P0;
      else q = absK === 0 ? 0o40000 : M0;
      m[REG.A] = signExtend(q);
    } else if (absA === absK && absL === P0) {
      m[REG.L] = signExtend(pairMsb);
      m[REG.A] = signExtend(pairMsb === divisor15 ? 0o37777 : 0o40000);
    } else {
      const n = agc2cpu2(dividend);
      const d = agc2cpu(divisor15);
      const quotient = Math.trunc(n / d);
      const remainder = n % d;
      m[REG.A] = signExtend(cpu2agc(quotient));
      if (remainder === 0) m[REG.L] = n >= 0 ? P0 : signExtend(M0);
      else m[REG.L] = signExtend(cpu2agc(remainder));
    }
  }

  /** The register-level division the hardware performs, used where the result is "total nonsense". */
  divideLikeHardware(divisor) {
    const m = this.mem;
    let a = m[REG.A], l = m[REG.L];
    let dividendSign = a & 0o100000;
    if (!dividendSign) a = ~a & 0o177777;
    if (a === 0o177777) dividendSign = l & 0o100000;
    if (dividendSign) l = ~l & 0o177777;
    l = addSP16(l, 0o40000) & 0o177777;
    if (valueOverflowed(l) !== P1) a = addSP16(a, 1) & 0o177777;
    let remainder = a;
    const divisorSign = divisor & 0o100000;
    if (divisorSign) divisor = ~divisor & 0o177777;
    const quotientSign = l & 0o100000;
    let quotient = quotientSign | ((l & 0o37777) << 1) | (quotientSign >> 15);
    for (let i = 0; i < 14; i++) {
      quotient = (quotient << 1) & 0o177777;
      const remainderSign = remainder & 0o100000;
      remainder = remainderSign | ((remainder & 0o37777) << 1);
      if (!(quotient & 0o100000)) remainder |= remainderSign >> 15;
      const sum = addSP16(remainder, divisor) & 0o177777;
      if (sum & 0o100000) {
        quotient |= 1;
        remainder = sum;
      }
    }
    a = quotientSign | (quotient & 0o77777);
    m[REG.A] = dividendSign !== divisorSign ? ~a : a;
    m[REG.L] = dividendSign ? remainder : ~remainder;
  }
}
