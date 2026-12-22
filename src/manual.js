// The handbook and the command line.
//
// The handbook documents the DSKY of one spacecraft's computer: how it is
// operated, every verb, noun, alarm, checklist and option code of the program
// (in the wording of its listing, from roms/<Program>.reference.json), its
// major modes, and procedures to carry out. The command line under the DSKY
// types a key sequence the user wrote.
//
// Everything above `initManual` is data and pure functions, so that the tests
// can check the content against the listings and the flight software without a
// browser (tests/manual.test.mjs).

export const CRAFT_INFO = Object.freeze({
  LM: { program: 'Luminary099', title: 'Luminary 099', name: 'Eagle', kind: 'Mondfähre', computer: 'LGC' },
  CM: { program: 'Comanche055', title: 'Comanche 055', name: 'Columbia', kind: 'Kommandomodul', computer: 'CMC' },
});

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---- key sequences ------------------------------------------------------------

const KEY_OF_LETTER = { V: 'VERB', N: 'NOUN', E: 'ENTR', R: 'RSET', C: 'CLR', K: 'KEY REL', P: 'PRO', '+': '+', '-': '-', '\u2212': '-' };
const LETTER_OF_KEY = { VERB: 'V', NOUN: 'N', ENTR: 'E', RSET: 'R', CLR: 'C', 'KEY REL': 'K', PRO: 'P' };
// Legends as printed on the key caps. Every one of them contains a letter that is no shorthand,
// so a legend can never be mistaken for a run of shorthand letters.
const LEGENDS = [[/^KEY\s*REL/i, 'KEY REL'], [/^ENTER/i, 'ENTR'], [/^VERB/i, 'VERB'], [/^NOUN/i, 'NOUN'], [/^ENTR/i, 'ENTR'], [/^RSET/i, 'RSET'], [/^CLR/i, 'CLR'], [/^PRO/i, 'PRO']];
export const MAX_KEYS = 80;

/**
 * Read a key sequence as a person would write it: the shorthand "V16N36E", the legends
 * "VERB 16 NOUN 36 ENTR", or a mixture, in any case, with spaces wherever they help.
 * @returns {{ok: true, names: string[], shorthand: string} | {ok: false, error: string}}
 */
export function parseKeys(input) {
  const text = String(input ?? '');
  const names = [];
  for (let i = 0; i < text.length;) {
    if (/\s/.test(text[i])) { i++; continue; }
    const rest = text.slice(i);
    const legend = LEGENDS.map(([pattern, name]) => [rest.match(pattern), name]).find(([m]) => m);
    const key = KEY_OF_LETTER[text[i].toUpperCase()];
    if (legend) {
      names.push(legend[1]);
      i += legend[0][0].length;
    } else if (/[0-9]/.test(text[i])) names.push(text[i++]);
    else if (key) {
      names.push(key);
      i++;
    } else {
      // Name the offending part: the character, and the word it stands in if there is more around it.
      const word = text.slice(text.slice(0, i).search(/\S*$/), i) + rest.match(/^\S*/)[0];
      const where = word.length > 1 ? ` in „${word}“` : '';
      return { ok: false, error: `„${text[i]}“${where} ist keine Taste des DSKY. Es gibt V, N, E, P, C, R, K, die Ziffern, + und −.` };
    }
  }
  if (!names.length) return { ok: false, error: 'Gib eine Tastenfolge ein, zum Beispiel V16N36E.' };
  if (names.length > MAX_KEYS) return { ok: false, error: `Das sind ${names.length} Tasten. Mehr als ${MAX_KEYS} auf einmal tippe ich nicht.` };
  return { ok: true, names, shorthand: names.map((n) => LETTER_OF_KEY[n] ?? n).join('') };
}

/** The keys of a shorthand as key caps, with the button that types them. */
function keysHtml(shorthand) {
  const { names } = parseKeys(shorthand);
  // ENTR ends a thought: a little air after it makes a long sequence readable.
  const caps = names.map((n) => `<span${n === 'ENTR' ? ' class="mkeys__end"' : ''}>${n === '-' ? '\u2212' : escapeHtml(n)}</span>`).join('');
  return `<div class="mkeys"><span class="mkeys__caps" lang="en" role="img" aria-label="${escapeHtml(names.join(' '))}">${caps}</span>`
    + `<button type="button" class="mkeys__type" data-keys="${escapeHtml(shorthand)}">Eintippen<span class="sr-only">: <span lang="en">${escapeHtml(names.join(' '))}</span></span></button></div>`;
}

// ---- major modes ----------------------------------------------------------------
//
// Which numbers exist is checked against the sources by tests/manual.test.mjs:
//   v37   the PREMM1 table of FRESH_START_AND_RESTART (the major modes verb 37 accepts), extracted
//         into roms/<Program>.reference.json as `programs`;
//   else  the place named in `where`, where the program itself sets the major mode (NEWMODEX with
//         "MM nn" or "DEC nn") or an extended verb starts it.
// `en` is the program's name or purpose in the words of the listing, from the file in `src`. Where
// the listing has no such line, `en` is missing. `de` is this simulator's own description, written
// from what the code in `src` does.
const p = (n, de, src, en, how) => ({ n, de, src, ...(en ? { en } : {}), ...(how ? { how } : {}) });
export const PROGRAM_LIST = Object.freeze({
  LM: [
    p('00', 'Leerlauf. Der Rechner wartet auf Eingaben und rechnet die Bahnen beider Raumschiffe weiter.', 'FRESH_START_AND_RESTART.agc (GOTOPOOH, STATEUP: „THIS ROUTINE DOES THE P00 INTEGRATION“)'),
    p('06', 'Rechner in Bereitschaft schalten', 'IMU_MODE_SWITCHING_ROUTINES.agc', 'TRANSFER THE ISS/CMC FROM THE OPERATE TO THE STANDBY CONDITION'),
    p('07', 'Test der Trägheitsplattform, nur am Boden', 'IMU_PERFORMANCE_TEST_2.agc („MM 07“); Verb 92', 'OPERATE IMU PERFORMANCE TEST (P07)', 'Wird mit Verb 92 gestartet.'),
    p('12', 'Aufstieg vom Mond in die Umlaufbahn', 'P12.agc, ASCENT_GUIDANCE.agc'),
    p('20', 'Rendezvous-Navigation: Das Radar verfolgt Columbia.', 'P20-P25.agc', 'RENDEZVOUS NAVIGATION PROGRAM 20'),
    p('21', 'Bodenspur eines der beiden Raumschiffe berechnen', 'GROUND_TRACKING_DETERMINATION_PROGRAM.agc', 'GROUND TRACKING DETERMINATION PROGRAM P21'),
    p('22', 'Navigation von der Mondoberfläche aus', 'P20-P25.agc (LUNSFCHK, „P22FLAG“); Optionscode 00012'),
    p('25', 'Lage halten, in der Columbia die Fähre verfolgen kann', 'P20-P25.agc', 'PREFERRED TRACKING ATTITUDE PROGRAM P25'),
    p('27', 'Daten von der Erde übernehmen', 'UPDATE_PROGRAM.agc („DEC 27“)', 'UPDATE PROGRAM (P27)', 'Wird von den Verben 70 bis 73 gestartet, meist per Funk von der Erde.'),
    p('30', 'Zündung vorbereiten: Zeitpunkt und Geschwindigkeitsänderung kommen von der Crew', 'P30_P37.agc', 'ACCEPT ASTRONAUT INPUTS OF TIG.DELV(LV)'),
    p('31', 'Zündung vorbereiten: Der Rechner zielt selbst auf einen Punkt der Bahn.', 'GENERAL_LAMBERT_AIMPOINT_GUIDANCE.agc', 'GENERAL LAMBERT AIMPOINT GUIDANCE'),
    p('32', 'Rendezvous, erstes Manöver (CSI) berechnen', 'P32-P35_P72-P75.agc', 'COELLIPTIC SEQUENCE INITIATION (CSI) PROGRAMS (P32 AND P72)'),
    p('33', 'Rendezvous, zweites Manöver (CDH) berechnen', 'P32-P35_P72-P75.agc', 'CONSTANT DELTA HEIGHT (CDH) PROGRAMS (P33 AND P73)'),
    p('34', 'Rendezvous, Übergang zur Annäherung (TPI) berechnen', 'P34-35_P74-75.agc', 'TRANSFER PHASE INITITIATION (TPI) PROGRAMS (P34 AND P74)'),
    p('35', 'Rendezvous, Kurskorrektur während der Annäherung', 'P34-35_P74-75.agc', 'RENDEZVOUS MID-COURSE MANEUVER PROGRAMS (P35 AND P75)'),
    p('38', 'Rendezvous auf stabiler Umlaufbahn, erstes Manöver', 'STABLE_ORBIT.agc', 'STABLE ORBIT RENDEZVOUS PROGRAMS (P38 AND P78)'),
    p('39', 'Rendezvous auf stabiler Umlaufbahn, Kurskorrektur', 'STABLE_ORBIT.agc', 'STABLE ORBIT MIDCOURSE PROGRAM (P39 AND P79)'),
    p('40', 'Zündung des Abstiegstriebwerks (DPS)', 'P40-P47.agc (P40BOTH)', 'TO CONTROL THE PGNCS DURING COUNTDOWN, IGNITION, THRUSTING, AND THRUST TERMINATION OF A PGNCS CONTROLLED DPS MANEUVER'),
    p('41', 'Manöver mit den Steuerdüsen (RCS)', 'P40-P47.agc (P41LM)'),
    p('42', 'Zündung des Aufstiegstriebwerks (APS)', 'P40-P47.agc (P42LM)'),
    p('47', 'Schub überwachen: mitmessen, was ein Manöver an Geschwindigkeit bringt', 'P40-P47.agc (P47LM)'),
    p('51', 'Lage der Trägheitsplattform aus Sternpeilungen bestimmen', 'P51-P53.agc', 'P51 -- IMU ORIENTATION DETERMINATION'),
    p('52', 'Trägheitsplattform neu ausrichten', 'P51-P53.agc (PROG52)', 'ALIGNS THE IMU TO ONE OF THREE ORIENTATIONS SELECTED BY THE ASTRONAUT'),
    p('57', 'Trägheitsplattform auf der Mondoberfläche ausrichten', 'P51-P53.agc („$$/P57“); Optionscode 00010'),
    p('63', 'Landung, Bremsphase', 'THE_LUNAR_LANDING.agc', 'P63: THE LUNAR LANDING, BRAKING PHASE'),
    p('64', 'Landung, Anflug: Die Fähre richtet sich auf, der Landeplatz kommt in Sicht.', 'LUNAR_LANDING_GUIDANCE_EQUATIONS.agc („DEC 64“)', '', 'Folgt von selbst auf P63.'),
    p('65', 'Landung, automatisches Aufsetzen', 'LUNAR_LANDING_GUIDANCE_EQUATIONS.agc („DEC 65“)', 'GUIDANCE FOR P65', 'Folgt von selbst auf P64.'),
    p('66', 'Landung, Sinkrate von Hand: Der Rechner regelt den Schub, die Crew steuert die Lage.', 'LUNAR_LANDING_GUIDANCE_EQUATIONS.agc („DEC 66“, GUILDENSTERN)', 'GUIDANCE FOR P66', 'Beginnt, wenn der Kommandant auf „Attitude Hold“ schaltet.'),
    p('67', 'Landung, Schub und Lage von Hand', 'LUNAR_LANDING_GUIDANCE_EQUATIONS.agc („DEC 67“, GUILDENSTERN)', '', 'Beginnt, wenn der Kommandant den Schub von Hand regelt.'),
    p('68', 'Landung bestätigen', 'THE_LUNAR_LANDING.agc (LANDJUNK)', 'P68: LANDING CONFIRMATION'),
    p('70', 'Abbruch der Landung mit dem Abstiegstriebwerk', 'P70-P71.agc („DEC 70“)', '', 'Wird vom Abbruchknopf (ABORT) ausgelöst.'),
    p('71', 'Abbruch der Landung mit dem Aufstiegstriebwerk', 'P70-P71.agc („DEC 71“)', '', 'Wird vom Abbruchknopf (ABORT STAGE) ausgelöst.'),
    p('72', 'Wie P32, gerechnet für Columbia', 'P32-P35_P72-P75.agc', 'COELLIPTIC SEQUENCE INITIATION (CSI) PROGRAMS (P32 AND P72)'),
    p('73', 'Wie P33, gerechnet für Columbia', 'P32-P35_P72-P75.agc', 'CONSTANT DELTA HEIGHT (CDH) PROGRAMS (P33 AND P73)'),
    p('74', 'Wie P34, gerechnet für Columbia', 'P34-35_P74-75.agc', 'TRANSFER PHASE INITITIATION (TPI) PROGRAMS (P34 AND P74)'),
    p('75', 'Wie P35, gerechnet für Columbia', 'P34-35_P74-75.agc', 'RENDEZVOUS MID-COURSE MANEUVER PROGRAMS (P35 AND P75)'),
    p('76', 'Ein Manöver von Columbia in die eigene Bahnrechnung übernehmen', 'P76.agc', 'TARGET DELTA V PROGRAM (P76)'),
    p('78', 'Wie P38, gerechnet für Columbia', 'STABLE_ORBIT.agc', 'STABLE ORBIT RENDEZVOUS PROGRAMS (P38 AND P78)'),
    p('79', 'Wie P39, gerechnet für Columbia', 'STABLE_ORBIT.agc', 'STABLE ORBIT MIDCOURSE PROGRAM (P39 AND P79)'),
  ],
  CM: [
    p('00', 'Leerlauf. Der Rechner wartet auf Eingaben und rechnet die Bahnen beider Raumschiffe weiter.', 'FRESH_START_AND_RESTART.agc (GOTOPOOH)'),
    p('01', 'Vor dem Start: Ausrichten der Trägheitsplattform beginnen', 'FRESH_START_AND_RESTART.agc („GYROCOMPASS STANDARD LEAD IN“)'),
    p('02', 'Vor dem Start: Die Plattform hält sich als Kreiselkompass ausgerichtet.', 'IMU_CALIBRATION_AND_ALIGNMENT.agc („MM 02“); P11.agc („GYROCOMPASS PRG P02“)', '', 'Folgt von selbst auf P01.'),
    p('03', 'Vor dem Start: Ausrichtung mit der Optik nachprüfen', 'IMU_CALIBRATION_AND_ALIGNMENT.agc („MM 03“); Verb 65', 'OPTICAL VERIFICATION OF PRELAUNCH ALIGNMENT', 'Wird mit Verb 65 gestartet.'),
    p('06', 'Rechner in Bereitschaft schalten', 'IMU_MODE_SWITCHING_ROUTINES.agc', 'TRANSFER THE ISS/CMC FROM THE OPERATE TO THE STANDBY CONDITION'),
    p('07', 'Test der Trägheitsplattform, nur am Boden', 'SYSTEM_TEST_STANDARD_LEAD_INS.agc („MM 07“); Verb 92', 'OPERATE IMU PERFORMANCE TEST (P07)', 'Wird mit Verb 92 gestartet.'),
    p('11', 'Aufstieg in die Erdumlaufbahn überwachen', 'P11.agc („MM 11“)', '', 'Beginnt von selbst beim Abheben, ersatzweise mit Verb 75.'),
    p('17', 'Rendezvous: günstigsten Übergang zur Annäherung suchen', 'TPI_SEARCH.agc; ERASABLE_ASSIGNMENTS.agc', 'TPI SEARCH (P17)'),
    p('20', 'Rendezvous-Navigation', 'P20-P25.agc', 'RENDEZVOUS NAVIGATION PROGRAM 20'),
    p('21', 'Bodenspur eines der beiden Raumschiffe berechnen', 'GROUND_TRACKING_DETERMINATION_PROGRAM.agc', 'GROUND TRACKING DETERMINATION PROGRAM P21'),
    p('22', 'Navigation in der Umlaufbahn anhand von Landmarken', 'P20-P25.agc', 'ORBITAL NAVIGATION PROGRAM 22'),
    p('23', 'Navigation zwischen Erde und Mond mit dem Sextanten', 'P20-P25.agc', 'P23 CISLUNAR MIDCOURSE NAVIGATION'),
    p('27', 'Daten von der Erde übernehmen', 'UPDATE_PROGRAM.agc', 'UPDATE PROGRAM(P27)', 'Wird von den Verben 70 bis 73 gestartet, meist per Funk von der Erde.'),
    p('30', 'Zündung vorbereiten: Zeitpunkt und Geschwindigkeitsänderung kommen von der Crew', 'P30-P37.agc', 'EXTERNAL DELTA-V TARGETTING PROGRAM'),
    p('31', 'Zündung vorbereiten: Der Rechner zielt selbst auf einen Punkt der Bahn.', 'P30-P37.agc', 'P31(GENERAL LAMBERT AIMPOINT GUIDANCE)'),
    p('32', 'Rendezvous, erstes Manöver (CSI) berechnen', 'P32-P33_P72-P73.agc', 'COELLIPTIC SEQUENCE INITIATION (CSI) PROGRAMS (P32 AND P72)'),
    p('33', 'Rendezvous, zweites Manöver (CDH) berechnen', 'P32-P33_P72-P73.agc', 'CONSTANT DELTA HEIGHT (CDH) PROGRAMS (P33 AND P73)'),
    p('34', 'Rendezvous, Übergang zur Annäherung (TPI) berechnen', 'P34-35_P74-75.agc', 'TRANSFER PHASE INITIATION (TPI) PROGRAMS (P34 AND P74)'),
    p('35', 'Rendezvous, Kurskorrektur während der Annäherung', 'P34-35_P74-75.agc', 'RENDEZVOUS MID-COURSE MANEUVER PROGRAMS (P35 AND P75)'),
    p('37', 'Rückkehr zur Erde berechnen', 'P37_P70.agc', 'P37, RETURN TO EARTH'),
    p('38', 'Rendezvous auf stabiler Umlaufbahn, erstes Manöver', 'STABLE_ORBIT.agc', 'STABLE ORBIT RENDEZVOUS PROGRAMS (P38 AND P78)'),
    p('39', 'Rendezvous auf stabiler Umlaufbahn, Kurskorrektur', 'STABLE_ORBIT.agc', 'STABLE ORBIT MIDCOURSE PROGRAM (P39 AND P79)'),
    p('40', 'Zündung des Haupttriebwerks (SPS)', 'P40-P47.agc (P40CSM); P37_P70.agc („SPS PROGRAM (P40)“)'),
    p('41', 'Manöver mit den Steuerdüsen (RCS)', 'P40-P47.agc (P41CSM); P37_P70.agc („RCS PROGRAM (P41)“)'),
    p('47', 'Schub überwachen: mitmessen, was ein Manöver an Geschwindigkeit bringt', 'P40-P47.agc (P47CSM)'),
    p('51', 'Lage der Trägheitsplattform aus Sternpeilungen bestimmen', 'P51-P53.agc', 'P51 -- IMU ORIENTATION DETERMINATION'),
    p('52', 'Trägheitsplattform neu ausrichten', 'P51-P53.agc (PROG52)'),
    p('53', 'Wie P51, mit der Ersatzoptik', 'P51-P53.agc', 'BACK-UP ALIGNMENT PROGRAMS (P53,P54)'),
    p('54', 'Wie P52, mit der Ersatzoptik', 'P51-P53.agc', 'BACK-UP ALIGNMENT PROGRAMS (P53,P54)'),
    p('61', 'Eintritt vorbereiten', 'P61-P67.agc', 'TO CALCULATE AND DISPLAY EMS INITIALIZATION DATA'),
    p('62', 'Eintritt: Trennung vom Servicemodul, Kapsel in Eintrittslage drehen', 'P61-P67.agc', 'TO NOTIFY CREW WHEN GNC SYSTEM IS PREPARED FOR CM/SM SEPARATION'),
    p('63', 'Eintritt: Lage halten und auf 0,05 g warten', 'P61-P67.agc („MM 63“)', 'TO INITIALIZE THE ENTRY EQUATIONS', 'Folgt von selbst auf P62.'),
    p('64', 'Eintritt: Die Flugführung beginnt bei 0,05 g.', 'P61-P67.agc („MM 64“)', 'TO START ENTRY GUIDANCE AT .05G', 'Folgt von selbst auf P63.'),
    p('65', 'Eintritt: gesteuertes Wiederaufsteigen', 'P61-P67.agc („MM 65“)', 'TO CONTINUE ENTRY GUIDANCE, USING THE UP-CONTROL PHASE TO STEER TO A CONTROLLED EXIT CONDITION', 'Vom Rechner gewählt, wenn die Bahn es verlangt.'),
    p('66', 'Eintritt: antriebsloser Bogen über der dichten Luft', 'P61-P67.agc („MM 66“)', 'KEEP CM ATTITUDE IN TRIM TO THE RELATIVE VELOCITY VECTOR', 'Folgt von selbst auf P65.'),
    p('67', 'Eintritt: Endanflug bis zum Fallschirm', 'P61-P67.agc („MM 67“)', 'TO TERMINATE STEERING WHEN THE CM VELOCITY WRT EARTH = 1000 FT/SEC', 'Vom Rechner gewählt.'),
    p('72', 'Wie P32, gerechnet für die Mondfähre', 'P32-P33_P72-P73.agc', 'COELLIPTIC SEQUENCE INITIATION (CSI) PROGRAMS (P32 AND P72)'),
    p('73', 'Wie P33, gerechnet für die Mondfähre', 'P32-P33_P72-P73.agc', 'CONSTANT DELTA HEIGHT (CDH) PROGRAMS (P33 AND P73)'),
    p('74', 'Wie P34, gerechnet für die Mondfähre', 'P34-35_P74-75.agc', 'TRANSFER PHASE INITIATION (TPI) PROGRAMS (P34 AND P74)'),
    p('75', 'Wie P35, gerechnet für die Mondfähre', 'P34-35_P74-75.agc', 'RENDEZVOUS MID-COURSE MANEUVER PROGRAMS (P35 AND P75)'),
    p('76', 'Ein Manöver der Mondfähre in die eigene Bahnrechnung übernehmen', 'P76.agc', 'TARGET DELTA V PROGRAM (P76)'),
    p('77', 'Wie P17, gerechnet für die Mondfähre', 'TPI_SEARCH.agc (P77)'),
    p('78', 'Wie P38, gerechnet für die Mondfähre', 'STABLE_ORBIT.agc', 'STABLE ORBIT RENDEZVOUS PROGRAMS (P38 AND P78)'),
    p('79', 'Wie P39, gerechnet für die Mondfähre', 'STABLE_ORBIT.agc', 'STABLE ORBIT MIDCOURSE PROGRAM (P39 AND P79)'),
  ],
});

// ---- German notes on verbs, nouns and alarms --------------------------------------
//
// A note is shown only where the wording of the listing matches `when`, so that a note written
// for one program can never be attached to a different verb of the other.
const note = (n, when, de, keys) => ({ n, when, de, ...(keys ? { keys } : {}) });
export const VERB_NOTES = Object.freeze([
  note('01', /^DISPLAY OCTAL COMP 1 IN R1/, 'Einmal anzeigen, oktal: erster Wert des Nouns in R1.'),
  note('02', /^DISPLAY OCTAL COMP 2 IN R1/, 'Einmal anzeigen, oktal: zweiter Wert des Nouns in R1.'),
  note('03', /^DISPLAY OCTAL COMP 3 IN R1/, 'Einmal anzeigen, oktal: dritter Wert des Nouns in R1.'),
  note('04', /^DISPLAY OCTAL COMP 1,2 IN R1,R2/, 'Einmal anzeigen, oktal: die ersten beiden Werte in R1 und R2.'),
  note('05', /^DISPLAY OCTAL COMP 1,2,3/, 'Einmal anzeigen, oktal: alle drei Werte. Mit Noun 09 die Alarmcodes.', 'V05N09E'),
  note('06', /^DISPLAY DECIMAL/, 'Einmal anzeigen, dezimal, in der Skala des Nouns.', 'V06N36E'),
  note('07', /^DISPLAY DP DECIMAL/, 'Einmal anzeigen, dezimal mit doppelter Genauigkeit. Nur für Tests.'),
  note('11', /^MONITOR OCTAL COMP 1 IN R1/, 'Laufend anzeigen, oktal: erster Wert in R1, jede Sekunde neu.'),
  note('12', /^MONITOR OCTAL COMP 2 IN R1/, 'Laufend anzeigen, oktal: zweiter Wert in R1.'),
  note('13', /^MONITOR OCTAL COMP 3 IN R1/, 'Laufend anzeigen, oktal: dritter Wert in R1.'),
  note('14', /^MONITOR OCTAL COMP 1,2,? IN R1,R2/, 'Laufend anzeigen, oktal: die ersten beiden Werte.'),
  note('15', /^MONITOR OCTAL COMP 1,2,3/, 'Laufend anzeigen, oktal: alle drei Werte.'),
  note('16', /^MONITOR DECIMAL/, 'Laufend anzeigen, dezimal, jede Sekunde neu. Mit Noun 36 die Uhr.', 'V16N36E'),
  note('17', /^MONITOR DP DECIMAL/, 'Laufend anzeigen, dezimal mit doppelter Genauigkeit. Nur für Tests.'),
  note('21', /^LOAD COMPONENT 1 INTO R1/, 'Laden: den ersten Wert des Nouns eintippen.'),
  note('22', /^LOAD COMPONENT 2 INTO R2/, 'Laden: den zweiten Wert eintippen.'),
  note('23', /^LOAD COMPONENT 3 INTO R3/, 'Laden: den dritten Wert eintippen.'),
  note('24', /^LOAD COMPONENT 1,2,? INTO R1,R2/, 'Laden: die ersten beiden Werte nacheinander eintippen.'),
  note('25', /^LOAD COMPONENT 1,2,3/, 'Laden: alle drei Werte nacheinander eintippen.'),
  note('27', /^DISPLAY FIXED MEMORY/, 'Eine Zelle des Festspeichers anzeigen, oktal.'),
  note('32', /^RECYCLE/, 'Zurück zum Anfang der laufenden Rechnung, als dritte Antwort neben PRO und Verb 34.'),
  note('33', /^PROCEED WITHOUT DSKY INPUTS/, 'Weiter ohne neue Daten. Bewirkt dasselbe wie die Taste PRO.'),
  note('34', /^TERMINATE FUNCTION/, 'Beenden: stoppt einen Monitor, bricht ein Laden ab, beendet eine Anzeige wie die der Prüfsummen.', 'V34E'),
  note('35', /^TEST LIGHTS/, 'Lampentest: Fünf Sekunden lang leuchten alle Ziffern und Lampen.', 'V35E'),
  note('36', /^REQUEST FRESH START/, 'Neustart der Software mit frisch gesetzten Betriebsdaten.'),
  note('37', /^CHANGE PROGRAM/, 'Programm wechseln. Danach blinkt Verb 37 und wartet auf die zwei Ziffern des Programms.', 'V37E00E'),
  note('50', /^PLEASE PERFORM/, 'Bitte des Rechners an die Crew. Mit Noun 25 steht in R1 der Checklisten-Code.'),
  note('55', /^INCREMENT AGC TIME/, 'Uhr des Rechners um eine eingetippte Zeit vor- oder zurückstellen.'),
  note('57', /^PERMIT LANDING RADAR UPDATES/, 'Erlaubt dem Rechner, seine Höhe mit den Daten des Landeradars zu korrigieren.'),
  note('58', /^INHIBIT LANDING RADAR UPDATES/, 'Verbietet dem Rechner, die Daten des Landeradars zu verwenden.'),
  note('69', /^CAUSE RESTART/, 'Löst absichtlich einen Neustart aus, wie nach einem Fehler.'),
  note('82', /^REQUEST ORBIT PARAM DISPLAY/, 'Bahn ausrechnen und anzeigen: höchster und tiefster Punkt.'),
  note('91', /^DISPLAY BANK SUM/, 'Prüfsummen des Festspeichers, Bank für Bank.', 'V91E'),
  note('96', /INTEGRATION AND GO TO P00/, 'Bahnrechnung anhalten und in den Leerlauf gehen.'),
  note('99', /^PLEASE ENABLE ENGINE/, 'Bitte des Rechners, die Zündung freizugeben. PRO gibt sie frei.'),
]);

export const NOUN_NOTES = Object.freeze([
  note('01', /^SPECIFY MACHINE ADDRESS \(FRACTIONAL\)/, 'Eine Speicherzelle, deren Adresse du eintippst. Der Inhalt wird als Bruchteil gelesen.'),
  note('02', /^SPECIFY MACHINE ADDRESS \(WHOLE\)/, 'Eine Speicherzelle, deren Adresse du eintippst. Der Inhalt wird als ganze Zahl gelesen.'),
  note('03', /^SPECIFY MACHINE ADDRESS \(DEGREES\)/, 'Eine Speicherzelle, deren Adresse du eintippst. Der Inhalt wird als Winkel gelesen.'),
  note('06', /^OPTION CODE/, 'Frage des Rechners nach einer Auswahl: R1 nennt die Frage, R2 die Antwort. Siehe Optionscodes.'),
  note('12', /^OPTION CODE/, 'Wie Noun 06, für Fragen der Verben ab 40.'),
  note('09', /^ALARM CODES/, 'Die Alarmcodes: R1 der erste, R2 der zweite, R3 der jüngste seit dem letzten RSET.'),
  note('25', /^CHECKLIST/, 'In R1 steht, was der Rechner von der Crew verlangt. Siehe Checklisten-Codes.'),
  note('27', /^SELF TEST ON\/OFF SWITCH/, 'Schalter des Selbsttests: 10 lässt ihn laufen, 0 hält ihn an.'),
  note('36', /^TIME OF AGC CLOCK/, 'Die Uhr des Rechners: Stunden, Minuten, Sekunden seit dem Abheben.'),
  note('43', /^LATITUDE/, 'Wo das Raumschiff steht oder fliegt: Breite, Länge, Höhe.'),
  note('44', /^APOGEE/, 'Die Bahn: höchster und tiefster Punkt in Seemeilen, dazu TFF, die Zeit des freien Falls.'),
  note('60', /^HORIZONTAL VELOCITY/, 'Landung: Fahrt über Grund, Sinkrate, Höhe.'),
  note('61', /^TIME TO GO IN BRAKING PHASE/, 'Vor der Landung: Dauer der Bremsphase, Zeit bis zur Zündung, seitliche Ablage vom Landeplatz.'),
  note('62', /^ABSOLUTE VALUE OF VELOCITY/, 'Countdown zur Zündung: Geschwindigkeit, Zeit bis zur Zündung, bisher erreichte Geschwindigkeitsänderung.'),
  note('63', /^ABSOLUTE VALUE OF VELOCITY/, 'Bremsphase: Geschwindigkeit, Sinkrate, Höhe.'),
  note('64', /^TIME LEFT FOR REDESIGNATION/, 'Anflug: Sekunden, in denen der Landeplatz noch verlegt werden kann, und der Winkel, unter dem er im Fenster liegt; dazu Sinkrate und Höhe.'),
  note('68', /^SLANT RANGE TO LANDING SITE/, 'Bremsphase: Entfernung zum Landeplatz, Restzeit der Bremsphase, Unterschied zwischen Radarhöhe und gerechneter Höhe.'),
]);

/** Notes on alarm codes, keyed by code; `when` guards against a code that means something else in the other program. */
export const ALARM_NOTES = Object.freeze([
  note('00210', /^IMU NOT OPERATING/, 'Ein Programm braucht die Trägheitsplattform, aber sie läuft nicht.'),
  note('00220', /^IMU NOT ALIGNED/, 'Die Trägheitsplattform läuft, ist aber nicht ausgerichtet.'),
  note('01102', /SELF TEST ERROR/, 'Der Selbsttest hat einen Fehler gefunden.'),
  note('01107', /^PHASE TABLE FAILURE/, 'Der Rechner findet nach dem Einschalten keinen gültigen Zustand im Speicher und beginnt von vorn. Im Simulator ist das der Normalfall: Der löschbare Speicher ist anfangs leer.'),
  note('01201', /^EXECUTIVE OVERFLOW ?- ?NO VAC AREAS/, 'Zu viele Aufgaben gleichzeitig: Kein Arbeitsbereich für eine weitere Rechnung ist frei. Der Rechner startet neu und setzt nur das Wichtige fort.'),
  note('01202', /^EXECUTIVE OVERFLOW ?- ?NO CORE SETS/, 'Zu viele Aufgaben gleichzeitig: Kein Platz für eine weitere Aufgabe ist frei. Der Rechner startet neu und setzt nur das Wichtige fort. Der Alarm der Mondlandung.'),
  note('01203', /^WAITLIST OVERFLOW/, 'Zu viele zeitgesteuerte Aufgaben gleichzeitig.'),
  note('01520', /^V37 REQUEST NOT PERMITTED/, 'Ein Programmwechsel mit Verb 37 ist in diesem Augenblick nicht erlaubt.'),
]);

const noteFor = (notes, n, wording) => notes.find((x) => x.n === n && x.when.test(wording));

// ---- Bedienung ----------------------------------------------------------------------
//
// Every statement about what the computer does was tried on the flight software of both
// spacecraft (scratch scripts with tests/helpers.mjs) before it was written down.
const k = (keys) => `<kbd lang="en">${keys}</kbd>`;
export const BASICS = Object.freeze([
  { id: 'grammar', title: 'Verb und Noun',
    html: `<p>Das DSKY spricht in Zahlenpaaren. Das Verb sagt, was geschehen soll, das Noun, womit. Verb 16 heißt „laufend anzeigen“, Noun 36 ist die Uhr des Rechners. Zusammen lassen sie die Uhr mitlaufen.</p>
<p>Jede Eingabe hat dieselbe Form: ${k('VERB')}, zwei Ziffern, ${k('NOUN')}, zwei Ziffern, ${k('ENTR')}. Erst ${k('ENTR')} führt sie aus; bis dahin kannst du Verb und Noun neu tippen. Im Handbuch steht dafür die Kurzform V16N36E.</p>
${keysHtml('V16N36E')}
<p>Tippst du nur ein Verb und ${k('ENTR')}, gilt das Noun, das schon in der Anzeige steht.</p>` },
  { id: 'keys', title: 'Die Tasten',
    html: `<dl class="mdef">
<div><dt>${k('VERB')}, ${k('NOUN')}</dt><dd>Die nächsten zwei Ziffern sind das Verb oder das Noun.</dd></div>
<div><dt>${k('ENTR')}</dt><dd>Ausführen. Beim Laden von Daten: Zahl abschließen.</dd></div>
<div><dt>${k('+')}, ${k('\u2212')}</dt><dd>Vorzeichen. Es beginnt eine Dezimalzahl.</dd></div>
<div><dt>${k('CLR')}</dt><dd>Löscht das Register, das du gerade lädst, damit du neu tippen kannst.</dd></div>
<div><dt>${k('PRO')}</dt><dd>„Proceed“: weiter. Die Antwort „Ja, einverstanden“ auf eine Frage des Rechners.</dd></div>
<div><dt>${k('KEY REL')}</dt><dd>„Key release“: gibt die Anzeige dem Programm zurück.</dd></div>
<div><dt>${k('RSET')}</dt><dd>„Reset“: löscht die Warnlampen und die gespeicherten Alarmcodes.</dd></div>
</dl>` },
  { id: 'display', title: 'Anzeigen und beobachten',
    html: `<p>Die Verben 01 bis 07 zeigen einen Wert einmal, die Verben 11 bis 17 beobachten ihn: Die Anzeige wird jede Sekunde erneuert. Die Endziffer wählt die Darstellung. 05 und 15 zeigen alle drei Werte oktal, 06 und 16 dezimal.</p>
${keysHtml('V06N36E')}
<p>Die Uhr steht. Mit V16N36E läuft sie. Ein Monitor läuft weiter, auch wenn du etwas anderes aufrufst; dann leuchtet die Lampe KEY REL, und ${k('KEY REL')} holt ihn zurück. V34E beendet ihn.</p>` },
  { id: 'registers', title: 'Drei Register und das gedachte Komma',
    html: `<p>R1, R2 und R3 zeigen je ein Vorzeichen und fünf Ziffern. Ein Komma gibt es nicht. Wo es stünde, legt das Noun fest; die Liste der Nouns nennt es als Skala. XXXX.X heißt eine Stelle hinter dem Komma: +00123 sind 12,3. XXXXX. ist eine ganze Zahl, .XXXXX ein Bruchteil von eins. Zeiten stehen als 00XXX. Stunden, 000XX. Minuten und 0XX.XX Sekunden oder als XXBXX, Minuten und Sekunden mit einer Lücke dazwischen.</p>
<p>Oktale Werte haben kein Vorzeichen und nur die Ziffern 0 bis 7. Alarmcodes, Adressen und Schalterstellungen sind oktal.</p>` },
  { id: 'load', title: 'Daten laden',
    html: `<p>Die Verben 21 bis 25 nehmen Zahlen entgegen: 21 lädt R1, 22 lädt R2, 23 lädt R3, 24 die ersten beiden, 25 alle drei nacheinander. Verb und Noun blinken, das Register wird dunkel und wartet. Tippe zuerst das Vorzeichen, dann fünf Ziffern, dann ${k('ENTR')}. Ohne Vorzeichen gilt die Zahl als oktal; führende Nullen darfst du dann weglassen.</p>
<p>So stellst du die Uhr auf 102 Stunden, 33 Minuten und 20 Sekunden:</p>
${keysHtml('V25N36E+00102E+00033E+02000E')}
<p>Vertippt? ${k('CLR')} leert das Register. V34E bricht das Laden ab. ${k('ENTR')} vor der fünften Ziffer einer Dezimalzahl oder eine 8 in einer Oktalzahl meldet der Rechner mit OPR ERR.</p>` },
  { id: 'program', title: 'Programm wechseln',
    html: `<p>Verb 37 wechselt das Programm. Nach V37E blinkt die 37 und das Noun ist leer: Der Rechner wartet auf zwei Ziffern. P00 ist der Leerlauf.</p>
${keysHtml('V37E00E')}
<p>Die Nummer des laufenden Programms steht oben rechts unter PROG. Eine Nummer, die es nicht gibt, quittiert der Rechner mit OPR ERR. Die Liste steht unter „Programme“.</p>` },
  { id: 'flash', title: 'Wenn Verb und Noun blinken',
    html: `<p>Dann fragt der Rechner etwas und wartet. Drei Antworten gibt es: ${k('PRO')} heißt „einverstanden, weiter“. Neue Daten lädst du mit den Verben 21 bis 25. V34E bricht ab, wo das Programm es zulässt.</p>
<dl class="mdef">
<div><dt>V37 blinkt</dt><dd>Der Rechner will eine Programmnummer.</dd></div>
<div><dt>V50 N25 blinkt</dt><dd>„Please perform“: In R1 steht ein Checklisten-Code, eine Bitte an die Crew. 00062 etwa heißt: Rechner in Bereitschaft schalten. Erledige sie, dann ${k('PRO')}.</dd></div>
<div><dt>V99 blinkt</dt><dd>„Please enable engine“: ${k('PRO')} gibt die Zündung frei.</dd></div>
<div><dt>V04 N06 oder N12 blinkt</dt><dd>Eine Auswahl: R1 nennt die Frage als Optionscode, R2 die Antwort, von der der Rechner ausgeht. ${k('PRO')} übernimmt sie, V22E lädt eine andere.</dd></div>
<div><dt>V06 und ein Noun blinken</dt><dd>Ein Ergebnis zur Kontrolle. ${k('PRO')} bestätigt es.</dd></div>
</dl>` },
  { id: 'lamps', title: 'Lampen und Alarme',
    html: `<dl class="mdef">
<div><dt>PROG</dt><dd>Ein Alarm. V05N09E zeigt die Codes: in R1 den ersten, in R2 den zweiten, in R3 den jüngsten. Erst ablesen, dann ${k('RSET')}, denn ${k('RSET')} löscht in der Originalsoftware Lampe und Codes zugleich.</dd></div>
<div><dt>OPR ERR</dt><dd>„Operator error“: Die Eingabe ergab keinen Sinn, etwa ein Verb, das es nicht gibt. ${k('RSET')} löscht die Lampe.</dd></div>
<div><dt>KEY REL</dt><dd>Das Programm möchte die Anzeige zurück, die du gerade benutzt. ${k('KEY REL')} gibt sie frei.</dd></div>
<div><dt>RESTART</dt><dd>Der Rechner hat neu angesetzt. Nach dem Einschalten im Simulator ist das normal.</dd></div>
<div><dt>COMP ACTY</dt><dd>Der Rechner arbeitet gerade an einer Aufgabe.</dd></div>
</dl>
${keysHtml('V05N09E')}` },
]);

// ---- Abläufe ---------------------------------------------------------------------------
//
// mode: where the procedure can be carried out. 'live' needs the original flight software,
// 'mission' the mission replay, 'both' works in either.
// A step has `keys` (typed for the user on request) or `hold`/`wait` (something only the user
// can do), `see` (what to expect) and, for the test, `expect`: the DSKY snapshot fields the real
// flight software must show after the step (strings are compared exactly, regular expressions
// matched), `after` seconds later (default 1.2).
// tests/manual.test.mjs runs every 'live' and 'both' procedure on the flight software of each
// spacecraft in `crafts` and the landing on the mission model.
const BLANK = '      ';
export const PROCEDURES = Object.freeze([
  { id: 'lamp-test', title: 'Lampentest', mode: 'both', crafts: ['LM', 'CM'],
    intro: 'Vor jedem Flugabschnitt prüfte die Crew, ob jede Ziffer und jede Warnlampe leuchtet.',
    steps: [
      { keys: 'V35E', see: 'Überall stehen Achten: 88 in PROG, VERB und NOUN, +88888 in den Registern. Alle Warnlampen leuchten, OPR ERR und KEY REL blinken.',
        expect: { prog: '88', verb: '88', noun: '88', r1: '+88888', r2: '+88888', r3: '+88888', lamps: { prog: true, temp: true, gimbalLock: true } } },
      { wait: 'Warte fünf Sekunden.', see: 'Die Lampen gehen aus, PROG zeigt wieder das laufende Programm.', after: 6,
        expect: { prog: /^(00|  )$/, lamps: { prog: false, temp: false, oprErr: false } } },
    ],
    note: 'In der Originalsoftware bleiben die Achten in Verb, Noun und Registern stehen, bis die nächste Anzeige sie überschreibt. Das DSKY im Missionsablauf räumt selbst auf.' },
  { id: 'clock', title: 'Uhr ablesen', mode: 'both', crafts: ['LM', 'CM'],
    intro: 'Noun 36 ist die Uhr des Rechners. Im Flug zählt sie die Zeit seit dem Abheben.',
    steps: [
      { keys: 'V16N36E', see: 'R1 zeigt die Stunden, R2 die Minuten, R3 die Sekunden mit Hundertsteln. R3 zählt im Sekundentakt.',
        expect: { verb: '16', noun: '36', r1: /^\+\d{5}$/, r2: /^\+000[0-5]\d$/, r3: /^\+0[0-5]\d{3}$/ } },
      { keys: 'V34E', see: 'Der Monitor endet, die Zahlen bleiben stehen.', expect: { verb: /^(34|  )$/ } },
    ] },
  { id: 'set-clock', title: 'Uhr stellen', mode: 'live', crafts: ['LM', 'CM'],
    intro: 'Verb 25 lädt alle drei Werte eines Nouns nacheinander: hier Stunden, Minuten und Sekunden. Das Beispiel stellt die Uhr auf 102:33:20, kurz vor dem Beginn des Landeanflugs.',
    steps: [
      { keys: 'V25N36E', see: 'Das Verb wechselt auf 21 und blinkt mit dem Noun, R1 ist dunkel: Der Rechner wartet auf die Stunden.', expect: { verb: '21', noun: '36', r1: BLANK } },
      { keys: '+00102E', see: 'R1 zeigt +00102. Das Verb wird 22, R2 ist dunkel: jetzt die Minuten.', expect: { verb: '22', r1: '+00102', r2: BLANK } },
      { keys: '+00033E', see: 'Das Verb wird 23, R3 ist dunkel: jetzt die Sekunden in Hundertsteln.', expect: { verb: '23', r2: '+00033', r3: BLANK } },
      { keys: '+02000E', see: 'Die Uhr ist gestellt. Verb und Noun blinken nicht mehr.', expect: { r1: '+00102', r2: '+00033', r3: '+02000' } },
      { keys: 'V16N36E', see: 'Die Uhr läuft von 102 Stunden, 33 Minuten und 20 Sekunden an weiter.', expect: { verb: '16', r1: '+00102', r2: '+00033', r3: /^\+02\d{3}$/ } },
    ],
    note: 'Die Karte „Originalsoftware“ hat dafür auch einen Knopf: „Uhr auf Missionszeit stellen“.' },
  { id: 'memory', title: 'Eine Speicherzelle ansehen', mode: 'live', crafts: ['LM', 'CM'],
    intro: 'Mit Noun 02 zeigt der Rechner jede Zelle seines Speichers. Die Adresse tippst du oktal. Zelle 25 ist der schnelle Teil der Uhr: Sie zählt Hundertstelsekunden.',
    steps: [
      { keys: 'V01N02E', see: 'Verb und Noun blinken, R3 ist dunkel: Der Rechner fragt nach der Adresse.', expect: { verb: '01', noun: '02', r3: BLANK } },
      { keys: '25E', see: 'R1 zeigt den Inhalt der Zelle oktal, R3 die Adresse.', expect: { r1: /^ [0-7]{5}$/, r3: ' 25   ' } },
      { keys: 'V15N02E25E', see: 'Jetzt als Monitor: R1 zeigt Zelle 25, R2 und R3 die beiden Zellen danach. R1 wächst jede Sekunde um 144 oktal, das sind hundert.', after: 1.6,
        expect: { verb: '15', noun: '02', r1: /^ [0-7]{5}$/, r2: /^ [0-7]{5}$/, r3: /^ [0-7]{5}$/ } },
      { keys: 'V34E', see: 'Der Monitor endet.', expect: { verb: '34' } },
    ] },
  { id: 'program', title: 'Programm wechseln', mode: 'both', crafts: ['LM', 'CM'],
    intro: 'P00 ist der Leerlauf, „Pooh“ für die Astronauten. Im Missionsablauf nimmt das DSKY außer P00 nur das Programm an, das der Flugplan gerade verlangt.',
    steps: [
      { keys: 'V37E', see: 'Die 37 blinkt, das Noun ist leer: Der Rechner wartet auf die Programmnummer.', expect: { verb: '37', noun: '  ' } },
      { keys: '00E', see: 'PROG zeigt 00, Verb und Noun sind dunkel.', after: 2.5, expect: { prog: '00', verb: '  ', lamps: { oprErr: false } } },
    ] },
  { id: 'alarms', title: 'Alarmcodes lesen und löschen', mode: 'both', crafts: ['LM', 'CM'],
    intro: 'Leuchtet PROG, hat der Rechner einen Alarm gespeichert. Nach dem Einschalten der Originalsoftware ist es 01107, im Landeanflug der berühmte 01202. Was ein Code bedeutet, steht unter „Alarmcodes“.',
    fresh: true,
    steps: [
      { keys: 'V05N09E', see: 'R1 zeigt den ersten Alarm, R2 den zweiten, R3 den jüngsten. 00000 heißt: keiner.', expect: { verb: '05', noun: '09', r1: ' 01107', lamps: { prog: true } } },
      { keys: 'R', see: 'RSET löscht die Lampen PROG und RESTART. Die Anzeige bleibt stehen.', expect: { lamps: { prog: false, restart: false } } },
      { keys: 'V05N09E', see: 'In der Originalsoftware hat RSET auch die Codes gelöscht: dreimal 00000. Deshalb erst ablesen, dann RSET.', expect: { r1: ' 00000', r2: ' 00000', r3: ' 00000' } },
    ] },
  { id: 'self-check', title: 'Selbsttest', mode: 'live', crafts: ['LM', 'CM'],
    intro: 'Der Rechner kann sein Rechenwerk und seinen Speicher prüfen, während er sonst nichts zu tun hat. Noun 27 ist der Schalter dafür.',
    steps: [
      { keys: 'V21N27E', see: 'Verb und Noun blinken, R1 ist dunkel: Der Rechner wartet auf die Schalterstellung.', expect: { verb: '21', noun: '27', r1: BLANK } },
      { keys: '10E', see: 'R1 zeigt 10. Der Selbsttest läuft jetzt in Dauerschleife. Solange alles stimmt, siehst du davon nichts; ein Fehler ließe PROG aufleuchten, mit dem Alarmcode 01102.', expect: { r1: ' 10   ', lamps: { prog: false } } },
      { keys: 'V15N02E1366E', see: 'Die Zellen ab 1366 zählen die Durchläufe. R1 steigt etwa zweimal in der Minute.', after: 20, expect: { verb: '15', r1: /^ 0000[1-7]$/, lamps: { prog: false, restart: false } } },
      { keys: 'V21N27E0E', see: 'Schalterstellung 0 hält den Selbsttest an.', expect: { lamps: { prog: false } } },
      { keys: 'V34E', see: 'Der Monitor endet.' },
    ] },
  { id: 'bank-sums', title: 'Prüfsummen des Festspeichers', mode: 'live', crafts: ['LM', 'CM'],
    intro: 'Das Flugprogramm steht in 36 Speicherbänken aus gefädelten Drähten. Verb 91 zählt jede Bank zusammen. Stimmt die Summe, ist kein Bit verloren gegangen.',
    steps: [
      { keys: 'V91E', see: 'Nach ein bis zwei Sekunden blinken Verb 05 und Noun 01. R1 zeigt die Summe der Bank, R2 ihre Nummer, R3 ihr Prüfwort. Die Summe muss gleich der Nummer sein, positiv oder negativ. Bei Bank 0 steht in R1 77777: minus null.', after: 3,
        expect: { verb: '05', noun: '01', r1: /^ (77777|00000)$/, r2: ' 00000' } },
      { keys: 'V33E', see: 'Die nächste Bank: R1 und R2 zeigen 00001.', after: 3, expect: { r1: /^ (00001|77776)$/, r2: ' 00001' } },
      { keys: 'P', see: 'PRO geht genauso zur nächsten Bank: 00002.', after: 3, expect: { r1: /^ (00002|77775)$/, r2: ' 00002' } },
      { keys: 'V34E', see: 'Beendet die Prüfung. Die Anzeige wird dunkel.', after: 2, expect: { verb: '  ', r1: BLANK } },
    ] },
  { id: 'fresh-start', title: 'Neustart der Software', mode: 'live', crafts: ['LM', 'CM'],
    intro: 'Verb 36 setzt die Software in ihren Anfangszustand: kein Programm, keine Anzeige, keine Alarme. Die Uhr läuft weiter.',
    steps: [
      { keys: 'V36E', see: 'Die Anzeige ist leer, auch unter PROG. Warnlampen sind aus.', after: 2, expect: { prog: '  ', verb: '  ', noun: '  ', r1: BLANK, lamps: { prog: false } } },
      { keys: 'V37E00E', see: 'P00: Der Rechner ist wieder im Leerlauf.', after: 2.5, expect: { prog: '00' } },
    ],
    note: 'Den harten Weg gibt es auf der Karte „Originalsoftware“: „Aus- und einschalten“ löst den Alarm 01107 aus.' },
  { id: 'option-lm', title: 'Eine Auswahl beantworten', mode: 'live', crafts: ['LM'],
    intro: 'Verb 82 rechnet die Bahn aus: höchster und tiefster Punkt. Vorher fragt der Rechner mit einem Optionscode, für welches der beiden Raumschiffe.',
    steps: [
      { keys: 'V82E', see: 'Verb 04 und Noun 12 blinken. In R1 steht der Optionscode 00002: welches Raumschiff? R2 schlägt 00001 vor, das eigene.', after: 2, expect: { verb: '04', noun: '12', r1: ' 00002', r2: ' 00001' } },
      { keys: 'V22E', see: 'Verb 22 lädt R2. Das Register ist dunkel und wartet.', expect: { verb: '22', r2: BLANK } },
      { keys: '2E', see: 'R2 zeigt 00002, das andere Raumschiff: Columbia. Verb 04 blinkt wieder.', expect: { verb: '04', r1: ' 00002', r2: ' 00002' } },
      { keys: 'P', see: 'PRO übernimmt die Auswahl. Verb 16 und Noun 44 zeigen die Bahn. Stehen keine Bahndaten im Speicher, sind es sinnlose Zahlen wie +99999.', after: 4, expect: { verb: '16', noun: '44' } },
      { keys: 'P', see: 'PRO beendet die Anzeige.', after: 3, expect: { verb: '  ', noun: '  ', lamps: { prog: false } } },
    ] },
  { id: 'option-cm', title: 'Eine Auswahl beantworten und ein Abbruch', mode: 'live', crafts: ['CM'],
    intro: 'Verb 82 rechnet die Bahn aus: höchster und tiefster Punkt. Vorher fragt der Rechner mit einem Optionscode, für welches der beiden Raumschiffe. Mit leerem Speicher zeigt Comanche danach, wie ein Abbruch aussieht.',
    steps: [
      { keys: 'V82E', see: 'Verb 04 und Noun 12 blinken. In R1 steht der Optionscode 00002: welches Raumschiff? R2 schlägt 00001 vor, das eigene.', after: 2, expect: { verb: '04', noun: '12', r1: ' 00002', r2: ' 00001' } },
      { keys: 'V22E', see: 'Verb 22 lädt R2. Das Register ist dunkel und wartet.', expect: { verb: '22', r2: BLANK } },
      { keys: '2E', see: 'R2 zeigt 00002, das andere Raumschiff: die Mondfähre. Verb 04 blinkt wieder.', expect: { verb: '04', r1: ' 00002', r2: ' 00002' } },
      { keys: 'P', see: 'PRO übernimmt die Auswahl. Stehen keine Bahndaten im Speicher, scheitert die Rechnung: PROG leuchtet, die Programmnummer erlischt, Verb 37 blinkt und verlangt ein neues Programm.', after: 4, expect: { prog: '  ', verb: '37', lamps: { prog: true } } },
      { keys: 'V05N09E', see: 'Alarm 01302: eine Wurzel aus einer negativen Zahl. In der Liste ist er als Abbruch markiert.', expect: { noun: '09', r1: ' 01302' } },
      { keys: 'R', see: 'RSET löscht die Lampe.', expect: { lamps: { prog: false } } },
      { keys: 'V37E00E', see: 'Zurück in den Leerlauf.', after: 2.5, expect: { prog: '00' } },
    ] },
  // Waking up from standby is a restart of the machine (GOJAM), the only one in these procedures.
  { id: 'standby', title: 'Bereitschaft: der Rechner schläft', mode: 'live', crafts: ['LM', 'CM'], restarts: 1,
    intro: 'Programm 06 schaltet den Rechner in Bereitschaft, um Strom zu sparen. Hier siehst du eine Bitte des Rechners mit Verb 50 und Noun 25.',
    steps: [
      { keys: 'V37E06E', see: 'PROG zeigt 06. Verb 50 und Noun 25 blinken, in R1 steht der Checklisten-Code 00062: Rechner ausschalten.', after: 2.5, expect: { prog: '06', verb: '50', noun: '25', r1: ' 00062' } },
      { hold: 'Halte PRO etwa zwei Sekunden gedrückt.', see: 'Die Anzeige wird dunkel, die Lampe STBY leuchtet.', seconds: 2, after: 2, expect: { dark: true, lamps: { stby: true } } },
      { hold: 'Halte PRO noch einmal zwei Sekunden gedrückt.', see: 'Der Rechner wacht auf. Verb 37 blinkt: Er will wissen, welches Programm laufen soll.', seconds: 2, after: 2, expect: { dark: false, verb: '37', lamps: { stby: false } } },
      { keys: '00E', see: 'P00, Leerlauf.', after: 2.5, expect: { prog: '00' } },
    ] },
  { id: 'landing', title: 'Die Landung, wie die Crew sie tippte', mode: 'mission', crafts: ['LM'],
    intro: 'Dieser Ablauf gehört in den Missionsablauf: Wähle in der Leiste der Flugphasen „Landeanflug“. Die Uhr hält an jeder Stelle an, an der du tippen musst.',
    steps: [
      { keys: 'V37E63E', see: 'PROG zeigt 63, die Bremsphase. Verb 06 und Noun 61 blinken: Dauer der Bremsphase, Zeit bis zur Zündung, seitliche Ablage.', expect: { prog: '63', verb: '06', noun: '61' } },
      { keys: 'P', see: 'PRO bestätigt die Zündrechnung. Der Countdown läuft mit Noun 62.', expect: { noun: '62' } },
      { keys: 'P', see: 'Fünf Sekunden vor der Zündung blinkt Verb 99. PRO gibt das Triebwerk frei. Danach zeigt Noun 63 Geschwindigkeit, Sinkrate und Höhe.', expect: { prog: '63', noun: '63' } },
      { keys: 'V57E', see: 'Knapp fünf Minuten nach der Zündung hat das Landeradar den Boden erfasst. Verb 57 erlaubt dem Rechner, seine Höhe damit zu korrigieren.', expect: { lamps: { oprErr: false } } },
      { keys: 'V16N68E', see: 'R1 Entfernung zum Landeplatz, R2 Restzeit der Bremsphase, R3 Unterschied zwischen Radarhöhe und gerechneter Höhe.', expect: { verb: '16', noun: '68' } },
      { keys: 'V05N09E', see: 'PROG leuchtet: Alarm. In R1 steht 01202.', expect: { verb: '05', noun: '09', r1: ' 01202' } },
      { keys: 'RK', see: 'Houston: „We’re go on that alarm.“ RSET löscht die Lampe, KEY REL bringt die Flugführung zurück auf die Anzeige.', expect: { noun: /^6[34]$/, lamps: { prog: false } } },
      { keys: 'V37E68E', see: 'Nach dem Aufsetzen: P68 bestätigt die Landung und zeigt, wo Eagle steht.', expect: { prog: '68' } },
    ],
    note: 'Im Flug fragte Luminary in P63 noch mehr, als der Missionsablauf zeigt. Nach Noun 61 blinkte Verb 50 Noun 25 mit dem Checklisten-Code 00014: PRO hätte die Plattform fein ausgerichtet, ENTR übersprang das. Stand die Radarantenne falsch, folgte der Code 00500. Die Originalsoftware allein, ohne angeschlossene Geräte, antwortet auf V37E63E mit einem Alarm. Im Modus „Echte Landung“ sind Trägheitsplattform, Radar und Triebwerk simuliert, und Luminary fliegt wirklich: siehe den nächsten Ablauf.' },
  { id: 'real-landing', title: 'Die echte Landung: Luminary fliegt selbst', mode: 'landing', crafts: ['LM'],
    intro: 'Wähle über dem DSKY „Echte Landung“. Der Bordcomputer startet mit Eagles Speicherstand 15 Minuten vor der Zündung; Programm 63 läuft schon. Was du siehst, rechnet die Originalsoftware aus den simulierten Messwerten von Trägheitsplattform und Landeradar.',
    steps: [
      { hold: 'Stelle den Schalter PGNS mode control auf AUTO.', see: 'Der Autopilot des Rechners darf jetzt die Steuerdüsen benutzen.' },
      { keys: 'P', see: 'Verb 50 Noun 18 blinkt mit den drei Winkeln der Brennlage. PRO lässt den Rechner die Fähre dorthin drehen.' },
      { keys: 'E', see: 'Verb 50 Noun 18 blinkt wieder: Die Lage ist erreicht. Nach ENTR rechnet der Rechner gut eine Minute lang (COMP ACTY), dann zählt Noun 62 die Zeit bis zur Zündung herunter.' },
      { hold: 'Schalte das Abstiegstriebwerk scharf: Descent engine ARM.', see: 'Ohne diesen Schalter kann der Rechner nicht zünden.' },
      { keys: 'P', see: '35 Sekunden vor der Zündung wird die Anzeige dunkel, 7,5 Sekunden vorher feuern vier Steuerdüsen, 5 Sekunden vorher blinkt Verb 99. PRO gibt das Triebwerk frei. Nach der Zündung zeigt Noun 63 Geschwindigkeit, Sinkrate und Höhe.' },
      { keys: 'V57E', see: 'Knapp sechs Minuten nach der Zündung erlöschen ALT und VEL: Das Landeradar hat den Boden erfasst. Erst Verb 57 erlaubt dem Rechner, die Radardaten zu verwenden.' },
      { hold: 'Zum Selbstfliegen in Programm 64: ATT HOLD, dann ein Klick am Sinkratenschalter.', see: 'PROG zeigt 66. Der Rechner hält nur noch die Sinkrate, die Lage steuerst du mit dem Knüppel (Pfeiltasten). Lässt du AUTO stehen, landet Programm 65 selbst.' },
      { hold: 'Nach dem Aufsetzen: Descent engine STOP.', see: 'Das Triebwerk ist aus, die Zündkreise sind gesichert.' },
      { keys: 'V37E68E', see: 'Programm 68 bestätigt die Landung. Nach etwa einer halben Minute blinkt Verb 06 Noun 43: Breite, Länge und Höhe des Landeplatzes.' },
      { keys: 'P', see: 'PRO schließt Programm 68 ab.' },
    ],
    note: 'Steht der Schalter Rendezvous-Radar auf SLEW wie am 20. Juli 1969, speist die Simulation die Zählimpulse des falsch geschalteten Radars ein. Sie kosten den Rechner rund 15 % seiner Zeit, und er meldet die Alarme 1201 und 1202 dann selbst; wann und wie oft, hängt empfindlich von dieser Last ab. Lies sie mit Verb 05 Noun 09 ab und quittiere mit RSET; KEY REL bringt die Flugführung zurück auf die Anzeige.' },
]);

const MODE_LABEL = { both: 'Geht im Missionsablauf und in der Originalsoftware', live: 'Braucht die Originalsoftware', mission: 'Gehört in den Missionsablauf', landing: 'Gehört in den Modus „Echte Landung“' };

// ---- sections ----------------------------------------------------------------------------

const en = (text, cls = 'entry__en') => `<p class="${cls}" lang="en">${escapeHtml(text)}</p>`;
const de = (text) => `<p class="entry__de">${escapeHtml(text)}</p>`;
const head = (kind, no) => `<dt><span class="entry__kind">${kind}</span> <span class="entry__no">${escapeHtml(no)}</span></dt>`;
const plain = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;/g, ' ');
/** Lower case and without the sign that typographers and keyboards disagree on. */
const fold = (s) => String(s).toLowerCase().replace(/\u2212/g, '-').replace(/\s+/g, ' ').trim();

const ALARM_MARK = {
  LM: { '*': 'Abbruch mit Neustart der Software', '**': 'Schwerer Abbruch: Das laufende Programm endet.', P: 'Vorrang-Alarm' },
  CM: { '*': 'Abbruch' },
};
const CHECKLIST_ACTION = { 'KEY IN': 'Daten eintippen', SWITCH: 'Schalter umlegen', PERFORM: 'Aufgabe beginnen oder beenden', PROCEED: 'Antwort mit PRO', ENTER: 'Antwort mit ENTR' };

/**
 * The handbook of one spacecraft as data: sections, each a list of entries with the HTML to show
 * and the text to search.
 * @param {'LM'|'CM'} craft
 * @param {object} ref the program's reference JSON
 */
export function buildSections(craft, ref) {
  const info = CRAFT_INFO[craft];
  const entry = (id, numbers, html, extra = '') => ({ id, numbers, html, text: fold(`${numbers.join(' ')} ${plain(html)} ${extra}`) });
  const selectable = new Set(ref.programs ?? []);

  const basics = BASICS.map((b) => entry(`basics-${b.id}`, [], `<section class="prose"><h4>${b.title}</h4>${b.html}</section>`));

  const procedures = PROCEDURES.filter((x) => x.crafts.includes(craft)).map((x) => {
    const steps = x.steps.map((s) => `<li>${s.keys ? keysHtml(s.keys) : `<p class="proc__do">${escapeHtml(s.hold ?? s.wait)}</p>`}<p class="proc__see">${escapeHtml(s.see)}</p></li>`).join('');
    return entry(`proc-${x.id}`, [], `<section class="proc"><h4>${escapeHtml(x.title)}</h4><p class="proc__mode proc__mode--${x.mode}">${MODE_LABEL[x.mode]}</p>`
      + `<p class="proc__intro">${escapeHtml(x.intro)}</p><ol class="proc__steps">${steps}</ol>${x.note ? `<p class="proc__note">${escapeHtml(x.note)}</p>` : ''}</section>`,
    x.steps.map((s) => s.keys ?? '').join(' '));
  });

  const verbs = Object.entries(ref.verbs ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([n, wording]) => {
    const extra = noteFor(VERB_NOTES, n, wording);
    return entry(`verb-${n}`, [n, `v${n}`, `verb ${n}`], `<div class="entry">${head('Verb', n)}<dd>${en(wording)}${extra ? de(extra.de) : ''}${extra?.keys ? keysHtml(extra.keys) : ''}</dd></div>`);
  });

  const nouns = Object.entries(ref.nouns ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([n, noun]) => {
    const extra = noteFor(NOUN_NOTES, n, noun.title);
    const parts = noun.components.length > 1
      ? `<ul class="entry__regs">${noun.components.map((c, i) => `<li><b>R${i + 1}</b><span><span lang="en">${escapeHtml(c.name)}</span> <code lang="en">${escapeHtml(c.scale)}</code></span></li>`).join('')}</ul>`
      : noun.components[0] ? `<ul class="entry__regs"><li><b>Skala</b><span><code lang="en">${escapeHtml(noun.components[0].scale)}</code></span></li></ul>` : '';
    return entry(`noun-${n}`, [n, `n${n}`, `noun ${n}`], `<div class="entry">${head('Noun', n)}<dd>${en(noun.title)}${parts}${extra ? de(extra.de) : ''}</dd></div>`);
  });

  const programs = PROGRAM_LIST[craft].map((x) => {
    const how = selectable.has(x.n) ? keysHtml(`V37E${x.n}E`) : `<p class="entry__meta">${escapeHtml(x.how ?? 'Nicht mit Verb 37 wählbar.')}</p>`;
    return entry(`prog-${x.n}`, [x.n, `p${x.n}`, `programm ${x.n}`, `prog ${x.n}`], `<div class="entry">${head('Programm', x.n)}<dd>${de(x.de)}${x.en ? en(x.en) : ''}${how}</dd></div>`);
  });

  const alarms = (ref.alarms ?? []).map((a, i) => {
    const extra = noteFor(ALARM_NOTES, a.code, a.text);
    const mark = a.mark ? `<span class="entry__mark">${escapeHtml(ALARM_MARK[craft][a.mark] ?? a.mark)}</span>` : '';
    const meta = [a.setBy ? `Gesetzt von <span lang="en">${escapeHtml(a.setBy)}</span>` : '', a.routine ? `über <span lang="en">${escapeHtml(a.routine)}</span>` : ''].filter(Boolean).join(', ');
    // Crews and flight controllers said "1202"; the leading zero is only on the display.
    return entry(`alarm-${a.code}-${i}`, [a.code, a.code.replace(/^0+/, '')], `<div class="entry">${head('Alarm', a.code)}<dd>${en(a.text)}${mark}${extra ? de(extra.de) : ''}${meta ? `<p class="entry__meta">${meta}</p>` : ''}</dd></div>`);
  });

  const checklist = (ref.checklist ?? []).map((c, i) => entry(`check-${c.code}-${i}`, [c.code, c.code.replace(/^0+/, '')],
    `<div class="entry">${head('Code', c.code)}<dd>${en(`${c.action}: ${c.text}`)}<p class="entry__de">${escapeHtml(CHECKLIST_ACTION[c.action] ?? '')}</p>`
    + `${c.programs ? `<p class="entry__meta">Verlangt von <span lang="en">${escapeHtml(c.programs)}</span></p>` : ''}</dd></div>`));

  const options = (ref.options ?? []).map((o) => entry(`option-${o.code}`, [o.code, o.code.replace(/^0+/, '')],
    `<div class="entry">${head('Code', o.code)}<dd>${en(o.purpose)}<ul class="entry__regs"><li><b>R2</b><span><code lang="en">${escapeHtml(o.input)}</code></span></li></ul>`
    + `<p class="entry__meta">Gefragt von <span lang="en">${escapeHtml(o.programs)}</span>. Gilt für <span lang="en">${escapeHtml(o.applicability)}</span>.</p></dd></div>`));

  const legend = Object.entries(ref.alarmLegend ?? {}).map(([mark, text]) => `<span lang="en">${escapeHtml(mark)} ${escapeHtml(text)}</span>`).join('<br>');
  const denotes = Object.entries(ref.checklistLegend ?? {}).map(([word, text]) => `<span lang="en">${escapeHtml(word)} ${escapeHtml(text)}</span>`).join('<br>');
  const listing = `dem Listing von ${info.title}`;

  return [
    { id: 'basics', title: 'Bedienung', counted: false, entries: basics,
      intro: `<p>So bedienst du das DSKY, die Anzeige und Tastatur des Bordcomputers von ${info.name}. Alle Beispiele kannst du dir vortippen lassen.</p>` },
    { id: 'procedures', title: 'Abläufe', counted: true, entries: procedures,
      intro: '<p>Schritt für Schritt zum Selbertippen. Jeder Ablauf wurde an der Originalsoftware oder am Missionsablauf nachgeprüft.</p>' },
    { id: 'verbs', title: 'Verben', counted: true, list: true, entries: verbs,
      intro: `<p>Alle Verben aus ${listing}, im Wortlaut des Originals. Die Verben bis 37 gehören zum Anzeigeprogramm selbst, die ab 40 starten Routinen des Flugprogramms.</p>` },
    { id: 'nouns', title: 'Nouns', counted: true, list: true, entries: nouns,
      intro: `<p>Alle Nouns aus ${listing}. Hat ein Noun mehrere Werte, steht bei jedem Register, was es zeigt und in welcher Skala. Ein „B“ in der Skala ist eine leere Stelle.</p>` },
    { id: 'programs', title: 'Programme', counted: true, list: true, entries: programs,
      intro: `<p>Die Programme von ${info.title}. Welche Nummern Verb 37 annimmt, steht in einer Tabelle des Flugprogramms. Die deutschen Beschreibungen sind unsere, die englischen Zeilen stehen so in den Kommentaren des Listings.</p>` },
    { id: 'alarms', title: 'Alarmcodes', counted: true, list: true, entries: alarms,
      intro: `<p>Die Alarmtabelle aus ${listing}. Abgelesen wird mit V05N09E.</p>${legend ? `<p class="section__legend">${legend}</p>` : ''}` },
    { id: 'checklist', title: 'Checklisten-Codes', counted: true, list: true, entries: checklist,
      intro: `<p>Blinken Verb 50 und Noun 25, steht in R1 einer dieser Codes: eine Bitte des Rechners an die Crew.</p>${denotes ? `<p class="section__legend">${denotes}</p>` : ''}` },
    { id: 'options', title: 'Optionscodes', counted: true, list: true, entries: options,
      intro: `<p>Blinken Verb 04 und Noun 06 oder Noun 12, nennt R1 die Frage und R2 die Antwort, die der Rechner vorschlägt. Die Liste nennt zu jedem Code, in welchen Programmfamilien er gilt: Sundance, Colossus, Luminary.</p>${ref.optionNote ? `<p class="section__legend"><span lang="en">${escapeHtml(ref.optionNote)}</span></p>` : ''}` },
  ];
}

/**
 * Entries of all sections that contain every word of the query. Entries whose number is the
 * query itself come first within their section, and their sections before the others; the
 * reference lists come before the chapters and procedures.
 * @returns {{section: object, entries: object[]}[]} sections with at least one hit
 */
export function searchSections(sections, query) {
  const words = fold(query).split(' ').filter(Boolean);
  if (!words.length) return [];
  const whole = fold(query);
  const groups = sections.map((section) => {
    const hits = section.entries.filter((e) => words.every((w) => e.text.includes(w)));
    const exact = hits.filter((e) => e.numbers.includes(whole));
    return { section, exact: exact.length, entries: [...exact, ...hits.filter((e) => !exact.includes(e))] };
  }).filter((group) => group.entries.length);
  // Whoever types "1202" wants the alarm before anything that mentions it, and an entry of a list
  // before a whole procedure in which the word occurs once.
  const rank = (g) => (g.exact ? 0 : g.section.list ? 1 : 2);
  return groups.sort((a, b) => rank(a) - rank(b)).map(({ section, entries }) => ({ section, entries }));
}

// ---- the page ---------------------------------------------------------------------------------

const OPR_ERR_MISSION = 'OPR ERR: Im Missionsablauf kennt das DSKY nur die Anzeigen der aktuellen Flugphase. In der Originalsoftware geht alles. RSET löscht die Lampe.';
const OPR_ERR_LIVE = 'OPR ERR: Diese Eingabe ergibt für das Flugprogramm keinen Sinn. RSET löscht die Lampe.';
const HISTORY_LENGTH = 30;

/**
 * Wire the handbook dialog and the command line to the page.
 * @param {object} hooks
 * @param {(shorthand: string) => void} hooks.typeKeys types a key sequence on the DSKY
 * @param {() => 'LM'|'CM'} hooks.craft whose DSKY the page shows
 * @param {() => 'mission'|'live'} hooks.source who drives the DSKY
 * @param {(craft: 'LM'|'CM') => object|undefined} hooks.reference the program's reference JSON, once loaded
 * @param {() => import('./agc/dsky-decode.js').DskySnapshot} hooks.snapshot what the DSKY shows at this moment
 */
export function initManual(hooks) {
  const send = initCommandLine(hooks);
  initDialog(hooks, send);
}

function initCommandLine(hooks) {
  const form = document.getElementById('cmd');
  const input = document.getElementById('cmd-input');
  const error = document.getElementById('cmd-error');
  const status = document.getElementById('cmd-status');
  const history = [];
  let cursor = 0;          // index into history; history.length is the line being written
  let draft = '';
  let oprErrSeen = -Infinity;
  let streak = 0;
  let statusIsOprErr = false;

  const showError = (message) => {
    error.textContent = message;
    error.hidden = !message;
    input.setAttribute('aria-invalid', String(Boolean(message)));
  };

  /** Type a sequence on the DSKY. Returns false, with the reason on the page, if it cannot be read. */
  const send = (text) => {
    const parsed = parseKeys(text);
    if (!parsed.ok) {
      showError(parsed.error);
      return false;
    }
    showError('');
    if (history.at(-1) !== parsed.shorthand) history.push(parsed.shorthand);
    if (history.length > HISTORY_LENGTH) history.shift();
    cursor = history.length;
    draft = '';
    hooks.typeKeys(parsed.shorthand);
    statusIsOprErr = false;
    status.innerHTML = `Getippt: <span lang="en">${escapeHtml(parsed.names.map((n) => (n === '-' ? '\u2212' : n)).join(' '))}</span>`;
    return true;
  };

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (send(input.value)) input.value = '';
    else input.focus();
  });
  input.addEventListener('input', () => { if (!error.hidden) showError(''); });
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    if (!history.length) return;
    e.preventDefault();
    if (cursor === history.length) draft = input.value;
    cursor = Math.max(0, Math.min(history.length, cursor + (e.key === 'ArrowUp' ? -1 : 1)));
    input.value = cursor === history.length ? draft : history[cursor];
    showError('');
    input.setSelectionRange(input.value.length, input.value.length);
  });

  // The lamp may come on whichever way the keys were pressed, so it is watched rather than
  // tied to the command line. It flashes: it counts as lit for a moment after it was last
  // seen. The lamp test lights it too, with every other warning lamp, and is nobody's mistake.
  setInterval(() => {
    const now = performance.now();
    const { lamps } = hooks.snapshot();
    const lampTest = lamps.temp && lamps.gimbalLock && lamps.tracker;
    // Seen twice in a row: the lamps of the lamp test do not all come on in the same instant.
    streak = lamps.oprErr && !lampTest ? streak + 1 : 0;
    if (streak >= 2) oprErrSeen = now;
    const lit = now - oprErrSeen < 1200;
    if (lit) {
      const message = hooks.source() === 'mission' ? OPR_ERR_MISSION : OPR_ERR_LIVE;
      if (status.textContent !== message) status.textContent = message;
      statusIsOprErr = true;
    } else if (statusIsOprErr) {
      status.textContent = '';
      statusIsOprErr = false;
    }
    status.classList.toggle('cmd__status--warn', statusIsOprErr);
  }, 250);

  return (shorthand) => send(shorthand);
}

function initDialog(hooks, send) {
  const dialog = document.getElementById('manual');
  const opener = document.getElementById('manual-open');
  const sheet = dialog.querySelector('.manual__sheet');
  const body = document.getElementById('manual-body');
  const nav = document.getElementById('manual-sections');
  const search = document.getElementById('manual-q');
  const count = document.getElementById('manual-count');
  const sub = document.getElementById('manual-sub');
  const craftButtons = { LM: document.getElementById('manual-lm'), CM: document.getElementById('manual-cm') };

  let craft = null;
  let pageCraft = null;    // whose DSKY the page showed when the handbook was last opened
  let current = 'basics';
  let sections = null;
  let builtFor = null;
  let waiting = null;
  let scrolled = 0;        // where the reader was: "Eintippen" closes the handbook, the next step is a reopening away

  function load() {
    const ref = hooks.reference(craft);
    clearTimeout(waiting);
    if (!ref) {
      sections = null;
      builtFor = null;
      waiting = setTimeout(() => { if (dialog.open) render(); }, 400);   // the lists are still on their way
      return;
    }
    if (builtFor !== ref) {
      sections = buildSections(craft, ref);
      builtFor = ref;
    }
  }

  function render() {
    load();
    const info = CRAFT_INFO[craft];
    for (const [who, button] of Object.entries(craftButtons)) button.setAttribute('aria-pressed', String(who === craft));
    const shown = hooks.craft();
    sub.textContent = `DSKY von ${info.name}, ${info.kind}. Flugprogramm ${info.title}.`
      + (shown !== craft ? ` Auf der Seite ist gerade das DSKY von ${CRAFT_INFO[shown].name} zu sehen; „Eintippen“ tippt dort.` : '');
    if (!sections) {
      nav.innerHTML = '';
      body.innerHTML = '<p class="manual__empty">Die Listen aus dem Listing werden geladen.</p>';
      count.textContent = '';
      return;
    }
    const query = search.value.trim();
    const groups = query ? searchSections(sections, query) : null;
    const hits = new Map((groups ?? []).map((g) => [g.section.id, g.entries.length]));

    nav.innerHTML = sections.map((s) => {
      const n = groups ? (hits.get(s.id) ?? 0) : s.counted ? s.entries.length : null;
      const label = groups ? `, ${n} Treffer` : n !== null ? `, ${n} Einträge` : '';
      return `<li><button type="button" data-section="${s.id}"${!groups && s.id === current ? ' aria-current="true"' : ''}${groups && !n ? ' disabled' : ''}>`
        + `<span>${s.title}</span>${n !== null ? `<span class="manual__n" aria-hidden="true">${n}</span>` : ''}<span class="sr-only">${label}</span></button></li>`;
    }).join('');

    if (groups) {
      const total = groups.reduce((sum, g) => sum + g.entries.length, 0);
      const summary = total === 0 ? `Kein Treffer für „${query}“` : `${total} Treffer für „${query}“ in ${groups.length === 1 ? 'einem Abschnitt' : `${groups.length} Abschnitten`}`;
      count.textContent = `${summary}.`;
      body.innerHTML = `<p class="manual__summary">${escapeHtml(summary)}</p>`
        + (total === 0 ? '<p class="manual__empty">Suche nach einer Nummer wie 1202, V37 oder N36 oder nach einem Wort wie „Uhr“ oder „radar“. Die Listen des Originals sind englisch.</p>' : '')
        + groups.map((g) => `<section class="manual__group" id="manual-${g.section.id}"><h3 tabindex="-1">${g.section.title}</h3>${listHtml(g.section, g.entries)}</section>`).join('');
      mark(body, query);
    } else {
      const s = sections.find((x) => x.id === current) ?? sections[0];
      // Which procedures can be carried out depends on who drives the DSKY at the moment.
      const now = s.id !== 'procedures' ? '' : hooks.source() === 'mission'
        ? '<p class="section__now">Gerade steuert der Missionsablauf das DSKY. Was die Originalsoftware braucht, beantwortet es mit OPR ERR; der Umschalter sitzt über dem DSKY.</p>'
        : '<p class="section__now">Gerade steuert die Originalsoftware das DSKY.</p>';
      count.textContent = '';
      body.innerHTML = `<section class="manual__group" id="manual-${s.id}"><h3>${s.title}</h3><div class="section__intro">${s.intro}${now}</div>${listHtml(s, s.entries)}</section>`;
    }
  }

  const listHtml = (section, entries) => (section.list
    ? `<dl class="entries">${entries.map((e) => e.html).join('')}</dl>`
    : entries.map((e) => e.html).join(''));

  /** Mark the words of the query in the text of the results. */
  function mark(root, query) {
    const words = fold(query).split(' ').filter((w) => w.length > 1);
    if (!words.length) return;
    const pattern = new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gi');
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const texts = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.parentElement.closest('.sr-only, .mkeys, .manual__summary, h3')) texts.push(node);
    }
    for (const node of texts) {
      const text = node.nodeValue;
      const found = [...text.matchAll(pattern)];
      if (!found.length) continue;
      const pieces = document.createDocumentFragment();
      let from = 0;
      for (const m of found) {
        pieces.append(text.slice(from, m.index));
        const hit = document.createElement('mark');
        hit.textContent = m[0];
        pieces.append(hit);
        from = m.index + m[0].length;
      }
      pieces.append(text.slice(from));
      node.replaceWith(pieces);
    }
  }

  function open() {
    // The handbook follows the page to the other spacecraft, but otherwise stays where it was left.
    const shown = hooks.craft();
    if (shown !== pageCraft) {
      craft = pageCraft = shown;
      scrolled = 0;
    }
    render();
    const top = scrolled;
    dialog.showModal();
    sheet.scrollTop = top;
    // A phone would answer a focused search field with its keyboard, over half the handbook.
    (window.matchMedia('(pointer: fine)').matches ? search : document.getElementById('manual-title')).focus();
  }

  opener.addEventListener('click', open);
  document.getElementById('manual-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => opener.focus({ preventScroll: true }));
  // A click on the backdrop lands on the dialog element itself. Releasing the mouse there after
  // selecting text in the handbook must not close it.
  let pressedOn = null;
  dialog.addEventListener('pointerdown', (e) => { pressedOn = e.target; });
  dialog.addEventListener('click', (e) => { if (e.target === dialog && pressedOn === dialog) dialog.close(); });
  // Keys pressed in the handbook must not reach the page's DSKY shortcuts.
  for (const type of ['keydown', 'keyup']) dialog.addEventListener(type, (e) => e.stopPropagation());

  sheet.addEventListener('scroll', () => { if (dialog.open) scrolled = sheet.scrollTop; }, { passive: true });

  for (const [who, button] of Object.entries(craftButtons)) {
    button.addEventListener('click', () => {
      craft = who;
      render();
      sheet.scrollTop = 0;
    });
  }
  let debounce = null;
  // A search field answers Escape by emptying itself. Here Escape closes the handbook, wherever the focus is.
  search.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    dialog.close();
  });
  search.addEventListener('input', () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => {
      render();
      sheet.scrollTop = 0;
    }, 120);
  });
  nav.addEventListener('click', (e) => {
    const id = e.target.closest('button')?.dataset.section;
    if (!id) return;
    if (search.value.trim()) {
      // While searching, the list of sections jumps to that section's hits.
      const group = document.getElementById(`manual-${id}`);
      group?.scrollIntoView({ block: 'start' });
      group?.querySelector('h3')?.focus({ preventScroll: true });
      return;
    }
    current = id;
    render();
    sheet.scrollTop = 0;
    nav.querySelector(`[data-section="${id}"]`)?.focus();
  });
  body.addEventListener('click', (e) => {
    const keys = e.target.closest('[data-keys]')?.dataset.keys;
    if (!keys) return;
    dialog.close();
    send(keys);
    document.getElementById('dsky')?.scrollIntoView({ block: 'center', behavior: 'auto' });
  });
}
