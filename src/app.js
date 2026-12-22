// Wires the page together: the mission replay, the emulated computers, the
// DSKY, the visualisation window and the cue cards.

import { Mission } from './mission/script.js';
import { PHASES, T, MISSION_END, formatGet, utcAt, lastEventAt, phaseAt } from './mission/timeline.js';
import { HISTORIC_TOUCHDOWN_X } from './mission/descent.js';
import { stateAt } from './mission/model.js';
import { createDsky } from './dsky/dsky-view.js';
import { keyNames } from './agc/keys.js';
import { Lab, PROGRAMS, EXERCISES } from './lab.js';
import { initManual } from './manual.js';
import { LandingUi } from './landing-ui.js';

const $ = (id) => document.getElementById(id);
const de = (n, digits = 0) => n.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

const RATES = [1, 10, 100, 1000, 5000];
const PROGRAM_NAMES = {
  CM: { '00': 'Leerlauf', '02': 'Ausrichten vor dem Start', 11: 'Aufstieg überwachen', 40: 'Haupttriebwerk', 47: 'Schub überwachen',
    61: 'Eintritt vorbereiten', 63: 'Eintritt beginnt', 64: 'Eintritt, Flug im oberen Luftraum', 67: 'Eintritt, Endanflug' },
  LM: { '00': 'Leerlauf', 12: 'Aufstieg vom Mond', 20: 'Rendezvous', 40: 'Abstiegstriebwerk', 63: 'Bremsphase', 64: 'Anflug',
    65: 'Automatische Landung', 66: 'Sinkrate von Hand', 68: 'Landung bestätigt' },
};
const JUMP_TARGETS = { prelaunch: -90, descent: T.PDI - 320 };
const LANDING_PHASE = {
  title: 'Echte Landung',
  summary: 'Die Originalsoftware fliegt den Landeanflug selbst. Du bist die Crew: Du beantwortest ihre Anzeigen, bedienst die Schalter und kannst am Ende von Hand landen.',
};

// ---- state -----------------------------------------------------------------
const mission = new Mission(-90);
const lab = new Lab();
let source = 'mission';            // 'mission', 'live' (the bare flight software) or 'landing' (it flies the descent)
let liveCraft = 'LM';
let reference = {};                // verb and noun lists from the program listings, per craft
let drawScene = null;
let typing = null;                 // timer of the automatic crew
let stepProgress = { id: null, index: 0 };
let shownEvent = null;
let selectedLabel = null;

const craft = () => (source === 'live' ? liveCraft : source === 'landing' ? 'LM' : phaseAt(mission.t).craft);

// ---- DSKY --------------------------------------------------------------------
const dsky = createDsky($('dsky'), { onKey: pressKey });

function pressKey(name, down) {
  if (source === 'landing') {
    landing.pressKey(name, down);
    return;
  }
  if (source === 'live') {
    lab.key(liveCraft, name, down);
    return;
  }
  if (!down && name === 'PRO') lab.key(liveCraft, 'PRO', false);   // pressed in live mode, released after switching
  if (!down) return;
  mission.dsky.press(name);
  trackStepKey(name);
}

/** Type a shorthand key sequence ("V37E63E") the way a crewman would, one key at a time. */
function typeKeys(shorthand, done) {
  clearInterval(typing);
  const names = keyNames(shorthand);
  let i = 0;
  const strike = () => {
    if (i >= names.length) {
      clearInterval(typing);
      typing = null;
      if (done) done();
      return;
    }
    const name = names[i++];
    dsky.flashKey(name);
    pressKey(name, true);
    setTimeout(() => pressKey(name, false), 120);
  };
  strike();
  typing = setInterval(strike, 260);
}

const KEYBOARD = { v: 'VERB', n: 'NOUN', Enter: 'ENTR', p: 'PRO', c: 'CLR', r: 'RSET', k: 'KEY REL', '+': '+', '-': '-' };
function keyFor(e) {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  if (/^[0-9]$/.test(e.key)) return e.key;
  return KEYBOARD[e.key.length === 1 ? e.key.toLowerCase() : e.key] ?? null;
}
// The button that holds the focus only because it was clicked or tapped. (:focus-visible cannot
// tell: browsers switch it on for such a button as soon as any key is pressed.)
let clickedButton = null;
document.addEventListener('pointerdown', (e) => { clickedButton = e.target.closest?.('button') ?? null; }, true);
document.addEventListener('focusin', (e) => { if (e.target !== clickedButton) clickedButton = null; });

let lastArrow = 0;
window.addEventListener('keydown', (e) => {
  if (e.repeat && !e.key.startsWith('Arrow')) return;
  // Links, form fields and the like keep their own keys.
  if (e.target instanceof Element && e.target.closest('a[href], input, select, textarea, [contenteditable]')) return;
  if (source === 'landing' && landing.key(e, true)) return;
  const flying = mission.descent?.state.manual && !mission.descent.state.outcome && source === 'mission';
  if (flying && e.key.startsWith('Arrow')) {
    e.preventDefault();
    // A held key repeats some thirty times a second; the switch in the cockpit did not.
    if (e.repeat && e.timeStamp - lastArrow < 140) return;
    lastArrow = e.timeStamp;
    fly({ ArrowUp: 'rod+', ArrowDown: 'rod-', ArrowLeft: 'pitch-', ArrowRight: 'pitch+' }[e.key]);
    return;
  }
  if (!$('shortcuts').checked) return;
  const name = keyFor(e);
  // Enter belongs to a button that was reached with the keyboard. A button that merely kept the
  // focus after a mouse click must not swallow it: Enter is the ENTR key.
  const onButton = e.target instanceof HTMLButtonElement && e.target !== clickedButton;
  if (!name || (e.key === 'Enter' && onButton)) return;
  e.preventDefault();
  dsky.flashKey(name);
  pressKey(name, true);
});
window.addEventListener('keyup', (e) => {
  if (source === 'landing' && landing.key(e, false)) return;
  const name = keyFor(e);
  if (name) pressKey(name, false);
});
// A key that is still down when the window loses the keyboard would never be seen coming up.
window.addEventListener('blur', () => { if (source === 'live') lab.key(liveCraft, 'PRO', false); });

// ---- manual flight ---------------------------------------------------------------
function fly(action) {
  const d = mission.descent;
  if (!d) return;
  if (action === 'rod+') d.rod(+1);
  else if (action === 'rod-') d.rod(-1);
  else if (action === 'pitch+') d.pitch(+2);
  else if (action === 'pitch-') d.pitch(-2);
  d.setAutopilot(false);
}
$('flight').addEventListener('click', (e) => {
  const action = e.target.closest('[data-fly]')?.dataset.fly;
  if (action) fly(action);
});

// ---- transport and timeline ----------------------------------------------------
$('rates').append(...RATES.map((rate) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = `${de(rate)}×`;
  b.setAttribute('aria-label', `${de(rate)}-fache Geschwindigkeit`);
  b.addEventListener('click', () => { mission.rate = rate; syncTransport(); });
  b.dataset.rate = rate;
  return b;
}));
$('pause').addEventListener('click', () => { mission.paused = !mission.paused; syncTransport(); });
$('skip').addEventListener('click', () => mission.skipAhead());

function syncTransport() {
  for (const b of $('rates').children) b.setAttribute('aria-pressed', String(Number(b.dataset.rate) === mission.rate));
  $('pause').textContent = mission.paused ? 'Weiter' : 'Pause';
}

const phaseButtons = PHASES.filter((p) => p.id !== 'recovery').map((p) => {
  const li = document.createElement('li');
  const b = document.createElement('button');
  b.type = 'button';
  b.innerHTML = `${escapeHtml(p.title)}<span class="timeline__fill"></span>`;
  b.addEventListener('click', () => {
    setSource('mission');
    mission.jumpTo(JUMP_TARGETS[p.id] ?? p.start);
  });
  li.appendChild(b);
  $('phases').appendChild(li);
  return { phase: p, button: b, fill: b.querySelector('.timeline__fill') };
});

function renderTimeline() {
  const t = mission.t;
  for (const { phase, button, fill } of phaseButtons) {
    const end = phase.id === 'entry' ? MISSION_END : phase.end;
    const current = t >= phase.start && t < end;
    if (current && !button.hasAttribute('aria-current')) {
      button.setAttribute('aria-current', 'step');
      // Keep the current phase in view on screens where the strip scrolls.
      const strip = $('phases').parentElement;
      strip.scrollLeft = button.offsetLeft - (strip.clientWidth - button.offsetWidth) / 2;
    } else if (!current) button.removeAttribute('aria-current');
    button.classList.toggle('is-past', t >= end);
    fill.style.width = `${Math.min(1, Math.max(0, (t - phase.start) / (end - phase.start))) * 100}%`;
  }
}

// ---- source switch ---------------------------------------------------------------
let wantedSource = 'mission';
let loadError = '';
async function setSource(next, wantedCraft = phaseAt(mission.t).craft) {
  wantedSource = next;
  loadError = '';
  stopTyping();
  if (next === 'live' || next === 'landing') {
    try {
      if (next === 'live') await lab.computer(wantedCraft);
      else if (!landing.sim) await landing.start();
    } catch (error) {
      console.error(error);
      loadError = 'Die Flugsoftware konnte nicht geladen werden. Prüfe die Verbindung und versuche es noch einmal.';
      wantedSource = 'mission';
    }
    // Only the latest wish counts if the user clicked on while the program was loading.
    if (wantedSource !== next) next = wantedSource;
    else if (next === 'live') liveCraft = wantedCraft;
  }
  if (source === 'live') lab.key(liveCraft, 'PRO', false);
  source = next;
  $('src-mission').setAttribute('aria-pressed', String(source === 'mission'));
  $('src-live').setAttribute('aria-pressed', String(source === 'live'));
  $('src-landing').setAttribute('aria-pressed', String(source === 'landing'));
  for (const control of [$('pause'), $('skip'), ...$('rates').children]) control.disabled = source !== 'mission';
  $('landing-cue').hidden = $('cockpit').hidden = source !== 'landing';
  lastPhase = null;
  selectedLabel = null;
  lastSlow = 0;
  plainSignature = stepSignature = '';
  renderLab(true);
}

function stopTyping() {
  clearInterval(typing);
  typing = null;
}
$('src-mission').addEventListener('click', () => setSource('mission'));
$('src-live').addEventListener('click', () => setSource('live'));
$('src-landing').addEventListener('click', () => setSource('landing'));
const landing = new LandingUi({
  card: $('landing-cue'),
  cockpit: $('cockpit'),
  typeKeys: (shorthand) => typeKeys(shorthand),
  onLeave: () => setSource('mission'),
});

// ---- cue cards -------------------------------------------------------------------
mission.onEvent = showEvent;
mission.onJump = () => {
  stopTyping();
  stepProgress = { id: null, index: 0 };
  stepSignature = '';
  showEvent(lastEventAt(mission.t));
};

function showEvent(event) {
  if (!event) event = { t: mission.t, title: 'Bereit zum Start', text: 'Kennedy Space Center, 16. Juli 1969. Neil Armstrong, Buzz Aldrin und Michael Collins sitzen an der Spitze der Saturn V.' };
  shownEvent = event;
  const quote = event.quote
    ? `<blockquote><span lang="en">${escapeHtml(event.quote.line)}</span><cite>${escapeHtml(event.quote.who)}</cite></blockquote>` : '';
  $('event').innerHTML = `<p class="card__time">${formatGet(event.t)}</p><h3>${escapeHtml(event.title)}</h3>`
    + (event.text ? `<p>${escapeHtml(event.text)}</p>` : '') + quote;
}

function trackStepKey(name) {
  const step = mission.activeStep;
  if (!step?.keys) return;
  const wanted = keyNames(step.keys);
  if (stepProgress.id !== step.id) stepProgress = { id: step.id, index: 0 };
  if (wanted[stepProgress.index] === name) stepProgress.index++;
  else stepProgress.index = wanted[0] === name ? 1 : 0;
}

let stepSignature = '';
function renderStep() {
  const card = $('step');
  const d = mission.descent?.state;
  const step = source === 'mission' ? mission.activeStep : null;
  if (stepProgress.id !== step?.id) stepProgress = { id: step?.id ?? null, index: 0 };
  // The crew has another display up: the program's request (a flashing verb 99, say) is hidden behind it.
  const hidden = Boolean(step && step.expect === 'PRO' && (mission.dsky.crew || mission.dsky.entry));
  const signature = `${source}|${step?.id}|${stepProgress.index}|${mission.verdictPending}|${mission.holding}|${d?.manual}|${typing !== null}|${hidden}`;
  if (signature === stepSignature) return;
  stepSignature = signature;
  document.querySelectorAll('.key.is-wanted').forEach((k) => k.classList.remove('is-wanted'));
  // Re-rendering replaces the buttons; whoever was on one of them must not be dropped back to the top of the page.
  const hadFocus = card.contains(document.activeElement);
  if (hadFocus) queueMicrotask(() => (card.querySelector('button:not([disabled])') ?? card).focus());

  if (source !== 'mission') {
    card.hidden = true;
    return;
  }
  if (mission.verdictPending) {
    card.hidden = false;
    card.innerHTML = `<h3>${d.outcome === 'crashed' ? 'Eagle ist abgestürzt' : 'Eagle ist beschädigt'}</h3><p>${escapeHtml(d.verdict)}</p>`
      + '<div class="card__actions"><button type="button" class="btn" data-do="retry">Anflug wiederholen</button>'
      + '<button type="button" class="btn btn--quiet" data-do="history">Weiter, wie es 1969 war</button></div>';
    return;
  }
  if (!step) {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  if (step.expect === 'CHOICE') {
    card.innerHTML = `<h3>${escapeHtml(step.title)}</h3><p>${escapeHtml(step.why)}</p>`
      + '<div class="card__actions"><button type="button" class="btn" data-do="manual">Selbst landen</button>'
      + '<button type="button" class="btn" data-do="armstrong">Armstrong fliegen lassen</button>'
      + '<button type="button" class="btn btn--quiet" data-do="auto">Autopilot weiterfliegen lassen</button></div>';
    return;
  }
  const names = keyNames(step.keys);
  const caps = names.map((n, i) => `<span class="${i < stepProgress.index ? 'is-done' : ''}">${escapeHtml(n)}</span>`).join('');
  card.innerHTML = `<h3>${escapeHtml(step.title)}</h3><p>${escapeHtml(step.why)}</p>`
    + (hidden ? '<p><strong>Die Anzeige gehört gerade dir.</strong> Drücke KEY REL, dann zeigt sie wieder, was das Programm verlangt.</p>' : '')
    + `<div class="keys" lang="en" role="img" aria-label="${escapeHtml(names.join(', '))}">${caps}</div>`
    + `<div class="card__actions"><button type="button" class="btn" data-do="type"${typing !== null ? ' disabled' : ''}>Die Crew tippen lassen</button></div>`;
  const next = names[stepProgress.index];
  if (next) document.querySelector(`.key[data-key="${next}"]`)?.classList.add('is-wanted');
}

$('step').addEventListener('click', (e) => {
  const action = e.target.closest('[data-do]')?.dataset.do;
  if (!action) return;
  if (action === 'type') {
    const step = mission.activeStep;
    if (step?.keys) {
      const names = keyNames(step.keys);
      // Carry on from where the user stopped only if the DSKY is really in the middle of that entry.
      if (!mission.dsky.entry || stepProgress.index >= names.length) stepProgress.index = 0;
      typeKeys(names.slice(stepProgress.index).map(shorthandOf).join(''), () => { stepSignature = ''; });
    }
  } else if (action === 'retry') mission.retryLanding();
  else if (action === 'history') mission.continueAsFlown();
  else mission.choose(action);
  stepSignature = '';
});
const shorthandOf = (name) => ({ VERB: 'V', NOUN: 'N', ENTR: 'E', RSET: 'R', CLR: 'C', 'KEY REL': 'K', PRO: 'P' }[name] ?? name);

// ---- the lab card (live computer) -----------------------------------------------
let lastSlow = 0;
function renderLab(rebuild = false) {
  const card = $('lab');
  $('event').hidden = source !== 'mission';
  if (source !== 'live') {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  const program = PROGRAMS[liveCraft];
  if (rebuild || !card.dataset.craft || card.dataset.craft !== liveCraft) {
    card.dataset.craft = liveCraft;
    card.dataset.busy = '';
    const other = liveCraft === 'LM' ? 'CM' : 'LM';
    card.innerHTML = `<h3>${program.title} läuft</h3>`
      + `<p>Das ist die Flugsoftware von ${program.craft}, Wort für Wort aus dem Kernspeicher von 1969. Ein Emulator führt sie hier im Takt des Originals aus: 85 333 Maschinenzyklen pro Sekunde. Was das DSKY jetzt zeigt, kommt aus diesem Programm. Sensoren und Triebwerke sind nicht angeschlossen.</p>`
      + '<div class="lab__grid">'
      + `<div><h4>Zum Ausprobieren</h4><div class="card__actions">${EXERCISES.map((x, i) => `<button type="button" class="btn btn--quiet" data-exercise="${i}" title="${escapeHtml(x.text)}">${escapeHtml(x.title)}</button>`).join('')}</div><p id="lab-hint"></p></div>`
      + '<div><h4>Register</h4><dl class="lab__regs" id="lab-regs"></dl>'
      + '<div class="card__actions"><button type="button" class="btn btn--quiet" data-lab="clock">Uhr auf Missionszeit stellen</button>'
      + '<button type="button" class="btn btn--quiet" data-lab="restart">Aus- und einschalten</button>'
      + `<button type="button" class="btn btn--quiet" data-lab="swap">Zu ${PROGRAMS[other].title} wechseln</button></div></div>`
      + '<div><h4>Womit der Rechner gerade Zeit verbringt</h4><ol class="lab__busy" id="lab-busy"></ol></div>'
      + '</div><figure class="lab__source" id="lab-source" hidden><figcaption></figcaption><pre></pre></figure>';
  }
  const c = lab.computers[liveCraft];
  if (!c) return;
  $('lab-regs').innerHTML = lab.registers(liveCraft).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
  // The list changes once a second. Rebuilding it more often would pull buttons out from under a click or the focus.
  const busyKey = `${liveCraft}|${c.busyVersion}`;
  if (card.dataset.busy !== busyKey) {
    const focused = document.activeElement?.closest?.('#lab-busy button')?.dataset.label;
    card.dataset.busy = busyKey;
    $('lab-busy').innerHTML = c.busy.map(([label, share]) => {
      const row = label >= 0
        ? `<button type="button" data-label="${label}">${escapeHtml(c.labels[label][2])}</button>`
        : '<em>im löschbaren Speicher</em>';
      return `<li style="--share:${(share * 100).toFixed(1)}%">${row}<span>${de(share * 100)} %</span></li>`;
    }).join('');
    if (focused !== undefined) ($('lab-busy').querySelector(`button[data-label="${focused}"]`) ?? $('lab-busy').querySelector('button'))?.focus();
  }
  const firstLabel = c.busy.find(([label]) => label >= 0);
  if (selectedLabel === null && firstLabel) showSource(firstLabel[0]);
}

async function showSource(labelIndex) {
  selectedLabel = labelIndex;
  const figure = $('lab-source');
  const excerpt = await lab.sourceAround(liveCraft, labelIndex);
  // A slower answer for an earlier choice must not overwrite a later one.
  if (!excerpt || !figure || selectedLabel !== labelIndex) return;
  figure.hidden = false;
  figure.querySelector('figcaption').textContent = `${excerpt.label} in ${excerpt.file}, Zeile ${excerpt.line} – aus dem Original-Listing`;
  figure.querySelector('pre').innerHTML = excerpt.lines.map((text, i) => {
    const line = escapeHtml(text.replace(/\r$/, ''));
    return excerpt.from + i === excerpt.line ? `<mark>${line || ' '}</mark>` : line;
  }).join('\n');
}

$('lab').addEventListener('click', async (e) => {
  const button = e.target.closest('button');
  if (!button) return;
  if (button.dataset.exercise !== undefined) {
    const x = EXERCISES[Number(button.dataset.exercise)];
    $('lab-hint').textContent = x.text;
    typeKeys(x.keys);
  } else if (button.dataset.label !== undefined) showSource(Number(button.dataset.label));
  else if (button.dataset.lab === 'clock') lab.setClock(liveCraft, mission.t);
  else if (button.dataset.lab === 'restart') lab.computers[liveCraft].agc.reset();
  else if (button.dataset.lab === 'swap') await setSource('live', liveCraft === 'LM' ? 'CM' : 'LM');
});

// ---- plain-language reading of the display -----------------------------------------
let plainSignature = '';
function renderPlain(snapshot) {
  const who = craft();
  const signature = `${who}|${source}|${snapshot.prog}|${snapshot.verb}|${snapshot.noun}`;
  if (signature === plainSignature) return;
  plainSignature = signature;
  const ref = reference[who];
  const rows = [];
  const prog = snapshot.prog.trim();
  if (prog.length === 2 && source !== 'live' && PROGRAM_NAMES[who][prog]) {
    rows.push(`<div class="plain__row"><b>Prog ${prog}</b><em>${escapeHtml(PROGRAM_NAMES[who][prog])}</em></div>`);
  }
  if (ref) {
    const verb = snapshot.verb.trim(), noun = snapshot.noun.trim();
    if (verb.length === 2 && ref.verbs[verb]) rows.push(`<div class="plain__row"><b>Verb ${verb}</b><span lang="en">${escapeHtml(ref.verbs[verb])}</span></div>`);
    const n = noun.length === 2 ? ref.nouns[noun] : null;
    if (n) {
      if (n.components.length <= 1) rows.push(`<div class="plain__row"><b>Noun ${noun}</b><span lang="en">${escapeHtml(n.title)}</span></div>`);
      else n.components.forEach((c, i) => rows.push(`<div class="plain__row"><b>${i === 0 ? `Noun ${noun} ` : ''}R${i + 1}</b><span lang="en">${escapeHtml(c.name)} <em>${escapeHtml(c.scale)}</em></span></div>`));
    }
  }
  const fromListing = rows.filter((r) => r.includes('lang="en"')).length;
  if (fromListing) rows.push(`<p class="plain__source">Verb und Noun im Wortlaut des Listings von ${PROGRAMS[who].title}.</p>`);
  $('plain').innerHTML = rows.join('');
}

// ---- readouts ------------------------------------------------------------------------
function readouts() {
  const s = mission.state;
  const d = mission.descent?.state;
  const km = (v) => `${de(v, v < 1000 ? 1 : 0)} <small>km</small>`;
  const speed = (v) => `${de(v * 3600)} <small>km/h</small>`;
  if (s.phase.scene === 'descent' && d) {
    const toGo = HISTORIC_TOUCHDOWN_X - d.x;
    return [
      ['Höhe', d.h >= 1000 ? km(d.h / 1000) : `${de(d.h)} <small>m</small>`],
      ['Sinkrate', `${de(-d.vz, 1)} <small>m/s</small>`, -d.vz > 2.2 && d.h < 30],
      ['Fahrt voraus', `${de(d.vx, 1)} <small>m/s</small>`, Math.abs(d.vx) > 1.3 && d.h < 15],
      ['Neigung', `${de(d.pitchDeg)}°`],
      ['Treibstoff', `${de(d.fuelPct, 1)} % <small>${d.prog === '63' ? '' : `· ${de(Math.max(0, d.fuelSeconds))} s`}</small>`, d.fuelSeconds < 60],
      d.manual ? ['Bis zum freien Gelände', toGo > 150 ? `${de(toGo - 150)} <small>m</small>` : 'erreicht'] : ['Schub', `${de(d.throttle * 100)} %`],
    ];
  }
  if (s.phase.craft === 'LM' && s.phase.scene === 'lunarOrbit') {
    // Eagle flies on its own here: every figure is Eagle's.
    const aroundMoon = (q) => ({ x: q.lmPos.x - q.moonPos.x, y: q.lmPos.y - q.moonPos.y });
    const a = aroundMoon(stateAt(mission.t - 0.5)), b = aroundMoon(stateAt(mission.t + 0.5));
    return [
      ['Eagle über dem Mond', km(s.lmAltitudeKm)],
      ['Eagles Geschwindigkeit', speed(Math.hypot(b.x - a.x, b.y - a.y))],
      ['Abstand zu Columbia', km(Math.hypot(s.pos.x - s.lmPos.x, s.pos.y - s.lmPos.y))],
      ['Bis zur Erde', km(Math.max(0, s.earthDistanceKm - 6378))],
    ];
  }
  const rows = [];
  if (s.phase.scene === 'surface') {
    rows.push(['Auf dem Mond seit', `${formatGet(mission.t - T.TOUCHDOWN).slice(1)}`], ['Columbia über dem Mond', km(s.altitudeKm)]);
  } else {
    rows.push([s.body === 'moon' ? 'Höhe über dem Mond' : 'Höhe über der Erde', km(s.phase.craft === 'LM' ? s.lmAltitudeKm : s.altitudeKm)]);
    rows.push([s.phase.scene === 'ascent' ? 'Geschwindigkeit im Raum' : 'Geschwindigkeit', speed(s.speedKms)]);
  }
  if (s.gLoad > 0.05 || s.phase.scene === 'entry') rows.push(['Andruck', `${de(s.gLoad, 1)} <small>g</small>`, s.gLoad > 4]);
  if (s.stage) rows.push(['Stufe', `${s.stage} <small>von 3</small>`]);
  rows.push(['Bis zur Erde', km(Math.max(0, s.earthDistanceKm - 6378))], ['Bis zum Mond', km(Math.max(0, s.moonDistanceKm - 1737))]);
  return rows;
}

function renderReadouts() {
  const rows = source === 'landing' && landing.sim ? landing.readouts() : readouts();
  $('readouts').innerHTML = rows.map(([label, value, warn]) => `<div${warn ? ' class="is-warning"' : ''}><dt>${label}</dt><dd>${value}</dd></div>`).join('');
}

// ---- the visualisation window ----------------------------------------------------------
const canvas = $('scene');
const ctx = canvas.getContext('2d');
let size = { width: 0, height: 0 };
new ResizeObserver(() => {
  const box = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  size = { width: box.width, height: box.height };
  canvas.width = Math.round(box.width * dpr);
  canvas.height = Math.round(box.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}).observe(canvas);

function paintScene() {
  if (!size.width) return;
  if (source === 'landing' && landing.sim && drawScene) {
    // The same descent scene as in the replay, drawn from the simulated vehicle's true state.
    const view = landing.view();
    const t = T.PDI + Math.min(Math.max(view.t, 0), T.TOUCHDOWN - T.PDI);
    drawScene(ctx, size, { scene: 'descent', t, state: stateAt(t), descent: view, reducedMotion: reducedMotion.matches });
    return;
  }
  const state = mission.state;
  if (drawScene) {
    drawScene(ctx, size, { scene: state.phase.scene, t: mission.t, state, descent: mission.descent?.state ?? null, reducedMotion: reducedMotion.matches });
  } else {
    ctx.fillStyle = '#0b0d0e';
    ctx.fillRect(0, 0, size.width, size.height);
  }
}

// ---- main loop ---------------------------------------------------------------------------
let lastFrame = performance.now();
let lastPhase = null;
const dateFormat = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'UTC' });

function frame(now) {
  // A tab that was in the background comes back with one huge gap; do not replay it.
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;

  requestAnimationFrame(frame);   // first, so that an error below cannot stop the clock for good

  let snapshot;
  if (source === 'landing' && landing.sim) {
    snapshot = landing.frame(dt);
    mission.dsky.tick(mission.dsky.now + dt);
  } else if (source === 'live' && lab.computers[liveCraft]) {
    lab.run(liveCraft, dt);
    snapshot = lab.computers[liveCraft].dsky.snapshot();
    mission.dsky.tick(mission.dsky.now + dt);
  } else {
    mission.advance(dt);
    snapshot = mission.dsky.snapshot();
  }
  dsky.render(snapshot);
  paintScene();
  renderStep();

  if (now - lastSlow > 180) {
    lastSlow = now;
    const inLanding = source === 'landing' && landing.sim;
    const clockTime = inLanding ? landing.sim.missionTime : mission.t;
    const phase = inLanding ? LANDING_PHASE : phaseAt(mission.t);
    $('get').textContent = formatGet(clockTime);
    $('utc').textContent = `${dateFormat.format(utcAt(clockTime))} UTC`;
    if (phase !== lastPhase) {
      lastPhase = phase;
      $('phase-title').textContent = phase.title;
      $('phase-summary').textContent = phase.summary;
      canvas.setAttribute('aria-label', `${phase.title}. ${phase.summary}`);
    }
    if (inLanding) landing.render();
    dsky.setCraft(craft());
    $('craft').textContent = source === 'landing'
      ? 'Luminary 099 fliegt Eagle selbst: Trägheitsplattform, Landeradar, Triebwerk und Steuerdüsen sind simuliert und an den emulierten Bordcomputer angeschlossen.'
      : source === 'live'
      ? `${PROGRAMS[liveCraft].title}, die Flugsoftware von ${PROGRAMS[liveCraft].craft}, läuft im emulierten Bordcomputer. Die Missionsuhr steht solange.`
      : loadError || `DSKY von ${PROGRAMS[craft()].craft}. Die Anzeige folgt dem Missionsablauf.`;
    const flyingNow = Boolean(mission.descent && !mission.descent.state.outcome);
    if (source === 'mission') $('skip').disabled = flyingNow;   // nothing to skip to while Eagle is coming down
    $('hold').hidden = !(mission.holding && source === 'mission');
    $('flight').hidden = !(mission.descent?.state.manual && !mission.descent.state.outcome && source === 'mission');
    $('flight-hint').textContent = mission.descent?.state.autopilot
      ? 'Armstrong fliegt. Mit einer Pfeiltaste oder einem der Knöpfe übernimmst du.'
      : 'Du fliegst. Pfeil hoch und runter stellen die Sinkrate, Pfeil links und rechts die Neigung.';
    renderTimeline();
    renderReadouts();
    renderPlain(snapshot);
    renderLab();
    if (!shownEvent) showEvent(lastEventAt(mission.t));
  }
}

// ---- start ----------------------------------------------------------------------------------
syncTransport();
showEvent(lastEventAt(mission.t));
requestAnimationFrame(frame);

import('./viz/scenes.js').then((m) => { drawScene = m.drawScene; }).catch((error) => console.error('Die Szenen konnten nicht geladen werden.', error));
for (const who of ['LM', 'CM']) {
  fetch(`roms/${PROGRAMS[who].name}.reference.json`).then((r) => r.json()).then((ref) => { reference[who] = ref; plainSignature = ''; })
    .catch((error) => console.error('Die Verb- und Noun-Liste konnte nicht geladen werden.', error));
}

// ---- handbook and command line (src/manual.js) ---------------------------------------
initManual({
  typeKeys: (shorthand) => typeKeys(shorthand),
  craft,
  source: () => source,
  reference: (who) => reference[who],
  snapshot: () => (source === 'landing' && landing.sim ? landing.sim.dsky.snapshot()
    : source === 'live' && lab.computers[liveCraft] ? lab.computers[liveCraft].dsky.snapshot() : mission.dsky.snapshot()),
});

// For the end-to-end test and for the curious at the console.
window.apollo = { mission, lab, landing, get source() { return source; }, setSource };
