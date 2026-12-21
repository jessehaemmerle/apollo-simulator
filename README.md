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

Unter dem DSKY steht jeweils im Wortlaut des Listings, was Verb, Noun und die drei
Register bedeuten.

## Was echt ist und was nicht

| | |
|---|---|
| Flugsoftware im Modus „Originalsoftware“ | Echt. Die Kernspeicherabbilder stammen aus den Oktal-Abschriften der Original-Listings; jede der 36 Speicherbänke beider Programme besteht ihre Prüfsumme. |
| Emulator | Eigene JavaScript-Umsetzung nach dem Vorbild von Virtual AGC (`yaAGC`). Er besteht den Selbsttest der Flugsoftware (Rechenwerk, Speicher, Prüfsummen). |
| Quelltext und Speicherabbild | Passen zusammen: Aus den Quelltexten berechnete Adressen stimmen in 18 735 (Luminary) und 16 241 (Comanche) geprüften Befehlen ohne Abweichung mit dem Speicherabbild überein. |
| DSKY im Modus „Missionsablauf“ | Nachgebildet. Die Tastenlogik folgt dem Original, die Zahlen kommen aus dem Missionsmodell. Verb-Noun-Kombinationen und Skalierungen sind dem Listing entnommen. |
| Flugbahn | Näherung aus Kepler-Bahnen, verankert an den Zeiten des Missionsberichts. Die Anziehung des Mondes auf dem Hin- und Rückweg ist nicht modelliert. |
| Landeanflug | Bremsphase und Anflug folgen einem Referenzprofil aus den Ansagen der Crew. Ab Programm 66 wird physikalisch gerechnet (Mondschwerkraft, Schub, Treibstoff). |

Den Landeanflug fliegt hier nicht die Originalsoftware: Dafür müssten Trägheitsplattform,
Landeradar, Triebwerk und die Startwerte des Speichers mitsimuliert werden.

## Aufbau

```
index.html, css/            Seite und Gestaltung
src/agc/                    Emulator, Speicherabbild-Lader, DSKY-Dekoder (ohne DOM, in Node testbar)
src/dsky/                   DSKY als Bauteil der Seite
src/mission/                Zeitleiste, Bahnmodell, Abstieg, Missions-DSKY, Ablaufsteuerung
src/viz/                    Szenen (Canvas)
src/lab.js, src/app.js      Originalsoftware-Modus und Verdrahtung
roms/                       Speicherabbilder, Symboltabellen, Verb- und Noun-Listen (erzeugt)
tools/                      Erzeuger für roms/, lokaler Server
third_party/Apollo-11/      Quelltext der Flugsoftware (gemeinfrei), Stand d2474c7
third_party/virtualagc/     Oktal-Abschriften der Kernspeicher (gemeinfrei)
```

## Tests

```bash
npm test             # Emulator, Flugsoftware, Missionsmodell, Abstieg, DSKY
npm run test:e2e     # Rauchtest im Browser (braucht Playwright mit Chromium)
```

Die Dateien unter `roms/` lassen sich neu erzeugen:

```bash
node tools/build-ropes.mjs       # Speicherabbilder, mit Prüfsummenkontrolle
node tools/build-symbols.mjs     # Symboltabellen, mit Abgleich gegen die Speicherabbilder
node tools/build-reference.mjs   # Verb- und Noun-Listen aus den Listings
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
- Zeiten und Funkverkehr: NASA, Apollo 11 Mission Report und Air-to-Ground-Transkript.
- Schriften: Jost und Courier Prime (SIL Open Font License), siehe `fonts/`.
- Dieser Simulator: GPL-3.0-or-later, siehe `LICENSE`.
