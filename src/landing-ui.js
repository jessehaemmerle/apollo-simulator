// "Echte Landung": the page's side of the closed-loop landing, in which the
// original flight software flies Eagle against simulated hardware
// (src/sim/landing-sim.js). This module owns the cockpit switches, the cue card
// that says what the crew does next, the readouts and the time warp.

import { LandingSim } from './sim/landing-sim.js';
import { BOULDER_FIELD } from './mission/descent.js';
import { keyNames } from './agc/keys.js';

const WARPS = [1, 5, 20, 60];
const FRAME_BUDGET_MS = 11;        // computer time per frame the warp may use before it gives way to drawing
const STICK = 0.35;                // hand controller deflection per arrow key, as a fraction of full travel
const de = (n, digits = 0) => n.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const clock = (seconds) => {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export class LandingUi {
  /**
   * @param {{card: HTMLElement, cockpit: HTMLElement, typeKeys: (shorthand: string) => void, onLeave: () => void}} options
   */
  constructor({ card, cockpit, typeKeys, onLeave }) {
    this.card = card;
    this.cockpit = cockpit;
    this.typeKeys = typeKeys;
    this.onLeave = onLeave;
    /** @type {LandingSim | null} */
    this.sim = null;
    this.loading = null;
    this.warp = 1;
    this.effectiveWarp = 1;
    this.signature = '';
    this.resetCrew();

    cockpit.addEventListener('click', (e) => this.click(e));
    card.addEventListener('click', (e) => this.click(e));
    // The stick buttons deflect for as long as they are held.
    cockpit.addEventListener('pointerdown', (e) => this.stickButton(e, true));
    // The release is watched on the window: a redraw may replace the button while it is held.
    for (const type of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(type, () => this.releaseStickButton());
  }

  resetCrew() {
    this.crew = { mode: 'attHold', armed: false, stopped: false, radarSwitch: 'lgc', n18Answered: false, v57: false, siteConfirmed: false, recent: [] };
    this.stick = { pitch: 0, roll: 0 };
  }

  /** Load the flight software and Eagle's state 15 minutes before ignition. */
  start() {
    this.loading ??= LandingSim.load().then((sim) => {
      this.sim = sim;
      this.resetCrew();
      this.signature = '';
      return sim;
    }).finally(() => { this.loading = null; });
    return this.loading;
  }

  restart() {
    this.sim = null;
    this.warp = 1;
    return this.start();
  }

  // ---- time ------------------------------------------------------------------

  /** Advance by one animation frame of `dt` real seconds; returns the DSKY snapshot. */
  frame(dt) {
    const sim = this.sim;
    const cue = this.cue();
    // The clock runs in real time whenever the crew has something to do, and close to the ground.
    const tm = sim.telemetry();
    const low = tm.sinceIgnition !== null && tm.altitude < 3000;
    this.effectiveWarp = cue.needsCrew || low || tm.touchdown ? 1 : Math.min(this.warp, tm.sinceIgnition !== null ? 20 : 60);
    if (tm.timeToIgnition !== null && tm.timeToIgnition < 40 && tm.sinceIgnition === null) this.effectiveWarp = Math.min(this.effectiveWarp, 5);
    let remaining = dt * this.effectiveWarp;
    const started = performance.now();
    while (remaining > 1e-6) {
      const chunk = Math.min(remaining, 0.05);
      sim.step(chunk);
      remaining -= chunk;
      if (performance.now() - started > FRAME_BUDGET_MS) break;   // a slow machine warps less instead of stuttering
    }
    return sim.dsky.snapshot();
  }

  // ---- crew inputs -------------------------------------------------------------

  pressKey(name, down) {
    const sim = this.sim;
    if (!sim) return;
    if (down) {
      const s = sim.dsky.snapshot();
      if (name === 'PRO' && s.verb === '50' && s.noun === '18') this.crew.n18Answered = true;
      if (name === 'PRO' && s.prog === '68' && s.noun === '43') this.crew.siteConfirmed = true;
      this.crew.recent = [...this.crew.recent, name].slice(-4);
      if (this.crew.recent.join(' ') === 'VERB 5 7 ENTR') this.crew.v57 = true;
    }
    sim.pressKey(name, down);
  }

  /** Arrow keys move the hand controller while the crew flies in attitude hold. */
  key(e, down) {
    if (!this.sim || !e.key.startsWith('Arrow')) return false;
    e.preventDefault();
    if (e.repeat) return true;
    this.deflect({ ArrowUp: 'forward', ArrowDown: 'back', ArrowLeft: 'left', ArrowRight: 'right' }[e.key], down);
    return true;
  }

  deflect(direction, down) {
    const amount = down ? STICK : 0;
    if (direction === 'forward') this.stick.pitch = -amount;
    else if (direction === 'back') this.stick.pitch = amount;
    else if (direction === 'left') this.stick.roll = -amount;
    else if (direction === 'right') this.stick.roll = amount;
    this.sim?.setAca(this.stick.pitch, this.stick.roll, 0);
  }

  stickButton(e, down) {
    const direction = e.target.closest?.('[data-stick]')?.dataset.stick;
    if (!direction) return;
    this.heldStickButton = direction;
    this.deflect(direction, down);
  }

  releaseStickButton() {
    if (!this.heldStickButton) return;
    this.deflect(this.heldStickButton, false);
    this.heldStickButton = null;
  }

  click(e) {
    const button = e.target.closest('button[data-act]');
    if (!button || !this.sim && button.dataset.act !== 'restart') return;
    const sim = this.sim, crew = this.crew;
    const [act, value] = button.dataset.act.split(':');
    switch (act) {
      case 'warp': this.warp = Number(value); break;
      case 'mode': crew.mode = value; sim.setModeControl(value); break;
      case 'arm': crew.armed = !crew.armed; sim.setEngineArm(crew.armed ? 'descent' : 'off'); break;
      case 'stop': crew.stopped = true; crew.armed = false; sim.setEngineStop(true); sim.setEngineArm('off'); break;
      case 'rod': sim.rodClick(Number(value)); break;
      case 'p66': crew.mode = 'attHold'; sim.setModeControl('attHold'); sim.rodClick(+1); break;
      case 'radar': crew.radarSwitch = value; sim.setRendezvousRadarSwitch(value); break;
      case 'keys': this.typeKeys(value); break;
      case 'restart': this.restart(); break;
      case 'leave': this.onLeave(); break;
      default: return;
    }
    this.signature = '';
  }

  // ---- what the crew does next -----------------------------------------------------

  outcome() {
    const view = this.sim.view();
    if (view.outcome === 'landed' && view.x > BOULDER_FIELD.from && view.x < BOULDER_FIELD.to) {
      return { outcome: 'damaged', verdict: 'Aufgesetzt, wohin der Rechner zielte: mitten im Geröllfeld am Westkrater. Ein Landebein steht auf einem Felsbrocken. Armstrong ist deshalb von Hand weitergeflogen.' };
    }
    return { outcome: view.outcome, verdict: view.verdict };
  }

  /** The cue for the current moment: what is happening and what, if anything, the crew should do. */
  cue() {
    const sim = this.sim, crew = this.crew;
    const s = sim.dsky.snapshot();
    const tm = sim.telemetry();
    const flashing = Boolean(sim.dsky.channel11 & 0o40);
    const vn = `${s.verb}${s.noun}`;
    const prog = s.prog.trim();
    const ignited = tm.sinceIgnition !== null;

    if (tm.touchdown) {
      const { outcome, verdict } = this.outcome();
      if (outcome !== 'landed') return { title: outcome === 'crashed' ? 'Eagle ist abgestürzt' : 'Eagle ist beschädigt', text: verdict, end: true };
      if (!crew.stopped) return { title: 'Kontakt: Triebwerk aus', text: 'Die Fühler unter den Landetellern haben den Boden berührt. Triebwerk stoppen und die Zündkreise sichern.', action: ['stop', 'Triebwerk stoppen'], needsCrew: true };
      if (prog !== '68') return { title: 'Landung bestätigen', text: `${verdict} Programm 68 beendet die Flugführung und zeigt, wo Eagle steht.`, keys: 'V37E68E', needsCrew: true };
      if (!crew.siteConfirmed) {
        if (flashing && vn === '0643') return { title: 'Tranquility Base', text: 'Noun 43 blinkt: Breite, Länge und Höhe des Landeplatzes, wie der Rechner sie bestimmt hat. PRO schließt das Programm ab.', keys: 'P', needsCrew: true };
        return { title: 'Programm 68 rechnet', text: 'Der Rechner bestimmt aus seiner Navigation, wo Eagle steht. In etwa einer halben Minute zeigt er es an.' };
      }
      return { title: 'Der Adler ist gelandet', text: verdict, end: true };
    }
    if (flashing && vn === '9962' || flashing && s.verb === '99') {
      return { title: 'Triebwerk freigeben', text: 'Verb 99 blinkt: „Please enable engine.“ Der Rechner zündet erst mit PRO.', keys: 'P', needsCrew: true };
    }
    if (!ignited) {
      if (crew.mode !== 'auto') return { title: 'Lageregelung auf AUTO', text: 'Der Autopilot des Rechners soll die Fähre selbst ausrichten. Der Schalter PGNS MODE CONTROL steht noch auf ATT HOLD.', action: ['mode:auto', 'Auf AUTO schalten'], needsCrew: true };
      if (flashing && vn === '5018') {
        return crew.n18Answered
          ? { title: 'Lage stimmt', text: 'Die Fähre steht in der Brennlage. ENTR beendet das Manöver und lässt Programm 63 weiterrechnen.', keys: 'E', needsCrew: true }
          : { title: 'In Brennlage drehen', text: 'Verb 50 Noun 18 blinkt: Der Rechner bittet um ein Lagemanöver und zeigt die drei Zielwinkel. PRO lässt den Autopiloten mit den Steuerdüsen dorthin drehen.', keys: 'P', needsCrew: true };
      }
      if (!crew.armed) return { title: 'Triebwerk scharf schalten', text: 'Ohne den Schalter DES ENG ARM kann der Rechner das Abstiegstriebwerk nicht zünden.', action: ['arm', 'Scharf schalten'], needsCrew: tm.timeToIgnition !== null && tm.timeToIgnition < 120 };
      const tti = tm.timeToIgnition;
      if (tti !== null && tti < 36) return { title: 'Zündfolge läuft', text: 'Die Anzeige wird kurz dunkel. 7,5 Sekunden vor der Zündung feuern vier Steuerdüsen, damit der Treibstoff am Tankboden liegt. Dann blinkt Verb 99.' };
      return { title: 'Warten auf die Zündung', text: `Programm 63 hat den Zündzeitpunkt berechnet${tti !== null ? `: noch ${clock(tti)} Minuten` : ''}. Noun 62 zeigt Geschwindigkeit, Zeit bis zur Zündung und die bisherige Geschwindigkeitsänderung. Mit dem Zeitraffer geht es schneller.` };
    }
    if (prog === '63') {
      if (s.lamps.alt || s.lamps.vel) return { title: 'Bremsphase', text: 'Das Triebwerk bremst die Bahngeschwindigkeit ab. Die Lampen ALT und VEL leuchten, solange das Landeradar den Boden noch nicht erfasst hat. Der Rechner dreht die Fähre in rund 9 km Höhe selbst mit den Fenstern nach oben.' };
      if (!crew.v57) return { title: 'Landeradar freigeben', text: 'ALT und VEL sind aus: Das Radar misst Höhe und Geschwindigkeit. Erst Verb 57 erlaubt dem Rechner, seine Navigation damit zu korrigieren.', keys: 'V57E', needsCrew: true };
      return { title: 'Bremsphase', text: 'Der Rechner mischt die Radardaten in seine Navigation. Etwa sieben Minuten nach der Zündung drosselt er das Triebwerk, in gut 2 km Höhe schaltet er auf Programm 64.' };
    }
    if (prog === '64') {
      return { title: 'Anflug: Wer landet?', text: 'Programm 64 hat die Fähre aufgerichtet, das Landegebiet liegt im Fenster. Bleibt der Schalter auf AUTO, setzt Programm 65 selbst auf – dort, wohin der Rechner zielt. Zum Selbstfliegen: ATT HOLD und ein Klick am Sinkratenschalter.', action: ['p66', 'Selbst fliegen (P66)'] };
    }
    if (prog === '66') {
      return { title: 'Du fliegst', text: 'In Programm 66 hält der Rechner nur die Sinkrate. Die Lage steuerst du mit den Pfeiltasten: nach vorn neigen beschleunigt, zurück bremst. Der Sinkratenschalter ändert die Sinkrate um einen Fuß pro Sekunde je Klick. Ziel: unter 1 m/s sinken, fast ohne Fahrt.' };
    }
    if (prog === '65') return { title: 'Der Rechner landet', text: 'Programm 65 hält die Fähre aufrecht und senkt sie mit konstanter Sinkrate ab. Du kannst jederzeit mit ATT HOLD und dem Sinkratenschalter übernehmen.', action: ['p66', 'Selbst fliegen (P66)'] };
    return { title: 'Landeanflug', text: 'Die Originalsoftware fliegt.' };
  }

  // ---- drawing ---------------------------------------------------------------------

  /** Rows for the readout strip: [label, html, warn?]. */
  readouts() {
    const tm = this.sim.telemetry();
    const m = (v) => (v >= 2000 ? `${de(v / 1000, 1)} <small>km</small>` : `${de(v)} <small>m</small>`);
    if (tm.sinceIgnition === null) {
      return [
        ['Bis zur Zündung', tm.timeToIgnition === null ? '–' : `${clock(tm.timeToIgnition)} <small>min</small>`],
        ['Höhe', m(tm.altitude)],
        ['Geschwindigkeit', `${de(tm.horizontalSpeed * 3.6)} <small>km/h</small>`],
        ['Treibstoff', `${de(tm.fuelPct, 1)} %`],
        ['Zeitraffer', `${de(this.effectiveWarp)}×`],
      ];
    }
    return [
      ['Höhe', m(tm.altitude)],
      ['Sinkrate', `${de(-tm.verticalSpeed, 1)} <small>m/s</small>`, -tm.verticalSpeed > 2.2 && tm.altitude < 30],
      ['Fahrt', `${de(tm.horizontalSpeed, 1)} <small>m/s</small>`, tm.horizontalSpeed > 1.3 && tm.altitude < 15],
      ['Schub', `${de(tm.throttle * 100)} %`],
      ['Treibstoff', `${de(tm.fuelPct, 1)} %`, tm.fuelPct < 5],
      ['Zum Ziel des Rechners', m(Math.abs(tm.alongTrack))],
      ['Landeradar', tm.radar.rangeGood && tm.radar.velocityGood ? 'erfasst' : 'sucht'],
    ];
  }

  /** The descent scene's view of the vehicle. */
  view() {
    const view = this.sim.view();
    const { outcome, verdict } = view.outcome ? this.outcome() : view;
    return { ...view, outcome, verdict };
  }

  /** Redraw the cue card and the cockpit when something they show has changed. */
  render() {
    const sim = this.sim, crew = this.crew;
    if (!sim) return;
    const cue = this.cue();
    const s = sim.dsky.snapshot();
    const tm = sim.telemetry();
    const flying = tm.sinceIgnition !== null && !tm.touchdown;
    const signature = [cue.title, cue.text, cue.keys, cue.action?.[0], s.lamps.prog, crew.mode, crew.armed, crew.radarSwitch, this.warp,
      this.effectiveWarp, flying, cue.end].join('|');
    if (signature === this.signature) return;
    this.signature = signature;

    const keys = cue.keys ? keyNames(cue.keys) : null;
    const focusWasInside = this.card.contains(document.activeElement) || this.cockpit.contains(document.activeElement);
    const focusedAct = document.activeElement?.dataset?.act;
    this.card.innerHTML = `<h3>${escapeHtml(cue.title)}</h3><p>${escapeHtml(cue.text)}</p>`
      + (keys ? `<div class="keys" lang="en" role="img" aria-label="${escapeHtml(keys.join(', '))}">${keys.map((k) => `<span>${escapeHtml(k)}</span>`).join('')}</div>` : '')
      + (s.lamps.prog ? '<p><strong>PROG leuchtet: ein Programmalarm.</strong> Verb 05 Noun 09 zeigt den Code, RSET löscht die Lampe, KEY REL gibt die Anzeige zurück.</p>' : '')
      + '<div class="card__actions">'
      + (keys ? `<button type="button" class="btn" data-act="keys:${cue.keys}">Die Crew tippen lassen</button>` : '')
      + (cue.action ? `<button type="button" class="btn" data-act="${cue.action[0]}">${escapeHtml(cue.action[1])}</button>` : '')
      + (s.lamps.prog ? '<button type="button" class="btn btn--quiet" data-act="keys:V05N09E">Alarm ablesen</button><button type="button" class="btn btn--quiet" data-act="keys:RK">Quittieren</button>' : '')
      + (cue.end ? '<button type="button" class="btn" data-act="restart">Noch einmal von vorn</button><button type="button" class="btn btn--quiet" data-act="leave">Zurück zum Missionsablauf</button>' : '')
      + '</div>';

    const pressed = (on) => `aria-pressed="${on}"`;
    this.cockpit.innerHTML = `
      <div class="cockpit__group" role="group" aria-label="Zeitraffer">
        <span class="cockpit__label">Zeitraffer</span>
        ${WARPS.map((w) => `<button type="button" class="btn" data-act="warp:${w}" ${pressed(this.warp === w)}>${w}×</button>`).join('')}
        ${this.effectiveWarp < this.warp ? `<span class="cockpit__note">läuft gerade ${de(this.effectiveWarp)}-fach</span>` : ''}
      </div>
      <div class="cockpit__group" role="group" aria-label="Lageregelung">
        <span class="cockpit__label" lang="en">PGNS mode control</span>
        <button type="button" class="btn" data-act="mode:auto" ${pressed(crew.mode === 'auto')}>AUTO</button>
        <button type="button" class="btn" data-act="mode:attHold" ${pressed(crew.mode === 'attHold')}>ATT HOLD</button>
      </div>
      <div class="cockpit__group" role="group" aria-label="Abstiegstriebwerk">
        <span class="cockpit__label" lang="en">Descent engine</span>
        <button type="button" class="btn" data-act="arm" ${pressed(crew.armed)}>ARM</button>
        <button type="button" class="btn" data-act="stop">STOP</button>
      </div>
      <div class="cockpit__group" role="group" aria-label="Sinkratenschalter">
        <span class="cockpit__label">Sinkrate, 1 ft/s je Klick</span>
        <button type="button" class="btn" data-act="rod:1"${flying ? '' : ' disabled'}>Langsamer sinken</button>
        <button type="button" class="btn" data-act="rod:-1"${flying ? '' : ' disabled'}>Schneller sinken</button>
      </div>
      <div class="cockpit__group" role="group" aria-label="Steuerknüppel">
        <span class="cockpit__label">Steuerknüppel, auch Pfeiltasten</span>
        <button type="button" class="btn" data-stick="forward">Vor</button>
        <button type="button" class="btn" data-stick="back">Zurück</button>
        <button type="button" class="btn" data-stick="left">Links</button>
        <button type="button" class="btn" data-stick="right">Rechts</button>
      </div>
      <div class="cockpit__group" role="group" aria-label="Rendezvous-Radar">
        <span class="cockpit__label">Rendezvous-Radar</span>
        <button type="button" class="btn" data-act="radar:lgc" ${pressed(crew.radarSwitch === 'lgc')}>LGC</button>
        <button type="button" class="btn" data-act="radar:slew" ${pressed(crew.radarSwitch === 'slew')}>SLEW wie 1969</button>
        <span class="cockpit__note">${crew.radarSwitch === 'slew' ? 'Die Simulation speist jetzt die Zählimpulse des falsch geschalteten Radars ein. Sie kosten den Rechner rund 15 % seiner Zeit; die Alarme 1201 und 1202 meldet er dann selbst.' : 'In SLEW stand der Schalter am 20. Juli 1969 – die Ursache der Programmalarme.'}</span>
      </div>
      <div class="cockpit__group">
        <button type="button" class="btn" data-act="restart">Von vorn: 15 Minuten vor der Zündung</button>
      </div>`;
    if (focusWasInside && focusedAct) {
      (this.card.querySelector(`[data-act="${focusedAct}"]`) ?? this.cockpit.querySelector(`[data-act="${focusedAct}"]`)
        ?? this.card.querySelector('button'))?.focus();
    }
  }
}
