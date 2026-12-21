// Formatting numbers the way the DSKY shows them: a sign and five digits,
// with the decimal point implied by the noun's scale.

const FULL_SCALE = 99999;

const signed = (n) => `${n < 0 ? '-' : '+'}${String(Math.min(FULL_SCALE, Math.abs(n))).padStart(5, '0')}`;

/**
 * @param {number} value in the units of the scale
 * @param {string} scale as written in the program listing, e.g. "XXXX.X FT/SEC"
 */
export function scaled(value, scale) {
  const pattern = scale.split(' ')[0];
  const decimals = pattern.includes('.') ? pattern.length - pattern.indexOf('.') - 1 : 0;
  const n = Math.trunc(Math.abs(value) * 10 ** decimals + 1e-9);
  return signed(value < 0 ? -n : n);
}

/** Minutes and seconds with the middle digit dark, pegging at 59 59. */
export function minSec(seconds) {
  const a = Math.min(Math.floor(Math.abs(seconds)), 59 * 60 + 59);
  const pad = (n) => String(n).padStart(2, '0');
  return `${seconds < 0 ? '-' : '+'}${pad(Math.floor(a / 60))} ${pad(a % 60)}`;
}

/** Octal displays carry no sign. */
export const octal = (n) => ` ${(n & 0o77777).toString(8).padStart(5, '0')}`;

/** Noun 36: hours, minutes, and seconds to a hundredth. */
export function clockRegisters(t) {
  const a = Math.abs(t);
  const field = (n) => `${t < 0 ? '-' : '+'}${String(n).padStart(5, '0')}`;
  return [field(Math.floor(a / 3600)), field(Math.floor(a / 60) % 60), field(Math.floor((a % 60) * 100))];
}

export const KM_PER_NMI = 1.852;
export const M_PER_FT = 0.3048;
