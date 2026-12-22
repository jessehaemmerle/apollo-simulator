# Apollo-11-Simulator

Die Apollo-11-Mission zum Nachspielen im Browser – vom Countdown bis zur Wasserung.
Mit Visualisierung jeder Flugphase, dem DSKY (Anzeige und Tastatur des Bordcomputers)
im Originallayout und einem Landeanflug, den du selbst fliegen kannst.

Grundlage ist die originale Flugsoftware aus
[chrislgarry/Apollo-11](https://github.com/chrislgarry/Apollo-11): Luminary 099 für die
Mondfähre Eagle und Comanche 055 für das Kommandomodul Columbia.

## Starten

```bash
npm start          # http://localhost:8080/
```

Es gibt keinen Build-Schritt und keine Abhängigkeiten. Die Seite besteht aus statischen
Dateien und läuft auf jedem Webserver (ES-Module brauchen `http://`, nicht `file://`).

## Was man tun kann

**Missionsablauf.** Die Missionsuhr läuft in Echtzeit oder im Zeitraffer bis 5000-fach. An
den Stellen, an denen die Crew etwas eintippen musste, hält die Uhr an: Programm wählen
(`VERB 37 ENTR 63 ENTR`), Zündung freigeben (`PRO`), Alarm ablesen (`VERB 05 NOUN 09 ENTR`).
Eine Karte erklärt jeden Schritt; auf Wunsch tippt die Crew selbst.

**Landeanflug.** Programm 63 bremst, Programm 64 fliegt an, die Alarme 1202 und 1201 kommen
zu ihren historischen Zeiten. Am Ende zielt der Autopilot auf ein Geröllfeld. Dann kannst du
in Programm 66 selbst landen – Pfeiltasten für Sinkrate und Neigung –, Armstrong fliegen
lassen oder zusehen, was der Autopilot anrichtet.

**Originalsoftware.** Ein Umschalter am DSKY hängt es an einen emulierten Apollo Guidance
Computer, der das Flugprogramm ausführt. Lampentest, Missionsuhr, Programmwechsel,
Alarmcodes, Selbsttest und Speicher-Prüfsummen laufen durch den Code von 1969. Daneben
steht, in welcher Routine der Rechner gerade arbeitet – mit der passenden Stelle aus dem
Original-Listing.

**Echte Landung.** Hier fliegt die Originalsoftware selbst. Trägheitsplattform, Landeradar,
Abstiegstriebwerk und Steuerdüsen sind simuliert und an den emulierten Bordcomputer
angeschlossen; er startet mit Eagles Speicherstand 15 Minuten vor der Zündung. Du bist die Crew:
`PRO` auf die blinkenden Anzeigen, Triebwerk scharf schalten, `VERB 57 ENTR` für das Landeradar.
Bleibt der Schalter auf AUTO, landet Programm 65; mit ATT HOLD und einem Klick am
Sinkratenschalter fliegst du in Programm 66 selbst. Steht der Rendezvous-Radar-Schalter auf
SLEW wie 1969, entstehen die Alarme 1201 und 1202 von selbst.

Unter dem DSKY steht jeweils im Wortlaut des Listings, was Verb, Noun und die drei
Register bedeuten.

**Handbuch.** Der Knopf „Handbuch“ öffnet das Nachschlagewerk zum DSKY des Raumschiffs, das
gerade zu sehen ist: eine kurze Einführung in die Bedienung, Abläufe zum Selbertippen, dazu
alle Verben, Nouns, Programme, Alarm-, Checklisten- und Optionscodes von Luminary 099 oder
Comanche 055. Die Listen stammen aus dem Listing und stehen im englischen Wortlaut da; ein
Suchfeld findet Nummern („1202“, „V37“, „N36“) und Wörter. Jede Tastenfolge im Handbuch hat
einen Knopf „Eintippen“. Was das Handbuch über eine Tastenfolge sagt, prüfen die Tests an der
Originalsoftware nach.

**Tastenfolge.** In das Feld unter dem DSKY schreibst du selbst, was getippt werden soll:
`V16N36E` oder ausgeschrieben `VERB 16 NOUN 36 ENTR`. Es gelten V, N, E, P (PRO), C (CLR),
R (RSET), K (KEY REL), die Ziffern, `+` und `-`; Groß- und Kleinschreibung und Leerzeichen
sind egal. Pfeil nach oben holt frühere Eingaben zurück. Im Missionsablauf kennt das DSKY nur
die Anzeigen der aktuellen Flugphase und antwortet sonst mit OPR ERR; in der Originalsoftware
geht alles.

## Was echt ist und was nicht

| | |
|---|---|
| Flugsoftware im Modus „Originalsoftware“ | Echt. Die Kernspeicherabbilder stammen aus den Oktal-Abschriften der Original-Listings; jede der 36 Speicherbänke beider Programme besteht ihre Prüfsumme. |
| Emulator | Eigene JavaScript-Umsetzung nach dem Vorbild von Virtual AGC (`yaAGC`). Er besteht den Selbsttest der Flugsoftware (Rechenwerk, Speicher, Prüfsummen). |
| Quelltext und Speicherabbild | Passen zusammen: Aus den Quelltexten berechnete Adressen stimmen in 18 735 (Luminary) und 16 241 (Comanche) geprüften Befehlen ohne Abweichung mit dem Speicherabbild überein. |
| DSKY im Modus „Missionsablauf“ | Nachgebildet. Die Tastenlogik folgt dem Original, die Zahlen kommen aus dem Missionsmodell. Verb-Noun-Kombinationen und Skalierungen sind dem Listing entnommen. |
| Flugbahn | Näherung aus Kepler-Bahnen, verankert an den Zeiten des Missionsberichts. Die Anziehung des Mondes auf dem Hin- und Rückweg ist nicht modelliert. |
| Landeanflug im Modus „Missionsablauf“ | Bremsphase und Anflug folgen einem Referenzprofil aus den Ansagen der Crew. Ab Programm 66 wird physikalisch gerechnet (Mondschwerkraft, Schub, Treibstoff). |
| Modus „Echte Landung“: der Rechner | Echt. Luminary 099 navigiert, führt und regelt selbst. Nach dem Laden des Speicherstands wirkt die Simulation nur über Kanäle, Zählimpulse, Unterbrechungen und Tasten auf ihn. |
| Modus „Echte Landung“: die Geräte | Simuliert und vereinfacht: Mond als glatte Kugel mit Punktmassen-Schwerkraft, ideales Landeradar ohne Rauschen und Aussetzer (von Beginn an eingeschaltet), Triebwerk mit linearem Schub, ideale Steuerdüsen, starres Aufsetzen ohne Federbeine. Das Geröllfeld am Westkrater existiert nur in der Zeichnung und im Urteil über die Landung. |
| Modus „Echte Landung“: die Welt | Idealisiert nach den Annahmen der Flugsoftware: Massenverteilung, Schub, Düsenmomente, Radarskalierung, Mondradius am Landeplatz und Monddrehung stammen aus ihren eigenen Konstanten und ihrem Speicherstand. Abweichungen zwischen Modell und Wirklichkeit, mit denen die echte Software 1969 zurechtkommen musste, fehlen also weitgehend. Geprüft ist nur: Liegt der Boden 1500 m höher oder tiefer als der Rechner glaubt, landet er dank Radar trotzdem. |
| Programmalarme 1201/1202 | Die Alarmcodes schreibt die Flugsoftware selbst, wenn ihr die Rechenzeit ausgeht. Die Ursache ist nachgebildet, nicht simuliert: In Stellung SLEW speist die Simulation Zählimpulse mit der Höchstrate der Radar-Winkelgeber ein (12 800 pro Sekunde, 15 % der Rechenzeit). Anzahl und Zeitpunkt der Alarme hängen empfindlich von dieser einen Annahme ab; bei 13 % kommt nur noch einer. |
| Radarwerte und Steuerknüppel | Werden wie bei NASSP direkt in die Zählregister des Rechners geschrieben statt als einzelne Impulse; das kostet den Rechner hier keine Zeit. |
| Startzustand der echten Landung | Speicherstand von Eagle 15 Minuten vor der Zündung aus einem Szenario des [NASSP](https://github.com/orbiternassp/NASSP)-Projekts, also aus einer simulierten Mission, nicht vom Flug 1969. Zündzeit, Drosselzeitpunkt und Landeort weichen deshalb etwas vom historischen Flug ab. |

## Aufbau

```
index.html, css/            Seite und Gestaltung
src/agc/                    Emulator, Speicherabbild-Lader, DSKY-Dekoder (ohne DOM, in Node testbar)
src/dsky/                   DSKY als Bauteil der Seite
src/mission/                Zeitleiste, Bahnmodell, Abstieg, Missions-DSKY, Ablaufsteuerung
src/viz/                    Szenen (Canvas)
src/sim/                    Trägheitsplattform, Landeradar, Triebwerk, Steuerdüsen, Fahrzeug (ohne DOM)
src/landing-ui.js           Cockpit und Hinweiskarte der echten Landung
src/lab.js, src/app.js      Originalsoftware-Modus und Verdrahtung
src/manual.js, css/manual.css   Handbuch und Tastenfolge-Feld
roms/                       Speicherabbilder, Symboltabellen, Listen aus den Listings (erzeugt)
tools/                      Erzeuger für roms/, lokaler Server
third_party/Apollo-11/      Quelltext der Flugsoftware (gemeinfrei), Stand d2474c7
third_party/virtualagc/     Oktal-Abschriften der Kernspeicher (gemeinfrei)
third_party/nassp/          Eagles Rechner- und Fahrzeugzustand vor der Zündung (GPL-2.0)
```

## Tests

```bash
npm test             # Emulator, Flugsoftware, Missionsmodell, Abstieg, DSKY, Handbuch, echte Landung
LANDING_FULL=1 node --test tests/landing-sim.test.mjs   # dazu: Handlandung in P66 und die Alarme (1 Minute)
npm run test:e2e     # Rauchtest im Browser (braucht Playwright mit Chromium)
```

Die Dateien unter `roms/` lassen sich neu erzeugen:

```bash
node tools/build-ropes.mjs       # Speicherabbilder, mit Prüfsummenkontrolle
node tools/build-symbols.mjs     # Symboltabellen, mit Abgleich gegen die Speicherabbilder
node tools/build-reference.mjs   # Verben, Nouns, Alarm-, Checklisten- und Optionscodes, wählbare Programme
node tools/build-padload.mjs     # Startzustand der echten Landung aus dem NASSP-Szenario
```

Für Hosting-Dienste, die die rund 170 einzelnen `.agc`-Dateien nicht ausliefern, packt
`node tools/bundle-sources.mjs` die Listings in je eine Datei `roms/<Programm>.sources.json`.
Die Seite fragt zuerst die Einzeldateien an und greift sonst auf das Bündel zurück.

## Tastatur

Ziffern, `V` Verb, `N` Noun, `Enter` ENTR, `P` PRO, `C` CLR, `R` RSET, `K` KEY REL,
`+` und `-`. Im Handflug: Pfeil hoch/runter für die Sinkrate, links/rechts für die Neigung.
Die Kürzel lassen sich unter dem DSKY abschalten.

## Quellen und Lizenzen

- Flugsoftware: MIT Instrumentation Laboratory, 1969; gemeinfrei.
  Quelltext über [chrislgarry/Apollo-11](https://github.com/chrislgarry/Apollo-11).
- Kernspeicher-Abschriften und Vorbild für den Emulator:
  [Virtual AGC](https://github.com/virtualagc/virtualagc) von Ronald Burkey und Mitwirkenden
  (`yaAGC`: GPL-2.0-or-later).
- Startzustand der echten Landung und Vorbild für die Geräteschnittstellen:
  [NASSP](https://github.com/orbiternassp/NASSP), Project Apollo für Orbiter (GPL-2.0).
- Zeiten und Funkverkehr: NASA, Apollo 11 Mission Report und Air-to-Ground-Transkript.
- Schriften: Jost und Courier Prime (SIL Open Font License), siehe `fonts/`.
- Dieser Simulator: GPL-3.0-or-later, siehe `LICENSE`.
