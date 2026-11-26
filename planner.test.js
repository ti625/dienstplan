// Selbsttest der Planung: node dienstplan-app/planner.test.js
const assert = require('assert');
const P = require('./planner.js');

const state = {
  settings: { open: '08:00', close: '20:00', minStaff: 2, minShift: 3, maxShift: 9, breaks: [{ ab: 6, pause: 1 }],
    shifts: [{ name: 'Früh', start: '08:00', end: '14:00' }, { name: 'Spät', start: '14:00', end: '20:00' }],
    restCheck: true, restHours: 11, sundayOpen: false, maxDaysCheck: true, maxDays: 5 },
  emps: [
    { id: 'a', name: 'Anna', min: 20, max: 25, pref: 'morgens' },
    { id: 'b', name: 'Ben', min: 20, max: 25, pref: 'abends' },
    { id: 'c', name: 'Cem', min: 15, max: 20, only: 'morgens' },
    { id: 'd', name: 'Dora', min: 15, max: 20, restDay: 6 },
    { id: 'e', name: 'Eva', min: 15, max: 20 },
    { id: 'f', name: 'Finn', min: 5, max: 10, gfb: true, wage: 13.9, limit: 603 },
  ],
  months: { '2026-12': { cannot: { 'a|3': true }, vacation: { 'b|7': true, 'b|8': true }, holidays: { 25: true, 26: true }, cap: { 1: 120 }, shifts: { 'e|2': { s: 600, e: 900, locked: true } } } },
};

const r = P.plan(state, '2026-12');
const sh = r.sh, ev = r.ev;
console.log('Versuche:', r.tries, 'Score:', Math.round(ev.score));
ev.warn.forEach(w => console.log(' -', w.type, w.text));

assert.deepStrictEqual(sh['e|2'], { s: 600, e: 900, locked: true }, 'Handänderung bleibt');
assert.ok(!sh['a|3'], '„kann nicht“ wird beachtet');
assert.ok(!sh['b|7'] && !sh['b|8'], 'Urlaub wird beachtet');
assert.ok(!Object.keys(sh).some(k => /\|(25|26|6|13|20|27)$/.test(k)), 'Feiertage und Sonntage bleiben frei');
assert.ok(!Object.keys(sh).some(k => /^d\|(5|12|19)$/.test(k)), 'fester Ruhetag (Samstag)');
for (const [k, v] of Object.entries(sh)) if (k[0] === 'c') assert.ok(v.s + v.e <= 480 + 1200, '„nur morgens“');
assert.strictEqual(ev.warn.filter(w => w.type === 'luecke').length, 0, 'keine Besetzungslücken');
assert.strictEqual(ev.warn.filter(w => w.type === 'schluessel').length, 0, 'Schlüsselregel erfüllt');
assert.strictEqual(ev.warn.filter(w => w.type === 'regel').length, 0, 'keine Regelverstöße');
assert.ok(ev.wkTot[1] / 60 <= 120 + 1e-6 || ev.warn.some(w => w.type === 'stunden'), 'Obergrenze eingehalten oder gemeldet');
assert.strictEqual(P.workMin({ s: 480, e: 840 }, state.settings), 300, '6 Std Anwesenheit = 5 Std Arbeit');

// Zu wenig Personal → Lücke wird mit Grund gemeldet
const small = { ...state, emps: state.emps.slice(0, 1) };
const ev2 = P.plan(small, '2026-12', 3).ev;
assert.ok(ev2.warn.some(w => w.type === 'luecke' && /verfügbar/.test(w.text)), 'Lücke mit Grund');
console.log('OK');

// Schlüsselregel unter Druck: zufällige Monate mit „kann nicht“ und Urlaub
let rs = 7; const rnd = () => (rs = (rs * 16807) % 2147483647) / 2147483647;
let fails = 0, tight = 0;
for (let run = 0; run < 40; run++) {
  const s2 = JSON.parse(JSON.stringify(state)); s2.emps.forEach(e => { delete e.only; delete e.restDay; });
  s2.emps.push({ id: "g", name: "Gina", min: 15, max: 20 }, { id: "h", name: "Hugo", min: 15, max: 20 });
  const m2 = s2.months['2026-12'] = { cannot: {}, vacation: {}, holidays: {}, cap: {}, shifts: {} };
  for (const e of s2.emps) for (let d = 1; d <= 31; d++) if (rnd() < 0.12) m2.cannot[e.id + '|' + d] = true;
  const ev3 = P.plan(s2, '2026-12', 10).ev;
  const kf = ev3.warn.filter(w => w.type === "schluessel");
  if (ev3.warn.some(w => w.type === "luecke")) { tight++; continue; } // Team zu klein: Lücke wird ohnehin rot gemeldet
  fails += kf.length;
  if (kf.length && process.env.DEBUG) console.log(run, kf.map(w => w.text + " | kann nicht am Tag: " + s2.emps.filter(e => m2.cannot[e.id + "|" + w.d]).map(e => e.name)), ev3.warn.filter(w => w.type === "luecke").map(w => w.text));
}
console.log('Schlüsselregel verletzt in', fails, 'Tagen bei', 40 - tight, 'lösbaren Zufallsmonaten');
assert.strictEqual(fails, 0, 'Schlüsselregel in Zufallsmonaten');
console.log('OK Stresstest');
