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

  // 4. The landing: jump to the decision, let Armstrong fly, arrive on the surface.
  await page.getByRole('button', { name: 'Missionsablauf' }).click();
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
  console.log('ok  phone layout');

  assert.deepEqual(errors, [], 'console errors');
  console.log('ok  no console errors');
} finally {
  await browser?.close();
  server.kill();
}
