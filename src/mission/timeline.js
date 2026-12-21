// The flight of Apollo 11 as a timeline. Times are ground elapsed time (GET) in
// seconds from lift-off, 16 July 1969, 13:32:00 UTC, taken from the NASA
// mission report and the air-to-ground transcript.

export const LAUNCH_UTC = Date.UTC(1969, 6, 16, 13, 32, 0);

/** Ground elapsed time in seconds from hours, minutes and seconds. */
export const get = (h, m = 0, s = 0) => h * 3600 + m * 60 + s;

/** "hhh:mm:ss", with a leading minus before lift-off. */
export function formatGet(t) {
  const sign = t < 0 ? '-' : '';
  const a = Math.floor(Math.abs(t));
  const pad = (n, w) => String(n).padStart(w, '0');
  return `${sign}${pad(Math.floor(a / 3600), 3)}:${pad(Math.floor(a / 60) % 60, 2)}:${pad(a % 60, 2)}`;
}

/** UTC date for a GET, e.g. for "20. Juli 1969, 20:17:40 UTC". */
export function utcAt(t) {
  return new Date(LAUNCH_UTC + t * 1000);
}

export const T = Object.freeze({
  ORBIT: get(0, 11, 49),
  TLI_ON: get(2, 44, 16),
  TLI_OFF: get(2, 50, 3),
  SOI: get(61, 39, 55),
  LOI1: get(75, 49, 50),
  LOI1_OFF: get(75, 55, 48),
  LOI2: get(80, 11, 36),
  UNDOCK: get(100, 12, 0),
  DOI: get(101, 36, 14),
  PDI: get(102, 33, 5),
  TOUCHDOWN: get(102, 45, 40),
  FIRST_STEP: get(109, 24, 15),
  LM_LIFTOFF: get(124, 22, 1),
  LM_ORBIT: get(124, 29, 15),
  DOCKING: get(128, 3, 0),
  LM_JETTISON: get(130, 9, 31),
  TEI: get(135, 23, 42),
  TEI_OFF: get(135, 26, 13),
  ENTRY: get(195, 3, 6),
  SPLASHDOWN: get(195, 18, 35),
});

export const MISSION_START = -600;
export const MISSION_END = T.SPLASHDOWN + 600;

/**
 * @typedef {object} Phase
 * @property {string} id
 * @property {string} title
 * @property {number} start GET in seconds
 * @property {number} end
 * @property {'CM'|'LM'} craft whose DSKY the crew is working
 * @property {string} scene which visualisation shows this phase
 * @property {string} summary
 * @property {{prog: string, verb?: string, noun?: string}} display what the computer shows by itself
 */

/** @type {Phase[]} */
export const PHASES = [
  {
    id: 'prelaunch', title: 'Countdown', start: MISSION_START, end: 0, craft: 'CM', scene: 'ascent',
    summary: 'Startrampe 39A, Kennedy Space Center. Die Saturn V ist betankt, die Plattform richtet sich nach der Erddrehung aus.',
    display: { prog: '02' },
  },
  {
    id: 'ascent', title: 'Start', start: 0, end: T.ORBIT, craft: 'CM', scene: 'ascent',
    summary: 'Drei Stufen der Saturn V bringen Columbia und Eagle in knapp zwölf Minuten in die Erdumlaufbahn. Der Bordcomputer überwacht den Aufstieg in Programm 11.',
    display: { prog: '11', verb: '06', noun: '62' },
  },
  {
    id: 'earthOrbit', title: 'Erdumlaufbahn', start: T.ORBIT, end: T.TLI_ON, craft: 'CM', scene: 'earthOrbit',
    summary: 'Anderthalb Umläufe in 185 km Höhe. Crew und Bodenkontrolle prüfen alle Systeme, bevor es zum Mond geht.',
    display: { prog: '00' },
  },
  {
    id: 'tli', title: 'Einschuss zum Mond', start: T.TLI_ON, end: T.TLI_OFF, craft: 'CM', scene: 'earthOrbit',
    summary: 'Die dritte Stufe zündet ein zweites Mal und beschleunigt in knapp sechs Minuten auf 10,8 km/s.',
    display: { prog: '47', verb: '16', noun: '83' },
  },
  {
    id: 'translunar', title: 'Flug zum Mond', start: T.TLI_OFF, end: T.LOI1, craft: 'CM', scene: 'cislunar',
    summary: 'Drei Tage antriebsloser Flug. Columbia dreht um, koppelt an Eagle an und zieht die Fähre aus der Raketenstufe.',
    display: { prog: '00' },
  },
  {
    id: 'loi', title: 'Einschwenken in die Mondumlaufbahn', start: T.LOI1, end: T.LOI2 + 17, craft: 'CM', scene: 'lunarOrbit',
    summary: 'Hinter dem Mond, ohne Funkkontakt, bremst das Haupttriebwerk sechs Minuten lang. Eine zweite kurze Zündung macht die Bahn fast kreisförmig.',
    display: { prog: '40', verb: '06', noun: '40' },
  },
  {
    id: 'lunarOrbit', title: 'Mondumlaufbahn', start: T.LOI2 + 17, end: T.UNDOCK, craft: 'CM', scene: 'lunarOrbit',
    summary: 'Armstrong und Aldrin steigen in die Fähre um und nehmen sie in Betrieb. Collins bleibt in Columbia.',
    display: { prog: '00' },
  },
  {
    id: 'lmOrbit', title: 'Eagle fliegt allein', start: T.UNDOCK, end: T.PDI, craft: 'LM', scene: 'lunarOrbit',
    summary: 'Abkoppeln, Sichtprüfung, dann eine 30-Sekunden-Zündung hinter dem Mond: Der tiefste Bahnpunkt sinkt auf 15 km.',
    display: { prog: '00' },
  },
  {
    id: 'descent', title: 'Landeanflug', start: T.PDI, end: T.TOUCHDOWN, craft: 'LM', scene: 'descent',
    summary: 'Zwölfeinhalb Minuten vom Zünden des Abstiegstriebwerks bis zum Aufsetzen im Meer der Ruhe.',
    display: { prog: '63', verb: '06', noun: '63' },
  },
  {
    id: 'surface', title: 'Auf dem Mond', start: T.TOUCHDOWN, end: T.LM_LIFTOFF, craft: 'LM', scene: 'surface',
    summary: '21 Stunden und 36 Minuten auf der Oberfläche, davon gut zweieinhalb Stunden außerhalb der Fähre.',
    display: { prog: '68', verb: '06', noun: '43' },
  },
  {
    id: 'lunarAscent', title: 'Rückstart und Rendezvous', start: T.LM_LIFTOFF, end: T.DOCKING, craft: 'LM', scene: 'lunarOrbit',
    summary: 'Die Aufstiegsstufe startet von der Landestufe als Startrampe und holt Columbia in dreieinhalb Stunden ein.',
    display: { prog: '12', verb: '06', noun: '63' },
  },
  {
    id: 'lunarOrbit2', title: 'Wieder vereint', start: T.DOCKING, end: T.TEI, craft: 'CM', scene: 'lunarOrbit',
    summary: 'Mondgestein und Crew wechseln in Columbia. Eagle wird abgestoßen und bleibt in der Mondumlaufbahn zurück.',
    display: { prog: '00' },
  },
  {
    id: 'transearth', title: 'Heimflug', start: T.TEI, end: T.ENTRY, craft: 'CM', scene: 'cislunar',
    summary: 'Zweieinhalb Minuten Zündung hinter dem Mond, dann zweieinhalb Tage Fall zurück zur Erde.',
    display: { prog: '00' },
  },
  {
    id: 'entry', title: 'Wiedereintritt', start: T.ENTRY, end: T.SPLASHDOWN, craft: 'CM', scene: 'entry',
    summary: 'Mit 11 km/s trifft die Kapsel auf die Atmosphäre. Der Computer steuert über den Rollwinkel, wie tief sie eintaucht.',
    display: { prog: '64', verb: '06', noun: '74' },
  },
  {
    id: 'recovery', title: 'Wasserung', start: T.SPLASHDOWN, end: MISSION_END, craft: 'CM', scene: 'entry',
    summary: 'Columbia schwimmt im Pazifik, 24 km vom Flugzeugträger USS Hornet entfernt.',
    display: { prog: '67', verb: '16', noun: '67' },
  },
];

export function phaseAt(t) {
  for (const p of PHASES) if (t < p.end) return p;
  return PHASES[PHASES.length - 1];
}

/**
 * @typedef {object} MissionEvent
 * @property {string} id
 * @property {number} t GET in seconds
 * @property {string} title
 * @property {string} [text]
 * @property {{who: string, line: string}} [quote] words from the air-to-ground loop, in the original
 * @property {boolean} [major] shown as a stop on the timeline
 */

/** @type {MissionEvent[]} */
export const EVENTS = [
  { id: 'liftoff', t: 0, major: true, title: 'Abheben', text: 'Fünf F-1-Triebwerke mit zusammen 34 Meganewton Schub heben 2940 Tonnen von der Rampe.',
    quote: { who: 'Startkontrolle', line: 'Lift-off! We have a lift-off, 32 minutes past the hour. Lift-off on Apollo 11.' } },
  { id: 'tower', t: 13, title: 'Turm frei', text: 'Die Rakete rollt und neigt sich auf Kurs 72° Ost.',
    quote: { who: 'Armstrong', line: "Roger. We got a roll program." } },
  { id: 'maxq', t: 83, title: 'Größter Staudruck', text: 'In 13 km Höhe ist die aerodynamische Last am höchsten.' },
  { id: 'staging1', t: 162, title: 'Erste Stufe ausgebrannt', text: 'Stufentrennung in 67 km Höhe bei 2,8 km/s. Die zweite Stufe zündet.',
    quote: { who: 'Armstrong', line: 'Staging and ignition.' } },
  { id: 'tower-jett', t: 197, title: 'Rettungsturm abgeworfen' },
  { id: 'staging2', t: 548, title: 'Zweite Stufe ausgebrannt', text: 'Die dritte Stufe übernimmt für die letzten zweieinhalb Minuten.' },
  { id: 'orbit', t: T.ORBIT, major: true, title: 'Erdumlaufbahn erreicht', text: '186 mal 183 Kilometer – fast genau wie geplant.',
    quote: { who: 'Armstrong', line: 'Shutdown ... 101.4 by 103.6.' } },
  { id: 'go-tli', t: get(2, 26, 38), title: 'Freigabe für den Einschuss',
    quote: { who: 'Houston', line: 'Apollo 11, this is Houston. You are go for TLI.' } },
  { id: 'tli', t: T.TLI_ON, major: true, title: 'Einschuss zum Mond', text: 'Die dritte Stufe brennt 5 Minuten 47 Sekunden.' },
  { id: 'tli-off', t: T.TLI_OFF, title: 'Brennschluss', text: '10,84 km/s – genug, um bis zum Mond zu steigen.',
    quote: { who: 'Armstrong', line: 'Hey, Houston, Apollo 11. That Saturn gave us a magnificent ride.' } },
  { id: 'sep', t: get(3, 15, 23), title: 'Columbia löst sich', text: 'Collins dreht das Schiff um 180° und fliegt zurück zur Raketenstufe, in deren Spitze Eagle sitzt.' },
  { id: 'dock1', t: get(3, 24, 3), title: 'Angekoppelt an Eagle' },
  { id: 'extract', t: get(4, 17, 3), title: 'Eagle herausgezogen', text: 'Das Gespann ist komplett. Die leere Stufe wird auf eine Bahn um die Sonne geschickt.' },
  { id: 'mcc2', t: get(26, 44, 58), title: 'Kurskorrektur', text: 'Drei Sekunden Haupttriebwerk ändern die Geschwindigkeit um 6,4 m/s. Es bleibt die einzige Korrektur auf dem Hinweg.' },
  { id: 'tv', t: get(55, 8, 0), title: 'Fernsehen aus dem All', text: '96 Minuten Farbübertragung, erstmals auch aus dem Inneren der Mondfähre.' },
  { id: 'soi', t: T.SOI, title: 'Der Mond zieht stärker', text: '345 000 km von der Erde: Von hier an überwiegt die Anziehung des Mondes.' },
  { id: 'loi1', t: T.LOI1, major: true, title: 'Bremsen in die Mondumlaufbahn', text: 'Zündung über der Rückseite, 5 Minuten 57 Sekunden. Insgesamt bleibt das Schiff rund 34 Minuten ohne Funkkontakt.' },
  { id: 'loi2', t: T.LOI2, title: 'Bahn wird kreisförmig', text: '17 Sekunden Zündung: 122 mal 100 Kilometer.' },
  { id: 'undock', t: T.UNDOCK, major: true, title: 'Eagle koppelt ab',
    quote: { who: 'Armstrong', line: 'The Eagle has wings.' } },
  { id: 'doi', t: T.DOI, title: 'Abstiegsbahn', text: '30 Sekunden Abstiegstriebwerk hinter dem Mond senken den tiefsten Bahnpunkt auf 15 km.' },
  { id: 'go-pdi', t: get(102, 28, 8), title: 'Freigabe zum Landeanflug',
    quote: { who: 'Houston (über Columbia)', line: 'Eagle, Houston. If you read, you\u2019re go for powered descent.' } },
  { id: 'pdi', t: T.PDI, major: true, title: 'Zündung zum Landeanflug', text: 'Programm 63: Das Triebwerk bremst die Bahngeschwindigkeit von 1,7 km/s ab.' },
  { id: 'alarm1', t: get(102, 38, 22), title: 'Programmalarm 1202',
    text: 'Der Rechner meldet Überlast und startet seine Aufgaben neu. Die Führung läuft weiter.',
    quote: { who: 'Armstrong', line: 'Program alarm ... It\u2019s a 1202.' } },
  { id: 'alarm-go', t: get(102, 38, 53), title: 'Houston gibt weiter frei',
    quote: { who: 'Houston', line: 'Roger. We got you – we\u2019re go on that alarm.' } },
  { id: 'p64', t: get(102, 41, 32), title: 'Programm 64', text: 'Die Fähre richtet sich auf, das Landegebiet kommt ins Fenster.',
    quote: { who: 'Aldrin', line: 'P64.' } },
  { id: 'alarm2', t: get(102, 42, 19), title: 'Programmalarm 1201',
    quote: { who: 'Houston', line: 'Roger. 1201 alarm. We\u2019re go. Same type. We\u2019re go.' } },
  { id: 'p66', t: get(102, 43, 20), title: 'Armstrong übernimmt', text: 'Der Autopilot zielt auf ein Feld voller Felsbrocken. Armstrong fliegt in Programm 66 von Hand darüber hinweg.' },
  { id: 'sixty', t: get(102, 45, 2), title: 'Noch 60 Sekunden Treibstoff',
    quote: { who: 'Houston', line: '60 seconds.' } },
  { id: 'touchdown', t: T.TOUCHDOWN, major: true, title: 'Gelandet',
    text: '20. Juli 1969, 20:17:40 UTC. 0,67° Nord, 23,47° Ost, Meer der Ruhe.',
    quote: { who: 'Armstrong', line: 'Houston, Tranquility Base here. The Eagle has landed.' } },
  { id: 'houston-reply', t: get(102, 46, 6), title: 'Houston atmet auf',
    quote: { who: 'Houston', line: 'Roger, Twan– Tranquility. We copy you on the ground. You got a bunch of guys about to turn blue. We\u2019re breathing again. Thanks a lot.' } },
  { id: 'stay', t: get(102, 47, 30), title: 'Bleiben oder starten', text: 'Houston prüft die Systeme und gibt frei: Eagle bleibt vorerst auf dem Mond.' },
  { id: 'hatch', t: get(109, 7, 33), title: 'Luke offen' },
  { id: 'first-step', t: T.FIRST_STEP, major: true, title: 'Der erste Schritt',
    text: '21. Juli 1969, 02:56:15 UTC.',
    quote: { who: 'Armstrong', line: 'That\u2019s one small step for man, one giant leap for mankind.' } },
  { id: 'aldrin', t: get(109, 43, 16), title: 'Aldrin betritt den Mond',
    quote: { who: 'Aldrin', line: 'Beautiful view! ... Magnificent desolation.' } },
  { id: 'flag', t: get(110, 9, 43), title: 'Flagge aufgestellt' },
  { id: 'eva-end', t: get(111, 39, 13), title: 'Ausstieg beendet', text: '21,5 kg Gestein und Staub sind an Bord. Seismometer und Laserreflektor bleiben zurück.' },
  { id: 'lm-liftoff', t: T.LM_LIFTOFF, major: true, title: 'Start vom Mond', text: 'Das Aufstiegstriebwerk brennt 7 Minuten 15 Sekunden.',
    quote: { who: 'Aldrin', line: 'Nine, eight, seven, six, five, abort stage, engine arm, ascent, proceed.' } },
  { id: 'lm-orbit', t: T.LM_ORBIT, title: 'Eagle in der Umlaufbahn', text: '17 mal 83 Kilometer. Jetzt beginnt die Aufholjagd.' },
  { id: 'dock2', t: T.DOCKING, major: true, title: 'Wieder angekoppelt' },
  { id: 'jettison', t: T.LM_JETTISON, title: 'Eagle abgestoßen' },
  { id: 'tei', t: T.TEI, major: true, title: 'Zündung zum Heimflug', text: '2 Minuten 31 Sekunden, wieder über der Rückseite des Mondes.',
    quote: { who: 'Apollo 11', line: 'Time to open up the LRL doors, Charlie.' } },
  { id: 'mcc5', t: get(150, 29, 57), title: 'Kurskorrektur', text: 'Elf Sekunden mit den Steuerdüsen, 1,5 m/s.' },
  { id: 'cm-sep', t: get(194, 49, 13), title: 'Versorgungsteil abgetrennt', text: 'Nur die 5,5 Tonnen schwere Kapsel kehrt zurück.' },
  { id: 'entry', t: T.ENTRY, major: true, title: 'Eintritt in die Atmosphäre', text: '122 km Höhe, 11,03 km/s.' },
  { id: 'blackout', t: get(195, 3, 24), title: 'Funkstille', text: 'Glühendes Plasma umhüllt die Kapsel. Die Verzögerung steigt bis auf 6,5 g.' },
  { id: 'drogues', t: get(195, 12, 6), title: 'Bremsfallschirme', text: 'In 7 km Höhe.' },
  { id: 'mains', t: get(195, 13, 0), title: 'Hauptfallschirme', text: 'Drei Schirme von 25 m Durchmesser.' },
  { id: 'splashdown', t: T.SPLASHDOWN, major: true, title: 'Wasserung',
    text: '24. Juli 1969, 16:50:35 UTC. 13°19\u2032 Nord, 169°09\u2032 West.',
    quote: { who: 'Armstrong', line: 'Everything\u2019s okay. Our checklist is complete. Awaiting swimmers.' } },
];

/** The latest event at or before t, or null before the first one. */
export function lastEventAt(t) {
  let found = null;
  for (const e of EVENTS) {
    if (e.t > t) break;
    found = e;
  }
  return found;
}
