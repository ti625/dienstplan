/* Dienstplan – Oberfläche. Daten nur lokal (localStorage). */
const P = Planner, $ = s => document.querySelector(s), view = $('#view'), sheet = $('#sheet');
const KEY = 'dienstplan-v1';
const DEF = {
  settings: {
    open: '08:00', close: '20:00', minStaff: 2, minShift: 3, maxShift: 9, breaks: [{ ab: 6, pause: 1 }],
    shifts: [{ name: 'Früh', start: '08:00', end: '14:00' }, { name: 'Spät', start: '14:00', end: '20:00' }],
    restCheck: true, restHours: 11, sundayOpen: false, maxDaysCheck: true, maxDays: 5, theme: 'auto', accent: '#2563eb',
  },
  // Stufen sind Vorlagen: Auswahl übernimmt die Werte in den Mitarbeiter
  levels: [
    { id: 'gfb', name: 'GFB', min: 5, max: 10, gfb: true, wage: 13.9, limit: 603 },
    { id: 'h15', name: '15 Std', min: 15, max: 15 },
    { id: 'h20', name: '20 Std', min: 20, max: 20 },
  ],
  emps: [],
  months: {},
};
const MODES = { schicht: 'Schicht', kann: 'Kann nicht', urlaub: 'Urlaub', feiertag: 'Feiertag' };
const HINT = {
  schicht: 'Feld antippen: Schicht setzen, ändern, verschieben oder tauschen.',
  kann: 'Feld antippen: „kann nicht“ an/aus.',
  urlaub: 'Feld antippen: Urlaub an/aus (blau).',
  feiertag: 'Tag antippen: Feiertag an/aus. Der Tag wird gesperrt.',
};
const ACCENTS = ['#2563eb', '#0d9488', '#16a34a', '#ea580c', '#dc2626', '#9333ea', '#475569'];
const WD = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];

let S = load(), tab = 'plan', mode = 'schicht', sheetFn = null;
let ym = (d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`)(new Date());

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s) return { ...JSON.parse(JSON.stringify(DEF)), ...s, settings: { ...DEF.settings, ...s.settings } };
  } catch (e) { console.error(e); }
  return JSON.parse(JSON.stringify(DEF));
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { toast('Speichern fehlgeschlagen – Speicher voll?'); }
}
if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
const md = () => S.months[ym] || (S.months[ym] = { cannot: {}, vacation: {}, holidays: {}, cap: {}, shifts: {} });
const esc = s => String(s ?? '').replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);
const id = () => Math.random().toString(36).slice(2, 9);
const hh = m => { const h = Math.floor(m / 60), mi = m % 60; return mi ? `${h}:${String(mi).padStart(2, '0')}` : String(h); };
const emp = eid => S.emps.find(e => e.id === eid);
function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('on'), 2600); }

function theme() {
  document.documentElement.dataset.theme = S.settings.theme;
  document.documentElement.style.setProperty('--acc', S.settings.accent);
  document.querySelector('meta[name=theme-color]').content = S.settings.accent;
}

/* ---------------- Rendern ---------------- */
function render() {
  theme();
  const [y, m] = ym.split('-').map(Number);
  $('#title').textContent = new Date(y, m - 1, 1).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
  const monthNav = tab === 'plan' || tab === 'over';
  $('#prev').style.visibility = $('#next').style.visibility = monthNav ? '' : 'hidden';
  if (!monthNav) $('#title').textContent = tab === 'team' ? 'Team' : 'Einstellungen';
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  fill(view, { plan: planView, over: overView, team: teamView, set: setView }[tab]());
  if (sheetFn && sheet.open) fill(sheet, sheetFn());
}
// HTML einsetzen, aufgeklappte „Mehr“-Bereiche bleiben offen
function fill(el, html) {
  const open = [...el.querySelectorAll("details[open] summary")].map(s => s.textContent);
  el.innerHTML = html;
  el.querySelectorAll("details summary").forEach(s => { if (open.includes(s.textContent)) s.parentElement.open = true; });
}
const evalNow = () => P.evaluate(S, ym, md().shifts);

function planView() {
  if (!S.emps.length) return `<div class="card empty"><p>Noch keine Mitarbeiter angelegt.</p><button class="btn pri" data-act="goteam">Mitarbeiter anlegen</button></div>`;
  const m = md(), ev = evalNow(), c = ev.c;
  const nW = ev.warn.length, nRed = ev.warn.filter(w => w.type !== 'stunden' && w.type !== 'gfb').length;
  let h = `<div class="row top0"><button class="btn pri" data-act="recalc">↻ Neu planen</button><button class="btn share" data-act="share" aria-label="Teilen">⤴︎ Teilen</button></div>
    <div class="seg">${Object.entries(MODES).map(([k, v]) => `<button data-mode="${k}" class="${mode === k ? 'on' : ''}">${v}</button>`).join('')}</div>
    <p class="hint">${HINT[mode]}</p>
    ${nW ? `<button class="warnbar ${nRed ? '' : 'soft'}" data-act="goover">${nRed ? '⚠️' : 'ℹ️'} ${nW} Hinweis${nW > 1 ? 'e' : ''} ansehen ›</button>` : ''}
    <div class="tw"><table class="plan"><thead><tr><th class="day"></th>${S.emps.map(e => `<th>${esc(e.name)}</th>`).join('')}</tr></thead><tbody>`;
  for (let w = 0; w < c.weeks; w++) {
    const tot = ev.wkTot[w] / 60, cap = c.capH(w);
    h += `<tr class="wk"><th class="day">KW<br>${c.kw[w]}</th><td colspan="${S.emps.length}"><div class="wkin"><span class="${cap != null && tot > cap ? 'over' : ''}">${P.fmtH(tot)} Std</span> von
      <input data-cap="${w}" inputmode="decimal" placeholder="max" value="${esc(m.cap[w] ?? '')}" aria-label="Wochenobergrenze KW ${c.kw[w]}"> Std</div></td></tr>`;
    for (const day of c.days.filter(x => x.wk === w)) {
      const gap = ev.gaps[day.d];
      h += `<tr class="${day.dow === 6 ? 'sat' : ''} ${gap ? 'gap' : ''}"><th class="day" data-day="${day.d}">${P.DOW[day.dow]}<br>${day.d}.${gap ? '<small>Lücke</small>' : ''}</th>`;
      if (day.closed) { h += `<td class="cl" colspan="${S.emps.length}" data-day="${day.d}">${day.holiday ? '🎉 Feiertag' : 'geschlossen'}</td></tr>`; continue; }
      for (const e of S.emps) {
        const k = P.K(e.id, day.d), v = m.shifts[k], bad = ev.bad[k] ? ' bad' : '';
        if (m.vacation[k]) h += `<td class="v${bad}" data-cell="${k}"><span class="t">Urlaub</span></td>`;
        else if (P.real(v)) h += `<td class="${c.isLate(v.s, v.e) ? 'l' : 'e'}${bad}" data-cell="${k}"><span class="t">${hh(v.s)}–${hh(v.e)}</span>${v.locked ? '<br><span class="lk">🔒</span>' : ''}</td>`;
        else if (m.cannot[k]) h += `<td class="x${bad}" data-cell="${k}">✕</td>`;
        else h += `<td class="${bad}" data-cell="${k}">${v && v.off ? '<span class="lk">frei 🔒</span>' : ''}</td>`;
      }
      h += '</tr>';
    }
  }
  return h + `</tbody></table></div>`;
}

function overView() {
  if (!S.emps.length) return `<div class="card empty">Noch keine Mitarbeiter angelegt.</div>`;
  const ev = evalNow(), c = ev.c;
  let h = `<div class="card"><h2>Stunden im Monat</h2>`;
  for (const e of S.emps) {
    const x = ev.st[e.id], T = ev.tgt[e.id], ist = x.mo / 60, min = T.reduce((a, t) => a + t.min, 0), max = T.reduce((a, t) => a + t.max, 0);
    const scale = Math.max(max, ist, 1), off = ist < min - .01 || ist > max + .01;
    h += `<details class="emp"><summary><span class="nm">${esc(e.name)}</span><span class="${off ? "over" : ""}"><b>${P.fmtH(ist)}</b> / ${P.fmtH(min)}–${P.fmtH(max)} Std</span>
      <div class="bar"><b style="width:${ist / scale * 100}%;${ist > max + .01 ? "background:var(--red)" : ""}"></b><i style="left:${min / scale * 100}%"></i></div></summary>
      ${e.gfb && +e.wage > 0 ? `<div>Verdienst <b>${(ist * e.wage).toLocaleString("de-DE", { style: "currency", currency: "EUR" })}</b> von ${(+e.limit || 0).toLocaleString("de-DE", { style: "currency", currency: "EUR" })}</div>` : ""}
      <div class="hint">${x.n} Schichten · ${x.late} spät · ${x.sat} Samstage</div>
      <table class="mini"><tr><th>Woche</th><th>Ist</th><th>Min</th><th>Max</th></tr>
      ${T.map((t, w) => { const i = x.wk[w] / 60; return `<tr><td>KW ${c.kw[w]}</td><td class="${i < t.min - .01 || i > t.max + .01 ? "over" : ""}">${P.fmtH(i)}</td><td>${P.fmtH(t.min)}</td><td>${P.fmtH(t.max)}</td></tr>`; }).join("")}</table></details>`;
  }
  h += `<p class="hint">Ist / Min–Max. Antippen für Details pro Woche. Stunden = Anwesenheit minus Pause.</p></div>
    <div class="card"><h2>Hinweise</h2>${ev.warn.length ? ev.warn.map(w => `<div class="w ${w.type}">${esc(w.text)}</div>`).join("") : "<p>✓ Alles in Ordnung.</p>"}</div>
    <details class="card"><summary>Laden pro Woche</summary><table class="mini"><tr><th>Woche</th><th>Geplant</th><th>Obergrenze</th></tr>
    ${ev.wkTot.map((t, w) => { const cap = c.capH(w); return `<tr><td>KW ${c.kw[w]}</td><td class="${cap != null && t / 60 > cap ? "over" : ""}">${P.fmtH(t / 60)}</td><td>${cap == null ? "–" : P.fmtH(cap)}</td></tr>`; }).join("")}</table></details>`;
  return h;
}
const levelName = e => (S.levels.find(l => l.id === e.level) || {}).name || '';

function teamView() {
  let h = `<div class="card list"><h2>Mitarbeiter</h2>${S.emps.map((e, i) => `<button class="item" data-emp="${i}"><span>${esc(e.name)}<small>${esc(levelName(e))} · ${e.min || 0}–${e.max || 0} Std/Woche · ${{ morgens: 'lieber morgens', abends: 'lieber abends' }[e.pref] || 'egal'}${e.only ? ' · nur ' + e.only : ''}</small></span><span>›</span></button>`).join('') || '<p class="hint">Noch niemand angelegt.</p>'}
    <button class="btn pri" data-act="addemp" style="margin-top:12px">+ Mitarbeiter hinzufügen</button></div>
    <details class="card"><summary>Stufen (Vorlagen) bearbeiten</summary><p class="hint">Wählt man beim Mitarbeiter eine Stufe, werden diese Werte übernommen und können dort angepasst werden.</p>`;
  S.levels.forEach((l, i) => {
    h += `<div class="card" style="background:var(--bg)">
      <div class="grid2"><label class="f">Name<input data-bind="levels.${i}.name" value="${esc(l.name)}"></label>
      <label class="sw" style="border:0">GFB / Minijob <input type="checkbox" data-bind="levels.${i}.gfb" ${l.gfb ? 'checked' : ''}></label></div>
      <div class="grid2"><label class="f">Min Std/Woche<input type="number" inputmode="decimal" data-bind="levels.${i}.min" value="${l.min ?? ''}"></label>
      <label class="f">Max Std/Woche<input type="number" inputmode="decimal" data-bind="levels.${i}.max" value="${l.max ?? ''}"></label></div>
      ${l.gfb ? `<div class="grid2"><label class="f">Stundenlohn €<input type="number" step="0.01" inputmode="decimal" data-bind="levels.${i}.wage" value="${l.wage ?? ''}"></label>
      <label class="f">Verdienstgrenze €/Monat<input type="number" step="0.01" inputmode="decimal" data-bind="levels.${i}.limit" value="${l.limit ?? ''}"></label></div>` : ''}
      <button class="btn red" data-dellevel="${i}">Stufe löschen</button></div>`;
  });
  return h + `<button class="btn" data-act="addlevel">+ Stufe hinzufügen</button></details>`;
}

function setView() {
  const s = S.settings, num = (k, step = 1, extra = '') => `<input type="number" inputmode="decimal" step="${step}" data-bind="settings.${k}" value="${s[k]}" ${extra}>`;
  return `<div class="card"><h2>Öffnungszeiten (jeden Tag gleich)</h2>
    <div class="grid2"><label class="f">Öffnet<input type="time" step="900" data-bind="settings.open" value="${s.open}"></label><label class="f">Schließt<input type="time" step="900" data-bind="settings.close" value="${s.close}"></label></div></div>
  <div class="card"><h2>Feste Schichten</h2><p class="hint">Vorlagen für die Planung. Beim Bearbeiten einer Schicht sind auch freie Zeiten möglich.</p>
    ${s.shifts.map((t, i) => `<div class="grid3"><label class="f">Name<input data-bind="settings.shifts.${i}.name" value="${esc(t.name)}"></label><label class="f">Von<input type="time" step="900" data-bind="settings.shifts.${i}.start" value="${t.start}"></label><label class="f">Bis<input type="time" step="900" data-bind="settings.shifts.${i}.end" value="${t.end}"></label><button data-delshift="${i}" aria-label="Schicht löschen">✕</button></div>`).join('')}
    <button class="btn" data-act="addshift">+ Schicht hinzufügen</button></div>
  <details class="card"><summary>Weitere Regeln</summary><h3>Besetzung & Schichtlänge</h3>
    <label class="sw">Mindestbesetzung (Personen) ${num('minStaff', 1, 'min="1"')}</label>
    <label class="sw">Schicht mindestens (Std) ${num('minShift', 0.5)}</label>
    <label class="sw">Schicht höchstens (Std) ${num('maxShift', 0.5)}</label>
  <h3>Pausen</h3><p class="hint">Werden automatisch von der Anwesenheit abgezogen. Während der Pause gilt die zweite Person als anwesend.</p>
    ${s.breaks.map((b, i) => `<div class="grid3" style="grid-template-columns:1fr 1fr auto"><label class="f">ab Std Anwesenheit<input type="number" step="0.5" inputmode="decimal" data-bind="settings.breaks.${i}.ab" value="${b.ab}"></label><label class="f">Pause Std<input type="number" step="0.25" inputmode="decimal" data-bind="settings.breaks.${i}.pause" value="${b.pause}"></label><button data-delbreak="${i}" aria-label="Pausenregel löschen">✕</button></div>`).join('')}
    <button class="btn" data-act="addbreak">+ Pausenregel</button>
  <h3>Gesetzliche Prüfungen</h3>
    <label class="sw">Ruhezeit prüfen <input type="checkbox" data-bind="settings.restCheck" ${s.restCheck ? 'checked' : ''}></label>
    <label class="sw">Ruhezeit (Std) ${num('restHours', 0.5)}</label>
    <label class="sw">Sonntag geöffnet <input type="checkbox" data-bind="settings.sundayOpen" ${s.sundayOpen ? 'checked' : ''}></label>
    <label class="sw">Max. Arbeitstage/Woche prüfen <input type="checkbox" data-bind="settings.maxDaysCheck" ${s.maxDaysCheck ? 'checked' : ''}></label>
    <label class="sw">Max. Arbeitstage (Mo–Sa) ${num('maxDays', 1)}</label>
    <p class="hint">Die Werte (Pause, Ruhezeit, Minijob-Grenze) bitte selbst prüfen, z. B. Arbeitszeitgesetz und Minijob-Zentrale.</p></details>
  <div class="card"><h2>Design</h2>
    <div class="seg">${[['auto', 'Automatisch'], ['light', 'Hell'], ['dark', 'Dunkel']].map(([k, v]) => `<button data-settheme="${k}" class="${s.theme === k ? 'on' : ''}">${v}</button>`).join('')}</div>
    <div class="swatches">${ACCENTS.map(a => `<button data-accent="${a}" class="${s.accent === a ? 'on' : ''}" style="background:${a}" aria-label="Farbe ${a}"></button>`).join('')}<input type="color" data-bind="settings.accent" value="${s.accent}" aria-label="Eigene Farbe"></div></div>
  <p class="hint" style="text-align:center">Alle Daten bleiben nur auf diesem Gerät.</p>`;
}

/* ---------------- Sheets ---------------- */
function openSheet(fn) { sheetFn = fn; sheet.innerHTML = fn(); if (!sheet.open) sheet.showModal(); }
function closeSheet() { sheetFn = null; sheet.close(); }
const head = t => `<button class="x" data-act="close" aria-label="Schließen">✕</button><h2>${t}</h2>`;
const dayLbl = d => { const [y, m] = ym.split('-').map(Number), dt = new Date(y, m - 1, d); return `${P.DOW[dt.getDay()]} ${d}.${m}.`; };

function shiftSheet(k) {
  const [eid, ds] = k.split('|'), d = +ds, e = emp(eid), m = md(), v = m.shifts[k], c = P.ctx(S, ym);
  const s = P.real(v) ? v.s : c.tpls[0].s, en = P.real(v) ? v.e : c.tpls[0].e;
  const others = S.emps.filter(o => o.id !== eid);
  return `<div class="sh">${head(`${esc(e.name)} · ${dayLbl(d)}`)}
    <p class="hint">${P.real(v) ? `Aktuell ${P.fm(v.s)}–${P.fm(v.e)} (${P.fmtH(P.workMin(v, S.settings) / 60)} Std nach Pause)${v.locked ? ' · 🔒 fest' : ''}` : v && v.off ? 'Frei (fest)' : 'Keine Schicht'}</p>
    <div class="chips">${c.tpls.map(t => `<button data-sact="tpl" data-s="${t.s}" data-e="${t.e}" class="${P.real(v) && v.s === t.s && v.e === t.e ? 'on' : ''}">${esc(t.name || 'Schicht')}<small>${P.fm(t.s)}–${P.fm(t.e)}</small></button>`).join('')}
      <button data-sact="off" class="${v && v.off ? 'on' : ''}">Frei<small>fest, ohne Schicht</small></button></div>
    ${P.real(v) ? '<button class="btn red" data-sact="del">Schicht löschen</button>' : ''}
    <details><summary>Mehr: andere Zeit, tauschen, verschieben</summary>
    <div class="grid2"><label class="f">Von<input type="time" step="900" id="fs" value="${P.fm(s)}"></label><label class="f">Bis<input type="time" step="900" id="fe" value="${P.fm(en)}"></label></div>
    <button class="btn" data-sact="time">Zeit übernehmen</button>
    ${P.real(v) ? `<div class="grid2" style="margin-top:8px">
      <label class="f">Tauschen mit<select id="swp"><option value="">– wählen –</option>${others.map(o => `<option value="${o.id}">${esc(o.name)}${P.real(m.shifts[P.K(o.id, d)]) ? ' (' + P.fm(m.shifts[P.K(o.id, d)].s) + ')' : ''}</option>`).join('')}</select></label>
      <label class="f">Verschieben auf<select id="mov"><option value="">– Tag –</option>${c.days.filter(x => !x.closed && x.d !== d).map(x => `<option value="${x.d}">${dayLbl(x.d)}</option>`).join('')}</select></label></div>` : ''}
    ${v && v.locked ? '<button class="btn" data-sact="unlock" style="margin-top:8px">🔓 Wieder automatisch planen</button>' : ''}</details></div>`;
}

function daySheet(d) {
  const m = md(), ev = evalNow(), g = ev.gaps[d] || [], c = ev.c, day = c.days[d - 1];
  const list = S.emps.filter(e => P.real(m.shifts[P.K(e.id, d)])).map(e => { const v = m.shifts[P.K(e.id, d)]; return `${esc(e.name)} ${P.fm(v.s)}–${P.fm(v.e)}`; });
  return `<div class="sh">${head(`${WD[day.dow]}, ${d}.${c.m}.`)}
    ${g.map(x => `<div class="w luecke">Lücke ${P.fm(x.s)}–${P.fm(x.e)}: nur ${x.n} Person(en)</div>`).join('')}
    ${ev.warn.filter(w => w.d === d && w.type !== 'luecke').map(w => `<div class="w ${w.type}">${esc(w.text)}</div>`).join('')}
    <p>${list.length ? list.join('<br>') : 'Keine Schichten.'}</p>
    <button class="btn ${m.holidays[d] ? '' : 'pri'}" data-sact="holiday" data-d="${d}">${m.holidays[d] ? 'Feiertag aufheben' : '🎉 Als Feiertag sperren'}</button></div>`;
}

function empSheet(i) {
  const e = S.emps[i], b = k => `emps.${i}.${k}`;
  return `<div class="sh">${head(esc(e.name || 'Mitarbeiter'))}
    <label class="f">Name<input data-bind="${b('name')}" value="${esc(e.name)}"></label>
    <label class="f">Stufe (Vorlage)<select data-level="${i}"><option value="">– eigene –</option>${S.levels.map(l => `<option value="${l.id}" ${e.level === l.id ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></label>
    <div class="grid2"><label class="f">Min Std/Woche<input type="number" inputmode="decimal" data-bind="${b('min')}" value="${e.min ?? ''}"></label><label class="f">Max Std/Woche<input type="number" inputmode="decimal" data-bind="${b('max')}" value="${e.max ?? ''}"></label></div>
    <label class="sw">GFB / Minijob <input type="checkbox" data-bind="${b('gfb')}" ${e.gfb ? 'checked' : ''}></label>
    ${e.gfb ? `<div class="grid2"><label class="f">Stundenlohn €<input type="number" step="0.01" inputmode="decimal" data-bind="${b('wage')}" value="${e.wage ?? ''}"></label><label class="f">Verdienstgrenze €/Monat<input type="number" step="0.01" inputmode="decimal" data-bind="${b('limit')}" value="${e.limit ?? ''}"></label></div>` : ''}
    <label class="f">Wunsch<select data-bind="${b('pref')}">${[['', 'egal'], ['morgens', 'lieber morgens'], ['abends', 'lieber abends']].map(([k, v]) => `<option value="${k}" ${(e.pref || '') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    <details><summary>Mehr: nur morgens/abends, Ruhetag, feste Zeiten</summary><label class="f">Fest<select data-bind="${b('only')}">${[['', '– keine Einschränkung –'], ['morgens', 'nur morgens'], ['abends', 'nur abends']].map(([k, v]) => `<option value="${k}" ${(e.only || '') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    <label class="f">Fester Ruhetag<select data-bind="${b('restDay')}" data-num>${['', 1, 2, 3, 4, 5, 6, 0].map(k => `<option value="${k}" ${String(e.restDay ?? '') === String(k) ? 'selected' : ''}>${k === '' ? '– wechselt fair –' : WD[k]}</option>`).join('')}</select></label>
    <h3>Feste Wochenzeiten</h3>
    ${(e.fixed || []).map((f, j) => `<div class="grid3"><label class="f">Tag<select data-bind="${b(`fixed.${j}.dow`)}" data-num>${[1, 2, 3, 4, 5, 6, 0].map(k => `<option value="${k}" ${+f.dow === k ? 'selected' : ''}>${WD[k]}</option>`).join('')}</select></label><label class="f">Von<input type="time" step="900" data-bind="${b(`fixed.${j}.start`)}" value="${f.start}"></label><label class="f">Bis<input type="time" step="900" data-bind="${b(`fixed.${j}.end`)}" value="${f.end}"></label><button data-delfixed="${i}.${j}" aria-label="Feste Zeit löschen">✕</button></div>`).join('')}
    <button class="btn" data-addfixed="${i}">+ Feste Zeit</button></details>
    <button class="btn red" data-delemp="${i}" style="margin-top:16px">Mitarbeiter löschen</button></div>`;
}

/* ---------------- Aktionen ---------------- */
function setPath(path, val) {
  const ks = path.split('.'); let o = S;
  for (const k of ks.slice(0, -1)) o = o[k];
  o[ks[ks.length - 1]] = val;
}
const lock = (k, v) => { md().shifts[k] = { ...v, locked: true }; };

function onSheetAct(a, btn) {
  const k = sheet.dataset.key, m = md();
  if (a === 'holiday') return toggleHoliday(+btn.dataset.d);
  else if (a === 'tpl') lock(k, { s: +btn.dataset.s, e: +btn.dataset.e });
  else if (a === 'off') lock(k, { off: true });
  else if (a === 'time') {
    const s = P.tm($('#fs').value), e = P.tm($('#fe').value);
    if (!(e > s)) return toast('„Bis“ muss nach „Von“ liegen');
    lock(k, { s, e });
  } else if (a === 'del') delete m.shifts[k];
  else if (a === 'unlock') { const v = { ...m.shifts[k] }; delete v.locked; if (v.off) delete m.shifts[k]; else m.shifts[k] = v; }
  save(); render();
  if (['tpl', 'off', 'time', 'del'].includes(a)) { closeSheet(); toast(a === 'del' ? 'Schicht gelöscht' : 'Gespeichert 🔒'); }
}

// Tauschen (gleicher Tag, anderer Mitarbeiter) und Verschieben (gleicher Mitarbeiter, anderer Tag)
function swapOrMove(kind, val) {
  const k = sheet.dataset.key, [eid, d] = k.split('|'), m = md(), a = m.shifts[k];
  if (!val || !P.real(a)) return;
  if (kind === 'swp') {
    const ok = P.K(val, d), b = m.shifts[ok];
    lock(ok, { s: a.s, e: a.e });
    if (P.real(b)) lock(k, { s: b.s, e: b.e }); else lock(k, { off: true });
    toast(`Getauscht mit ${emp(val).name} 🔒`);
  } else {
    lock(P.K(eid, val), { s: a.s, e: a.e });
    delete m.shifts[k];
    toast(`Verschoben auf ${dayLbl(+val)} 🔒`);
  }
  save(); closeSheet(); render();
}

function toggleHoliday(d) {
  const m = md();
  if (m.holidays[d]) delete m.holidays[d];
  else { m.holidays[d] = true; for (const e of S.emps) delete m.shifts[P.K(e.id, d)]; }
  save(); render();
}

document.querySelector('.tabs').addEventListener('click', e => {
  const b = e.target.closest('[data-tab]'); if (!b) return;
  tab = b.dataset.tab; render(); scrollTo(0, 0);
});
$('#prev').onclick = () => shiftMonth(-1);
$('#next').onclick = () => shiftMonth(1);
function shiftMonth(n) { const [y, m] = ym.split('-').map(Number), d = new Date(y, m - 1 + n, 1); ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; render(); }

document.addEventListener('click', ev => {
  const t = ev.target, q = s => t.closest(s);
  let b;
  if ((b = q('[data-act]'))) return act(b.dataset.act);
  if ((b = q('[data-sact]'))) return onSheetAct(b.dataset.sact, b);
  if ((b = q('[data-mode]'))) { mode = b.dataset.mode; return render(); }
  if ((b = q('[data-cell]'))) {
    const k = b.dataset.cell, m = md();
    if (mode === 'schicht') { sheet.dataset.key = k; return openSheet(() => shiftSheet(k)); }
    if (mode === 'feiertag') return toggleHoliday(+k.split('|')[1]);
    const o = mode === 'kann' ? m.cannot : m.vacation;
    if (o[k]) delete o[k]; else { o[k] = true; delete m.shifts[k]; }
    save(); return render();
  }
  if ((b = q('[data-day]'))) { const d = +b.dataset.day; if (mode === 'feiertag') return toggleHoliday(d); return openSheet(() => daySheet(d)); }
  if ((b = q('[data-emp]'))) { const i = +b.dataset.emp; return openSheet(() => empSheet(i)); }
  if ((b = q('[data-settheme]'))) { S.settings.theme = b.dataset.settheme; save(); return render(); }
  if ((b = q('[data-accent]'))) { S.settings.accent = b.dataset.accent; save(); return render(); }
  if ((b = q('[data-delshift]'))) { S.settings.shifts.splice(+b.dataset.delshift, 1); save(); return render(); }
  if ((b = q('[data-delbreak]'))) { S.settings.breaks.splice(+b.dataset.delbreak, 1); save(); return render(); }
  if ((b = q('[data-dellevel]'))) { if (confirm('Stufe löschen?')) { S.levels.splice(+b.dataset.dellevel, 1); save(); render(); } return; }
  if ((b = q('[data-addfixed]'))) { const e = S.emps[+b.dataset.addfixed]; (e.fixed = e.fixed || []).push({ dow: 1, start: S.settings.open, end: P.fm(P.tm(S.settings.open) + 360) }); save(); return render(); }
  if ((b = q('[data-delfixed]'))) { const [i, j] = b.dataset.delfixed.split('.').map(Number); S.emps[i].fixed.splice(j, 1); save(); return render(); }
  if ((b = q('[data-delemp]'))) {
    const i = +b.dataset.delemp;
    if (confirm(`${S.emps[i].name} löschen? Schichten in Vormonaten bleiben gespeichert, werden aber nicht mehr angezeigt.`)) { S.emps.splice(i, 1); save(); closeSheet(); render(); }
  }
});
sheet.addEventListener('click', e => { if (e.target === sheet) closeSheet(); });
sheet.addEventListener('close', () => { sheetFn = null; render(); });

async function act(a) {
  if (a === 'close') return closeSheet();
  if (a === 'goteam') { tab = 'team'; return render(); }
  if (a === 'goover') { tab = 'over'; return render(); }
  if (a === 'recalc') {
    if (P.tm(S.settings.close) <= P.tm(S.settings.open)) return toast('Öffnungszeiten prüfen');
    const r = P.plan(S, ym);
    md().shifts = r.sh; save(); render();
    return toast(r.ev.warn.length ? `Plan erstellt – ${r.ev.warn.length} Warnung(en)` : 'Plan erstellt ✓');
  }
  if (a === 'share') return openSheet(() => `<div class="sh">${head('Plan teilen')}<div class="chips"><button data-act="pdf">📄 PDF<small>zum Ansehen / Drucken</small></button><button data-act="xlsx">📊 Excel<small>zum Weiterbearbeiten</small></button></div></div>`);
  if (a === 'pdf' || a === 'xlsx') {
    closeSheet();
    const g = Export.grid(S, ym, evalNow());
    return Export.share(a === 'pdf' ? Export.pdf(g) : Export.xlsx(g), `Dienstplan-${ym}.${a}`);
  }
  if (a === 'addemp') {
    const l = S.levels[0] || {};
    S.emps.push({ id: id(), name: `Mitarbeiter ${S.emps.length + 1}`, level: l.id || '', min: l.min ?? 0, max: l.max ?? 0, gfb: !!l.gfb, wage: l.wage ?? '', limit: l.limit ?? '', pref: '', only: '', restDay: '', fixed: [] });
    save(); render(); const i = S.emps.length - 1; return openSheet(() => empSheet(i));
  }
  if (a === 'addlevel') { S.levels.push({ id: id(), name: 'Neue Stufe', min: 10, max: 20 }); save(); return render(); }
  if (a === 'addshift') { S.settings.shifts.push({ name: 'Mitte', start: '11:00', end: '17:00' }); save(); return render(); }
  if (a === 'addbreak') { S.settings.breaks.push({ ab: 9, pause: 1.5 }); save(); return render(); }
}

document.addEventListener('change', ev => {
  const t = ev.target;
  if (t.id === 'swp' || t.id === 'mov') return swapOrMove(t.id, t.value);
  if (t.dataset.cap !== undefined) {
    const v = t.value.replace(',', '.').trim();
    if (v === '') delete md().cap[t.dataset.cap]; else if (!isNaN(+v)) md().cap[t.dataset.cap] = +v; else return toast('Bitte eine Zahl eingeben');
    return save(); // kein Neuaufbau: Fokus bleibt im nächsten Feld
  }
  if (t.dataset.level !== undefined) {
    const e = S.emps[+t.dataset.level], l = S.levels.find(x => x.id === t.value);
    e.level = t.value;
    if (l) Object.assign(e, { min: l.min, max: l.max, gfb: !!l.gfb, wage: l.wage ?? '', limit: l.limit ?? '' });
    save(); return render();
  }
  if (!t.dataset.bind) return;
  let v = t.type === 'checkbox' ? t.checked : t.value;
  if (t.type === 'number') { v = v === '' ? '' : +v; if (v !== '' && (isNaN(v) || v < 0)) return toast('Ungültige Zahl'); }
  if (t.dataset.num !== undefined) v = v === '' ? '' : +v;
  setPath(t.dataset.bind, v); save();
  // Tippfelder nicht neu aufbauen, sonst geht der Fokus beim Wechsel ins nächste Feld verloren
  if (t.type === 'checkbox' || t.tagName === 'SELECT') render(); else theme();
});

render();
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js');
