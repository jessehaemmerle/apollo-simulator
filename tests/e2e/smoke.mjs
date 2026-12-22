#!/usr/bin/env node
// End-to-end smoke test in a real browser: `npm run test:e2e`.
// Starts the static server, drives the page the way a visitor would and
// fails on any console error.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const port = 8137;
const server = spawn(process.execPath, [fileURLToPath(new URL('../../tools/serve.mjs', import.meta.url))],
  { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
const display = (page) => page.locator('.dsky__el svg title').textContent();
const waitForDisplay = (page, pattern, timeout = 15000) => page.waitForFunction(
  (source) => new RegExp(source).test(document.querySelector('.dsky__el svg title').textContent), pattern.source, { timeout });

let browser;
try {
  // Make sure it is our server that answers, not something else on the port.
  for (let i = 0; ; i++) {
    const ok = await fetch(`http://localhost:${port}/src/app.js`).then((r) => r.ok, () => false);
    if (ok) break;
    assert.ok(i < 50 && server.exitCode === null, `the server did not start on port ${port}`);
    await new Promise((r) => setTimeout(r, 100));
  }
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://localhost:${port}/`);
  await page.waitForFunction(() => window.apollo && document.querySelector('#get').textContent.startsWith('-000:01'));

  // 1. Mission mode: the guided lamp test, typed on the computer keyboard.
  await page.locator('#step h3').filter({ hasText: 'Lampentest' }).waitFor();
  for (const key of ['v', '3', '5', 'Enter']) await page.keyboard.press(key);
  await waitForDisplay(page, /Programm 88, Verb 88, Noun 88/);
  console.log('ok  lamp test in mission mode');

  // 2. The scene is being painted.
  const painted = await page.evaluate(() => {
    const c = document.querySelector('#scene');
    const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const colours = new Set();
    for (let i = 0; i < data.length; i += 4 * 97) colours.add(`${data[i]},${data[i + 1]},${data[i + 2]}`);
    return colours.size;
  });
  assert.ok(painted > 8, `the scene shows only ${painted} colours`);
  console.log('ok  scene is drawn');

  // 3. The original flight software: cold start alarm, reset, then the running clock.
  await page.getByRole('button', { name: 'Originalsoftware' }).click();
  await page.locator('#lab h3').filter({ hasText: 'läuft' }).waitFor();
  await page.waitForFunction(() => document.querySelector('.lamp.on') !== null, null, { timeout: 15000 });
  await page.keyboard.press('r');
  for (const key of ['v', '1', '6', 'n', '3', '6', 'Enter']) {
    await page.keyboard.press(key);
    await page.waitForTimeout(150);
  }
  await waitForDisplay(page, /Verb 16, Noun 36/);
  const first = await display(page);
  await page.waitForTimeout(1500);
  assert.notEqual(await display(page), first, 'the flight software clock is not counting');
  await page.locator('#lab-busy li').first().waitFor();
  await page.locator('#lab-source pre mark').waitFor();
  console.log('ok  original flight software runs and its clock counts');

  // 3b. Switching to the other spacecraft's computer keeps the page alive.
  await page.getByRole('button', { name: /^Zu .* wechseln$/ }).click();
  await page.locator('#lab h3').filter({ hasText: 'Luminary 099 läuft' }).waitFor();
  await page.waitForFunction(() => document.querySelector('.lamp.on') !== null, null, { timeout: 15000 });
  await page.locator('#lab-busy li').first().waitFor();
  console.log('ok  switched to the other computer');

  // 3c. The handbook: opened for the computer on the page, searched, and a sequence typed from it.
  const handbook = page.getByRole('button', { name: 'Handbuch' });
  await handbook.click();
  const manual = page.getByRole('dialog', { name: 'Handbuch' });
  await manual.waitFor();
  assert.equal(await manual.getByRole('button', { name: 'Eagle' }).getAttribute('aria-pressed'), 'true', 'the handbook opens for the computer that is shown');
  assert.equal(await manual.locator('#manual-sections button').count(), 8);
  await manual.getByLabel('Suchen').fill('1202');
  await manual.locator('#manual-count').filter({ hasText: /^\d+ Treffer für „1202“/ }).waitFor();
  assert.match(await manual.locator('.manual__group').first().textContent(), /01202\s*EXECUTIVE OVERFLOW - NO CORE SETS/, 'the alarm itself is the first hit');
  assert.ok(await manual.locator('mark').count() > 0, 'hits are marked');
  await page.keyboard.press('v');   // typed into the search field, not on the DSKY behind the handbook
  assert.equal(await manual.getByLabel('Suchen').inputValue(), '1202v');
  await manual.getByLabel('Suchen').fill('1202');
  await manual.locator('.proc').filter({ hasText: 'Alarmcodes lesen und löschen' }).getByRole('button', { name: /^Eintippen/ }).first().click();
  await manual.waitFor({ state: 'hidden' });
  await waitForDisplay(page, /Verb 05, Noun 09\. Register 1 \u242301107/);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'manual-open', 'the focus is back on the button that opened the handbook');
  await handbook.click();
  await manual.waitFor();
  assert.equal(await manual.getByLabel('Suchen').inputValue(), '1202', 'the handbook is where it was left');
  // A key pressed on a button of the handbook is not a key of the DSKY behind it.
  await manual.getByRole('button', { name: 'Eagle' }).focus();
  await page.keyboard.press('v');
  await page.waitForTimeout(400);
  assert.match(await display(page), /Verb 05, Noun 09/, 'the DSKY shortcuts work through the open handbook');
  await page.keyboard.press('Escape');
  await manual.waitFor({ state: 'hidden' });
  console.log('ok  handbook: search, type a sequence from it, close');

  // 3d. The command line: a mistake is named, a sequence is typed, the history comes back.
  const line = page.getByLabel('Tastenfolge');
  await line.fill('V35X');
  await page.getByRole('button', { name: 'Senden' }).click();
  await page.locator('#cmd-error').filter({ hasText: '„X“ in „V35X“' }).waitFor();
  await line.fill('verb 35 entr');
  await line.press('Enter');
  await waitForDisplay(page, /Programm 88, Verb 88, Noun 88/);
  assert.equal(await page.locator('#cmd-error').isHidden(), true);
  assert.equal(await line.inputValue(), '');
  await page.waitForTimeout(1500);   // OPR ERR flashes during the lamp test, which is not an operator error
  assert.equal(await page.locator('#cmd-status').textContent(), 'Getippt: VERB 3 5 ENTR');
  await line.press('ArrowUp');
  assert.equal(await line.inputValue(), 'V35E');
  await line.press('ArrowUp');
  assert.equal(await line.inputValue(), 'V05N09E', 'what the handbook typed is in the history too');
  await line.press('ArrowDown');
  await line.press('ArrowDown');
  assert.equal(await line.inputValue(), '');
  console.log('ok  command line types on the flight software');

  // 3c. The real landing: the original software flies Eagle against simulated hardware. The test
  // follows the page's own cue card; the simulation is stepped directly to save wall time.
  await page.getByRole('button', { name: 'Echte Landung' }).click();
  await page.locator('#landing-cue h3').filter({ hasText: 'Lageregelung auf AUTO' }).waitFor({ timeout: 15000 });
  await page.locator('#cockpit').getByRole('button', { name: 'AUTO', exact: true }).waitFor();
  const flight = await page.evaluate(async () => {
    const ui = window.apollo.landing, sim = ui.sim;
    const names = { V: 'VERB', N: 'NOUN', E: 'ENTR', R: 'RSET', K: 'KEY REL', P: 'PRO' };
    const seen = [];
    for (let i = 0; i < 6000; i++) {
      const cue = ui.cue();
      if (seen.at(-1) !== cue.title) seen.push(cue.title);
      if (cue.end) break;
      if (cue.keys && cue.needsCrew) {
        for (const k of cue.keys) {
          ui.pressKey(names[k] ?? k, true);
          sim.step(0.15);
          ui.pressKey(names[k] ?? k, false);
          sim.step(0.1);
        }
      } else if (cue.action && (cue.needsCrew || cue.action[0] === 'arm')) {
        ui.render();
        document.querySelector(`[data-act="${cue.action[0]}"]`).click();
      }
      sim.step(0.5);
      if (i % 200 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    const t = sim.telemetry();
    return { seen, touchdown: t.touchdown, restarts: t.restarts, prog: sim.dsky.snapshot().prog, fuel: t.fuelPct };
  });
  for (const title of ['In Brennlage drehen', 'Triebwerk freigeben', 'Landeradar freigeben', 'Anflug: Wer landet?', 'Der Rechner landet', 'Tranquility Base']) {
    assert.ok(flight.seen.includes(title), `cue "${title}" never came up; saw ${flight.seen.join(' > ')}`);
  }
  assert.ok(flight.touchdown && Math.abs(flight.touchdown.verticalSpeed) < 3 && flight.touchdown.horizontalSpeed < 1.5, JSON.stringify(flight.touchdown));
  assert.equal(flight.restarts, 0);
  assert.equal(flight.prog, '68');
  await page.locator('#landing-cue h3').filter({ hasText: /Adler ist gelandet|beschädigt/ }).waitFor({ timeout: 10000 });
  console.log(`ok  the original software lands Eagle when the cue card is followed (${flight.fuel.toFixed(1)} % propellant left)`);

  // 4. The landing: jump to the decision, let Armstrong fly, arrive on the surface.
  await page.getByRole('button', { name: 'Missionsablauf', exact: true }).click();
  // 4a. In the mission replay the DSKY knows only the flight plan: the command line says so.
  await line.fill('V98E');
  await line.press('Enter');
  await page.locator('#cmd-status').filter({ hasText: 'Im Missionsablauf kennt das DSKY nur die Anzeigen der aktuellen Flugphase' }).waitFor();
  await line.fill('R');
  await line.press('Enter');
  await page.locator('#cmd-status').filter({ hasText: 'Getippt: RSET' }).waitFor();
  console.log('ok  command line explains OPR ERR in the mission replay');
  // Chosen well before the clock stops for the decision, which is the harder case for the autopilot.
  await page.evaluate(() => window.apollo.mission.jumpTo(102 * 3600 + 33 * 60 + 5 + 545));
  await page.getByRole('button', { name: 'Armstrong fliegen lassen' }).click({ timeout: 15000 });
  await page.evaluate(() => { const m = window.apollo.mission; for (let i = 0; i < 12000 && !m.descent.state.outcome; i++) m.advance(0.05); });
  await page.locator('#phase-title').filter({ hasText: 'Auf dem Mond' }).waitFor({ timeout: 10000 });
  await page.locator('#event h3').filter({ hasText: 'Gelandet' }).waitFor();
  console.log('ok  landing flown to touchdown');

  // 5. Every phase can be reached from the timeline.
  const phases = await page.locator('#phases button').count();
  for (let i = 0; i < phases; i++) {
    await page.locator('#phases button').nth(i).click();
    await page.waitForTimeout(120);
  }
  console.log(`ok  ${phases} phases reachable from the timeline`);

  // 6. A phone-sized screen has no sideways scrolling and the keys stay finger-sized.
  await page.setViewportSize({ width: 375, height: 760 });
  await page.waitForTimeout(300);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 1, `page is ${overflow}px wider than the screen`);
  const key = await page.locator('.key[data-key="5"]').boundingBox();
  assert.ok(key.width >= 40 && key.height >= 40, `key is ${key.width}x${key.height}`);
  await page.getByRole('button', { name: 'Handbuch' }).click();
  await page.getByRole('dialog', { name: 'Handbuch' }).waitFor();
  assert.equal(await page.getByLabel('Suchen').inputValue(), '1202', 'the handbook is where it was left');
  await page.getByLabel('Suchen').fill('');
  await page.locator('#manual-sections [data-section="nouns"]').click();
  const sheet = await page.evaluate(() => {
    const el = document.querySelector('.manual__sheet');
    return { sideways: el.scrollWidth - el.clientWidth, page: document.documentElement.scrollWidth - window.innerWidth };
  });
  assert.deepEqual(sheet, { sideways: 0, page: 0 }, 'the handbook scrolls sideways');
  await page.locator('#manual-sections [data-section="procedures"]').click();
  const type = await page.locator('.mkeys__type').first().boundingBox();
  assert.ok(type.height >= 40 && type.width >= 40, `"Eintippen" is ${type.width}x${type.height}`);
  await page.getByRole('button', { name: 'Schließen' }).click();
  console.log('ok  phone layout');

  assert.deepEqual(errors, [], 'console errors');
  console.log('ok  no console errors');
} finally {
  await browser?.close();
  server.kill();
}
