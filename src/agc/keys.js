// DSKY key codes as they arrive on channel 15. PRO has no code: it is a
// separate line into channel 32.
export const KEY_CODES = Object.freeze({
  0: 0o20, 1: 0o1, 2: 0o2, 3: 0o3, 4: 0o4, 5: 0o5, 6: 0o6, 7: 0o7, 8: 0o10, 9: 0o11,
  VERB: 0o21, RSET: 0o22, 'KEY REL': 0o31, '+': 0o32, '-': 0o33, ENTR: 0o34, CLR: 0o36, NOUN: 0o37,
});

// One-letter shorthands for typing a key sequence as a string: "V37E63E".
export const KEY = Object.freeze({
  ...Object.fromEntries('0123456789'.split('').map((d) => [d, KEY_CODES[d]])),
  V: KEY_CODES.VERB, N: KEY_CODES.NOUN, E: KEY_CODES.ENTR, R: KEY_CODES.RSET,
  C: KEY_CODES.CLR, K: KEY_CODES['KEY REL'], '+': KEY_CODES['+'], '-': KEY_CODES['-'],
});

/** Names of the keys for a shorthand string, e.g. "V35E" -> ["VERB","3","5","ENTR"]. */
export function keyNames(shorthand) {
  const names = { V: 'VERB', N: 'NOUN', E: 'ENTR', R: 'RSET', C: 'CLR', K: 'KEY REL', P: 'PRO' };
  return shorthand.split('').map((ch) => names[ch] ?? ch);
}
