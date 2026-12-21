# Apollo-11-Simulator – Design

## Absicht
Ein Web-Simulator, in dem man die Apollo-11-Mission nachspielt: mit Visualisierungen
und einem DSKY (Display & Keyboard des Apollo Guidance Computer) im Originallayout,
dessen Tasten wirklich etwas tun. Grundlage ist der originale Flugsoftware-Quelltext
(`chrislgarry/Apollo-11`: Luminary099 für die Mondfähre, Comanche055 für das Kommandomodul).

## Ziele
- **AGC live:** Ein AGC-Emulator führt die originale Flugsoftware im Browser aus. Das DSKY
  hängt an den echten I/O-Kanälen (010/011/013/015/032).
- **Mission:** Zeitleiste von Start bis Wasserung mit GET-Uhr, Zeitraffer, Visualisierung je
  Flugphase und geführten Tastenfolgen der Crew.
- **Landeanflug spielbar:** P63 → P64 → P66 mit 1202/1201-Alarmen, Treibstoffknappheit und
  manueller Steuerung in P66.
- Läuft als statische Seite ohne Build-Schritt; Oberfläche auf Deutsch, Hardware-Beschriftung
  im englischen Original.

## Nicht-Ziele
- Kein geschlossener Regelkreis, in dem Luminary den Abstieg selbst fliegt (bräuchte IMU-,
  Radar-, Triebwerks- und DAP-Simulation samt Pad-Load).
- Keine vollständigen Cockpit-Panels außer dem DSKY.
- Keine Bahnmechanik in Forschungsqualität; die Flugbahn ist eine an den historischen
  Eckdaten verankerte Näherung.

## Anti-Ziel
Ein DSKY, das Originaltreue vortäuscht. Was die Originalsoftware anzeigt und was das
Missionsmodell anzeigt, ist in der Oberfläche jederzeit unterscheidbar.

## Ansätze
1. **Nur Skript:** DSKY als Attrappe mit nachgebauter Tastenlogik. Schnell, aber der
   Quelltext wäre bloß Dekoration.
2. **Nur Emulation:** Alles über die Originalsoftware. Ehrlich, aber ohne Umgebungssimulation
   zeigt sie im Flug nichts Missionsbezogenes – kein Nachspielen möglich.
3. **Hybrid (gewählt):** Echter AGC als eigener Modus („AGC live“) plus Missionsmodus, in dem
   ein Missionsmodell dasselbe DSKY treibt. Beide teilen sich eine DSKY-Komponente und einen
   Anzeigezustand; die Quelle ist beschriftet.

## Architektur
- `src/agc/` – CPU-Kern (reines JS, kein DOM), Rope-Lader, DSKY-Kanaldekoder. Portierung der
  Semantik von Virtual AGC `yaAGC/agc_engine.c` (GPL-2+, Ron Burkey u. a.).
- `roms/*.bin` – Kernspeicher-Ropes, erzeugt von `tools/build-ropes.mjs` aus den
  Oktal-Abschriften des Original-Listings (Virtual AGC `*.binsource`, Public Domain);
  jede der 36 Bänke wird gegen ihre Prüfsumme („Bugger Word“) verifiziert.
- `src/dsky/` – DSKY als DOM/SVG-Komponente: nimmt einen Anzeigezustand, meldet Tastendrücke.
- `src/mission/` – Zeitleiste, Flugbahnmodell, Abstiegssimulation, Missions-DSKY-Logik.
- `src/viz/` – Canvas-Szenen (cislunare Karte, Orbit, Abstieg).
- `third_party/Apollo-11/` – die geholten Originalquellen (Public Domain), fest auf einen
  Commit gepinnt.

## Verifikation
- Unit-Tests (`node --test`) für Einerkomplement-Arithmetik und Befehle.
- Externe Richter: Bank-Prüfsummen der Ropes; Lampentest `V35E` und Uhr `V16N36E` über die
  Originalsoftware; der AGC-Selbsttest der Flugsoftware.
- Playwright-Rauchtest der Oberfläche.

## Gestaltung
Die Seite ist eine Instrumententafel: mattes Panelgrau, schwarze Instrumentenfenster, weiße
gravierte Beschriftung, Elektrolumineszenz-Grün nur in der DSKY-Anzeige.
Farben: Panel `#8f979a`, Panel tief `#5f676b`, Instrument `#121415`, Beschriftung `#f2f1ea`,
EL-Grün `#4df58f`, Warnung `#f2b33d`. Schrift: Jost (Beschriftung, Überschriften, Text) und
Courier Prime (Funkverkehr-Zitate). Ziffern als gezeichnete Sieben-Segment-Anzeige.

## Dem Erbauer überlassen
Genaue Bahnparameter, Texte der Zeitleiste, Szenendetails.
