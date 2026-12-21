#!/usr/bin/env node
// Extracts the verb and noun lists that the flight software's authors wrote
// into the head of each program listing (ASSEMBLY_AND_OPERATION_INFORMATION)
// so that the simulator can explain a display in the listing's own words.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('..', import.meta.url);
const isScale = (s) => /X{2,}|^\+\/-|^OCTAL/i.test(s); // Luminary writes its scales in lower case
const isRestriction = (s) => /LOAD|DEC ONLY|MUST|OCTAL ONLY/.test(s);
const tidy = (s) => s.replace(/\s+/g, ' ').replace(/[,;]$/, '').trim();

export function extractReference(program) {
  const path = new URL(`third_party/Apollo-11/${program}/ASSEMBLY_AND_OPERATION_INFORMATION.agc`, root);
  const lines = readFileSync(path, 'utf8').split('\n');
  const verbs = {}, nouns = {};
  let section = null, lastVerb = null, lastNoun = null;

  for (const raw of lines) {
    if (/^# Page \d+/.test(raw)) continue;
    if (/VERB LIST|^# REGULAR VERBS/.test(raw)) { section = 'verbs'; continue; }
    if (/IN THE FOLLOWING NOUN LIST/.test(raw)) { section = 'prose'; continue; }
    if (/^# (NORMAL|MIXED) NOUNS/.test(raw)) { section = 'nouns'; continue; }
    if (/^# (REGISTERS AND SCALING|NOUN\s+REGISTER)/.test(raw)) { section = null; continue; }
    if (!section || section === 'prose') continue;

    const numbered = raw.match(/^# (\d\d)\s+(\S.*)$/);
    if (section === 'verbs') {
      if (numbered) {
        lastVerb = numbered[1];
        verbs[lastVerb] = tidy(numbered[2]);
      } else if (lastVerb && /^#\s{2,}\S/.test(raw) && !/VERBS/.test(raw)) {
        verbs[lastVerb] += ' ' + tidy(raw.slice(1));
      } else lastVerb = null;
      continue;
    }

    // Noun list: tab-separated columns for name, component count, scale and restrictions.
    const fields = raw.replace(/^#\s?/, '').split(/\t+/).map(tidy).filter(Boolean);
    if (numbered) {
      const first = raw.replace(/^# \d\d\s+/, '').split(/\t+/).map(tidy).filter(Boolean);
      const noun = { title: '', components: [] };
      const words = first.filter((f) => !/^\dCOMP$/.test(f) && !isScale(f) && !isRestriction(f));
      const scale = first.find(isScale);
      noun.title = words.join(' ');
      if (scale) noun.components.push({ name: noun.title, scale: scale.toUpperCase() });
      lastNoun = numbered[1];
      nouns[lastNoun] = noun;
    } else if (lastNoun && /^#\t/.test(raw) && fields.length) {
      const noun = nouns[lastNoun];
      const words = fields.filter((f) => !/^\dCOMP$/.test(f) && !isScale(f) && !isRestriction(f) && !/^\(/.test(f));
      const scale = fields.find(isScale);
      if (scale) noun.components.push({ name: words.join(' ') || noun.title, scale: scale.toUpperCase() });
      else if (words.length && noun.components.length) {
        noun.components[noun.components.length - 1].name += ' ' + words.join(' ');
      }
    } else if (!raw.trim() || raw.trim() === '#') lastNoun = null;
  }
  for (const noun of Object.values(nouns)) {
    if (!noun.title && noun.components[0]) noun.title = noun.components[0].name;
  }
  return { program, verbs, nouns };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const program of ['Luminary099', 'Comanche055']) {
    const ref = extractReference(program);
    writeFileSync(new URL(`roms/${program}.reference.json`, root), JSON.stringify(ref));
    console.log(`roms/${program}.reference.json: ${Object.keys(ref.verbs).length} verbs, ${Object.keys(ref.nouns).length} nouns`);
  }
}
