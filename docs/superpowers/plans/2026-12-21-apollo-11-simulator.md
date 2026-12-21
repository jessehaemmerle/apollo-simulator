# Apollo-11-Simulator – Umsetzungsplan

**Ziel:** Web-Simulator mit echtem AGC-Emulator, DSKY im Originallayout und Missions-Replay.
**Spec:** `docs/superpowers/specs/2026-12-21-apollo-11-simulator-design.md`
**Stack:** ES-Module ohne Build, `node --test`, Playwright.

## Globale Vorgaben
- Kein Build-Schritt, keine Laufzeit-Abhängigkeiten; Schriften lokal.
- `src/agc/**` ohne DOM-Zugriff, in Node testbar.
- UI-Texte Deutsch; Hardware-Nomenklatur englisch.

## Aufgaben
1. **Ropes** – `tools/build-ropes.mjs` (binsource → `roms/*.bin`, Bank-Prüfsummen).
   Test: `tests/rope.test.mjs` (36 Bänke, Prüfsumme = ±Banknummer).
2. **CPU-Kern** – `src/agc/agc.js` (`class AGC { step(); run(mct); pressKey(code); setPro(down);
   readChannel(n); onChannel }`). Tests: `tests/agc-arith.test.mjs`, `tests/agc-instr.test.mjs`.
3. **DSKY-Dekoder** – `src/agc/dsky-decode.js` (`class DskyState`). Test: Relaiswörter → Ziffern.
4. **Integration** – `tests/flight-software.test.mjs`: Luminary099 und Comanche055 booten,
   `V35E` zeigt 88888, `V16N36E` zählt Sekunden, Selbsttest läuft ohne Alarm.
5. **DSKY-Ansicht** – `src/dsky/dsky-view.js`, `css/`.
6. **Missionsmodell** – `src/mission/{timeline,trajectory,descent,mission-dsky}.js` mit Tests.
7. **Szenen** – `src/viz/*.js`.
8. **App** – `index.html`, `src/app.js`; Playwright-Rauchtest `tests/e2e/smoke.spec.mjs`.
9. **Quelltext-Bezug** – Symboltabelle aus den `.agc`-Quellen, Anzeige der laufenden Routine.

## Prüfschwerpunkte
- Tastatur: Tasten per Maus, Touch und Tastatur; gehaltene PRO-Taste (Standby).
- Zeitraffer darf den Emulator nicht blockieren (Tab im Hintergrund, große Zeitsprünge).
- Wechsel CM/LM und Missionsmodus ↔ AGC live ohne hängende Anzeige.
- Schmale Bildschirme: DSKY bleibt bedienbar.
- Abstieg: Treibstoff leer, Absturz, Abbruch – jeweils klarer Zustand und Neustart.
