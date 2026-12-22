#!/usr/bin/env node
// Extracts what the flight software's authors wrote into the head of each
// program listing (ASSEMBLY_AND_OPERATION_INFORMATION) so that the simulator
// can explain a display in the listing's own words: the verb and noun lists
// and the tables of alarm, checklist and option codes. The major modes that
// verb 37 accepts come from the table the program itself uses (PREMM1 in
// FRESH_START_AND_RESTART).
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
  const codes = { alarms: [], alarmLegend: {}, checklist: [], checklistLegend: {}, options: [], optionNote: '' };
  let section = null, lastVerb = null, lastNoun = null, last = null;

  for (const raw of lines) {
    if (/^# Page \d+/.test(raw)) continue;
    const table = raw.match(/^#\s+(ALARM|CHECKLIST|OPTION) CODES FOR /);
    if (table) {
      section = { ALARM: 'alarms', CHECKLIST: 'checklist', OPTION: 'options' }[table[1]];
      last = null;
      continue;
    }
    if (section === 'alarms' || section === 'checklist' || section === 'options') {
      last = codeLine(raw, section, codes, last);
      continue;
    }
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
  return { program, verbs, nouns, ...codes, programs: selectablePrograms(program) };
}

const fieldsOf = (s) => s.split(/\t+| {4,}/).map(tidy).filter(Boolean);
const leadingTabs = (s) => s.match(/^#?\s*/)[0].split('\t').length - 1;
/** Join a continuation onto what is there, unless it only repeats it (the listing repeats "RESTART" on the second line). */
const add = (have, more, glue = ' ') => (!more || have === more ? have : have ? `${have.replace(/,$/, '')}${glue}${more}` : more);
const isAlarmRoutine = (s) => /^(ALARM2?|VARALARM|PRIOLARM|POODOO|BAILOUT)(, ?(ALARM2?|VARALARM|PRIOLARM|POODOO|BAILOUT))*$/.test(s);

/**
 * One line of the alarm, checklist or option code tables. The tables are typed in columns with
 * tabs (now and then with spaces); an entry may run on in the lines below it, which either repeat
 * its code or leave the code column empty. Returns the entry a following line would continue.
 */
function codeLine(raw, section, codes, last) {
  if (!raw.trim() || raw.trim() === '#') return null;
  if (section === 'options' && /^# THE SPECIFIED OPTION CODES/.test(raw)) {
    codes.optionNote = tidy(raw.slice(1));
    return 'note';
  }
  if (last === 'note') {
    codes.optionNote += ' ' + tidy(raw.slice(1));
    return 'note';
  }
  const legend = raw.match(/^#\s+(\*{1,2}|P)\tINDICATES (.*)$/);
  if (section === 'alarms' && legend) {
    codes.alarmLegend[legend[1]] = 'INDICATES ' + tidy(legend[2]);
    return { legend: legend[1] };
  }
  const denotes = raw.match(/^#\s+(SWITCH|PERFORM|KEY IN) (DENOTES .*)$/);
  if (section === 'checklist' && denotes) {
    codes.checklistLegend[denotes[1]] = tidy(denotes[2]);
    return null;
  }

  const coded = raw.match(/^# ([0-7]{5})([ \t]+)(?:(\*{1,2}|P)\t+)?(.*)$/);
  if (!coded) {
    if (!last || !/^#\s/.test(raw)) return null;
    const fields = fieldsOf(raw.slice(1));
    if (last.legend) codes.alarmLegend[last.legend] += ' ' + fields.join(' ');
    else if (section === 'alarms') {
      // Far to the right is the "set by" column; anything else carries on the description.
      if (leadingTabs(raw) >= 6) last.setBy = add(last.setBy, fields.join(' '), ', ');
      else {
        last.text = add(last.text, fields[0]);
        last.setBy = add(last.setBy, fields[1], ', ');
      }
    } else if (section === 'checklist') {
      last.text = add(last.text, fields[0]);
      last.programs = add(last.programs, fields[1], ', ');
    } else last.input = add(last.input, fields.join(' '));
    return last;
  }

  const [, code, gap, mark = '', rest] = coded;
  const fields = fieldsOf(rest);
  if (section === 'alarms') {
    // A line that repeats the code of the entry above and is indented by a space, or starts in the
    // "set by" column, carries that entry on.
    if (last?.code === code && !mark && (gap.endsWith(' ') || leadingTabs(gap) >= 6)) {
      if (gap.endsWith(' ')) last.text = add(last.text, fields[0]);
      else last.setBy = add(last.setBy, fields.join(' '), ', ');
      return last;
    }
    const entry = { code, mark, text: fields[0] ?? '', setBy: '' };
    const routine = fields.length > 1 && isAlarmRoutine(fields.at(-1)) ? fields.pop() : null;   // Comanche's fourth column
    entry.setBy = fields.slice(1).join(', ');
    if (routine) entry.routine = routine;
    codes.alarms.push(entry);
    return entry;
  }
  if (section === 'checklist') {
    const entry = { code, action: fields[0] ?? '', text: fields[1] ?? '', programs: fields[2] ?? '' };
    codes.checklist.push(entry);
    return entry;
  }
  const entry = { code, purpose: fields[0] ?? '', input: fields[1] ?? '', programs: fields[2] ?? '', applicability: fields[3] ?? '' };
  codes.options.push(entry);
  return entry;
}

/**
 * The major modes a crewman can select with verb 37: P00, which the program treats on its own,
 * and the entries of the PREMM1 table, whose low seven bits are the major mode number.
 */
export function selectablePrograms(program) {
  const path = new URL(`third_party/Apollo-11/${program}/FRESH_START_AND_RESTART.agc`, root);
  const lines = readFileSync(path, 'utf8').split('\n');
  const start = lines.findIndex((l) => /^PREMM1\s/.test(l));
  if (start < 0) throw new Error(`${program}: no PREMM1 table`);
  const modes = [];
  for (let i = start; i < lines.length; i++) {
    const line = lines[i].replace(/^PREMM1/, '');
    const word = line.match(/^\s+OCT\s+([0-7]+)/);
    if (word) modes.push(parseInt(word[1], 8) & 0o177);
    else if (line.trim() && !/^\s*(#|EQUALS)/.test(line)) break;   // the table ends at the next instruction or label
  }
  return [0, ...modes].sort((a, b) => a - b).map((m) => String(m).padStart(2, '0'));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const program of ['Luminary099', 'Comanche055']) {
    const ref = extractReference(program);
    writeFileSync(new URL(`roms/${program}.reference.json`, root), JSON.stringify(ref));
    console.log(`roms/${program}.reference.json: ${Object.keys(ref.verbs).length} verbs, ${Object.keys(ref.nouns).length} nouns, `
      + `${ref.alarms.length} alarm codes, ${ref.checklist.length} checklist codes, ${ref.options.length} option codes, ${ref.programs.length} programs`);
  }
}
