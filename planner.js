/* Dienstplan – Planungslogik und Prüfungen (ohne Oberfläche, auch in Node testbar).
   Zeiten intern in Minuten ab 0:00. Schicht = { s, e } (+ locked, fixed, off). */
(function (root) {
  const SLOT = 15;
  const tm = t => { const [h, m] = String(t || '0:0').split(':').map(Number); return h * 60 + (m || 0); };
  const fm = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  const DOW = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
  const real = v => !!v && !v.off;
  const K = (id, d) => id + '|' + d;
  const EMPTY = { cannot: {}, vacation: {}, holidays: {}, cap: {}, shifts: {} };

  const pauseMin = (len, rules) => (rules || []).reduce((p, r) => len >= r.ab * 60 ? Math.max(p, Math.round(r.pause * 60)) : p, 0);
  const workMin = (sh, set) => { const len = sh.e - sh.s; return Math.max(0, len - pauseMin(len, set.breaks)); };

  function isoWeek(dt) {
    const d = new Date(Date.UTC(dt.getFullYear(), dt.getMonth(), dt.getDate()));
    d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
    return Math.ceil(((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7);
  }

  // Alles, was Planung und Prüfung gemeinsam brauchen
  function ctx(state, ym) {
    const set = state.settings, md = state.months[ym] || EMPTY;
    const [y, m] = ym.split('-').map(Number), n = new Date(y, m, 0).getDate();
    const off = (new Date(y, m - 1, 1).getDay() + 6) % 7;
    const days = [];
    for (let d = 1; d <= n; d++) {
      const dow = new Date(y, m - 1, d).getDay();
      days.push({ d, dow, wk: Math.floor((d - 1 + off) / 7), holiday: !!md.holidays[d], closed: (dow === 0 && !set.sundayOpen) || !!md.holidays[d] });
    }
    const weeks = days[n - 1].wk + 1;
    const kw = Array.from({ length: weeks }, (_, w) => isoWeek(new Date(y, m - 1, days.find(x => x.wk === w).d)));
    const O = tm(set.open), C = tm(set.close);
    let tpls = (set.shifts || []).map(t => ({ name: t.name, s: Math.max(O, tm(t.start)), e: Math.min(C, tm(t.end)) })).filter(t => t.e - t.s >= 60);
    if (!tpls.length) tpls = [{ name: 'Früh', s: O, e: Math.min(C, O + set.maxShift * 60) }, { name: 'Spät', s: Math.max(O, C - set.maxShift * 60), e: C }];
    const emps = state.emps;
    const avail = (e, day) => !!day && !day.closed && !md.cannot[K(e.id, day.d)] && !md.vacation[K(e.id, day.d)] && !(e.restDay != null && e.restDay !== '' && +e.restDay === day.dow);
    const full = set.sundayOpen ? 7 : 6;
    // Mindeststunden anteilig (Randwochen, Feiertage, Urlaub senken sie); Max bleibt die volle Wochengrenze
    const tgt = {};
    for (const e of emps) tgt[e.id] = Array.from({ length: weeks }, (_, w) => {
      const f = Math.min(1, days.filter(x => x.wk === w && !x.closed && !md.vacation[K(e.id, x.d)]).length / full);
      return { min: (+e.min || 0) * f, max: +e.max || 0 };
    });
    const gfbH = e => e.gfb && +e.wage > 0 && +e.limit > 0 ? e.limit / e.wage : Infinity;
    const capH = w => md.cap[w] === '' || md.cap[w] == null ? null : +md.cap[w];
    const isLate = (s, e) => s + e > O + C; // Schichtmitte nach Tagesmitte
    return { set, md, y, m, n, days, weeks, kw, O, C, tpls, emps, avail, tgt, gfbH, capH, isLate };
  }

  function newStats(c) {
    const st = {};
    for (const e of c.emps) st[e.id] = { wk: Array(c.weeks).fill(0), dw: Array(c.weeks).fill(0), mo: 0, late: 0, sat: 0, n: 0, pref: 0 };
    return st;
  }
  function book(c, st, wkTot, e, day, v) {
    const x = st[e.id], w = workMin(v, c.set), late = c.isLate(v.s, v.e);
    x.wk[day.wk] += w; x.dw[day.wk]++; x.mo += w; x.n++; wkTot[day.wk] += w;
    if (late) x.late++;
    if (day.dow === 6) x.sat++;
    if ((e.pref === 'morgens' && late) || (e.pref === 'abends' && !late)) x.pref++;
  }

  // Ein Planungsversuch. rnd = Zufallszahlen für Abwechslung bei gleichwertigen Lösungen.
  function attempt(state, ym, rnd) {
    const c = ctx(state, ym), { set, md, days, O, C, emps, tpls, tgt } = c;
    const sh = {}, st = newStats(c), wkTot = Array(c.weeks).fill(0);
    const at = (id, d) => sh[K(id, d)];
    const restMin = set.restCheck ? set.restHours * 60 : 0;

    // 1. Fest gesetzt: Handänderungen, dann feste Wochenzeiten
    for (const [k, v] of Object.entries(md.shifts || {})) if (v.locked) sh[k] = { ...v };
    for (const e of emps) for (const f of e.fixed || []) for (const day of days)
      if (+f.dow === day.dow && c.avail(e, day) && !at(e.id, day.d)) sh[K(e.id, day.d)] = { s: tm(f.start), e: tm(f.end), fixed: true };
    for (const e of emps) for (const day of days) if (real(at(e.id, day.d))) book(c, st, wkTot, e, day, at(e.id, day.d));

    const restOk = (id, d, s, en) => {
      const p = at(id, d - 1), nx = at(id, d + 1);
      return !(real(p) && 1440 - p.e + s < restMin) && !(real(nx) && 1440 - en + nx.s < restMin);
    };
    const ok = (e, d, s, en) => {
      const day = days[d - 1];
      if (!c.avail(e, day) || at(e.id, d)) return false;
      const late = c.isLate(s, en);
      if ((e.only === 'morgens' && late) || (e.only === 'abends' && !late)) return false;
      if (set.maxDaysCheck && st[e.id].dw[day.wk] >= set.maxDays) return false;
      return restOk(e.id, d, s, en);
    };
    // Kann e am Morgen nach Tag d aufschließen? (frei oder schon Frühschicht, Ruhezeit, max. Tage)
    const canOpen = (e, d) => {
      const nd = days[d]; if (!nd || nd.closed) return true;
      const v = at(e.id, d + 1); if (v) return real(v) && v.s <= O;
      return c.avail(e, nd) && 1440 - C + O >= restMin && !(set.maxDaysCheck && st[e.id].dw[nd.wk] >= set.maxDays);
    };
    const score = (e, day, s, en) => {
      const x = st[e.id], T = tgt[e.id][day.wk], h = x.wk[day.wk] / 60, w = workMin({ s, e: en }, set) / 60, late = c.isLate(s, en);
      let sc = h < T.min ? -(T.min - h) * 3 : (h - T.min) * 2;   // erst Mindeststunden
      if (h + w > T.max + 1e-6) sc += 300;
      if (x.mo / 60 + w > c.gfbH(e)) sc += 300;
      const cap = c.capH(day.wk); if (cap != null && wkTot[day.wk] / 60 + w > cap) sc += 30;
      sc += (late ? x.late : x.n - x.late) * 1.5;               // Spätschichten fair
      if (day.dow === 6) sc += x.sat * 4;                        // Wochenenden fair
      if ((e.pref === 'morgens' && late) || (e.pref === 'abends' && !late)) sc += 6;
      if (real(at(e.id, day.d - 1)) && real(at(e.id, day.d - 2))) sc += 3; // freie Tage verteilen
      return sc + rnd() * 4;
    };
    const put = (e, day, s, en) => { const v = { s, e: en }; sh[K(e.id, day.d)] = v; book(c, st, wkTot, e, day, v); };

    // 2.–4. Mindestbesetzung pro Tag + Schlüsselregel
    for (const day of days) {
      if (day.closed) continue;
      const d = day.d, slots = Math.ceil((C - O) / SLOT), cov = Array(slots).fill(0);
      const mark = v => { for (let i = Math.max(0, Math.floor((v.s - O) / SLOT)); i < Math.min(slots, Math.ceil((v.e - O) / SLOT)); i++) cov[i]++; };
      for (const e of emps) if (real(at(e.id, d))) mark(at(e.id, d));
      const pd = days[d - 2], closers = pd && !pd.closed ? emps.filter(e => real(at(e.id, d - 1)) && at(e.id, d - 1).e >= C) : [];
      const keyOk = () => !closers.length || closers.some(e => real(at(e.id, d)) && at(e.id, d).s <= O);
      let keyTried = false;
      for (let guard = 0; guard < 60; guard++) {
        const i = cov.findIndex(x => x < set.minStaff), needKey = !keyOk() && !keyTried;
        if (i < 0 && !needKey) break;
        const t = needKey ? O : O + i * SLOT;
        let opts = tpls.filter(p => p.s <= t && p.e > t);
        // freie Zeit, wenn keine Vorlage passt: bis die Lücke zu ist, 3–9 Std
        let j = i < 0 ? 0 : i; while (j < slots && cov[j] < set.minStaff) j++;
        let gs = t, ge = Math.min(C, Math.max(O + j * SLOT, t + set.minShift * 60), t + set.maxShift * 60);
        if (ge - gs < set.minShift * 60) gs = Math.max(O, ge - set.minShift * 60);
        opts = opts.concat([{ s: gs, e: ge, gen: true }]);
        const pool = needKey ? closers : emps;
        const lateNeedsOpener = !emps.some(e => real(at(e.id, d)) && at(e.id, d).e >= C && canOpen(e, d));
        let best = null;
        for (const e of pool) for (const o of opts) {
          if (needKey && o.s > O) continue;
          if (!ok(e, d, o.s, o.e)) continue;
          let sc = score(e, day, o.s, o.e) + (o.gen ? 20 : 0);
          if (o.e >= C && lateNeedsOpener && !canOpen(e, d)) sc += 400;
          if (!best || sc < best.sc) best = { e, o, sc };
        }
        if (best) { put(best.e, day, best.o.s, best.o.e); mark(best.o); continue; }
        if (needKey) { keyTried = true; continue; }
        // Schicht verlängern statt neue Person
        let ext = null;
        for (const e of emps) {
          const v = at(e.id, d); if (!real(v) || v.locked || v.fixed) continue;
          const s = Math.min(v.s, t), en = Math.max(v.e, Math.min(O + j * SLOT, s + set.maxShift * 60));
          if (en <= t || en - s > set.maxShift * 60 || !restOk(e.id, d, s, en)) continue;
          if (!ext || en - s < ext.en - ext.s) ext = { e, s, en, v };
        }
        if (ext) {
          sh[K(ext.e.id, d)] = { s: ext.s, e: ext.en };
          const dw = workMin({ s: ext.s, e: ext.en }, set) - workMin(ext.v, set);
          st[ext.e.id].wk[day.wk] += dw; st[ext.e.id].mo += dw; wkTot[day.wk] += dw;
          cov.fill(0); for (const e of emps) if (real(at(e.id, d))) mark(at(e.id, d));
          continue;
        }
        cov[i] = Infinity; // Lücke bleibt – Prüfung meldet sie rot
      }
      // Schlüsselregel: einer der Schließer bekommt sofort die Frühschicht am nächsten Tag
      const nd = days[d];
      if (nd && !nd.closed) {
        const cl = emps.filter(e => real(at(e.id, d)) && at(e.id, d).e >= C);
        if (cl.length && !cl.some(e => real(at(e.id, d + 1)) && at(e.id, d + 1).s <= O)) {
          const early = tpls.filter(p => p.s <= O).concat([{ s: O, e: Math.min(C, O + Math.max(set.minShift * 60, (tpls[0].e - tpls[0].s))) }]);
          let best = null;
          for (const e of cl) for (const o of early) {
            if (!ok(e, d + 1, o.s, o.e)) continue;
            const sc = score(e, nd, o.s, o.e);
            if (!best || sc < best.sc) best = { e, o, sc };
          }
          if (best) put(best.e, nd, best.o.s, best.o.e);
        }
      }
    }

    // 5. Weitere Schichten: erst Mindeststunden, dann gleichmäßig bis Max/Obergrenze
    const fits = phase => (e, day, w) => {
      const x = st[e.id], T = tgt[e.id][day.wk], h = x.wk[day.wk] / 60, cap = c.capH(day.wk);
      if (phase === 1 && h >= T.min - 1e-6) return false;
      if (phase === 2 && cap == null) return false; // ohne Obergrenze nur bis Mindeststunden
      if (h + w > T.max + 1e-6 || x.mo / 60 + w > c.gfbH(e)) return false;
      return cap == null || wkTot[day.wk] / 60 + w <= cap + 1e-6;
    };
    const staffed = d => emps.filter(e => real(at(e.id, d))).length;
    const tryAdd = (e, fit) => {
      let best = null;
      for (const day of days) {
        if (day.closed) continue;
        for (const o of tpls) {
          if (!ok(e, day.d, o.s, o.e) || !fit(e, day, workMin(o, set) / 60)) continue;
          const sc = score(e, day, o.s, o.e) + staffed(day.d) * 5;
          if (!best || sc < best.sc) best = { day, o, sc };
        }
      }
      if (best) put(e, best.day, best.o.s, best.o.e);
      return !!best;
    };
    for (const phase of [1, 2]) {
      const fit = fits(phase);
      for (let guard = 0; guard < 500; guard++) {
        const order = emps.map(e => {
          const tot = tgt[e.id].reduce((a, T) => a + (phase === 1 ? T.min : T.max), 0) || 1;
          return { e, r: st[e.id].mo / 60 / tot + rnd() * 0.01 };
        }).sort((a, b) => a.r - b.r);
        if (!order.some(({ e }) => tryAdd(e, fit))) break;
      }
    }
    return sh;
  }

  // Prüft einen Plan: Lücken, Regeln, Stunden. Liefert Warnungen mit Grund + Bewertung.
  function evaluate(state, ym, shifts) {
    const c = ctx(state, ym), { set, md, days, O, C, emps, tgt } = c;
    const st = newStats(c), wkTot = Array(c.weeks).fill(0), warn = [], gaps = {}, bad = {};
    let gapMin = 0, keyFails = 0, other = 0;
    const at = (id, d) => (shifts || {})[K(id, d)];
    const lbl = day => `${DOW[day.dow]} ${day.d}.${c.m}.`;
    const W = (type, text, day, e) => { warn.push({ type, text, d: day && day.d, e: e && e.id }); if (day && e) bad[K(e.id, day.d)] = 1; };
    for (const day of days) {
      const list = emps.filter(e => real(at(e.id, day.d)));
      if (day.closed) { list.forEach(e => { W('regel', `${lbl(day)}: ${e.name} hat Schicht, obwohl der Tag gesperrt ist`, day, e); other++; }); continue; }
      const slots = Math.ceil((C - O) / SLOT), cov = Array(slots).fill(0);
      for (const e of list) {
        const v = at(e.id, day.d), len = v.e - v.s;
        for (let i = Math.max(0, Math.floor((v.s - O) / SLOT)); i < Math.min(slots, Math.ceil((v.e - O) / SLOT)); i++) cov[i]++;
        book(c, st, wkTot, e, day, v);
        if (len < set.minShift * 60 - 1 || len > set.maxShift * 60 + 1) { W('regel', `${lbl(day)}: Schicht von ${e.name} ist ${(len / 60).toFixed(1)} Std (erlaubt ${set.minShift}–${set.maxShift})`, day, e); other++; }
        const p = at(e.id, day.d - 1);
        if (set.restCheck && real(p) && 1440 - p.e + v.s < set.restHours * 60) { W('regel', `${lbl(day)}: Ruhezeit von ${e.name} nur ${((1440 - p.e + v.s) / 60).toFixed(1)} Std`, day, e); other++; }
        if (md.cannot[K(e.id, day.d)] || md.vacation[K(e.id, day.d)]) { W('regel', `${lbl(day)}: ${e.name} ist eingeteilt, hat aber ${md.vacation[K(e.id, day.d)] ? 'Urlaub' : '„kann nicht“'}`, day, e); other++; }
      }
      const g = [];
      for (let i = 0; i < slots; i++) if (cov[i] < set.minStaff) {
        const last = g[g.length - 1];
        if (last && last.e === O + i * SLOT) { last.e += SLOT; last.n = Math.min(last.n, cov[i]); } else g.push({ s: O + i * SLOT, e: O + (i + 1) * SLOT, n: cov[i] });
      }
      if (g.length) {
        gaps[day.d] = g;
        const av = emps.filter(e => c.avail(e, day)).length;
        const why = av < set.minStaff ? `nur ${av} Mitarbeiter verfügbar (kann nicht / Urlaub / Ruhetag)` : 'Regeln verhindern weitere Schichten (Ruhezeit, max. Arbeitstage, Stundengrenzen, nur morgens/abends)';
        g.forEach(x => { gapMin += (x.e - x.s) * (set.minStaff - x.n); W('luecke', `${lbl(day)} ${fm(x.s)}–${fm(Math.min(x.e, C))}: nur ${x.n} Person(en) im Laden – ${why}`, day); });
      }
      const nd = days[day.d];
      if (nd && !nd.closed) {
        const cl = list.filter(e => at(e.id, day.d).e >= C);
        if (cl.length && !cl.some(e => real(at(e.id, nd.d)) && at(e.id, nd.d).s <= O)) { keyFails++; W('schluessel', `${lbl(nd)}: morgens ist niemand da, der am Vorabend abgeschlossen hat (${cl.map(e => e.name).join(', ')})`, nd); }
      }
    }
    let capOver = 0, minDef = 0, maxOver = 0, gfbOver = 0;
    for (let w = 0; w < c.weeks; w++) {
      const cap = c.capH(w), tot = wkTot[w] / 60;
      if (cap != null && tot > cap + 1e-6) { capOver += tot - cap; W('stunden', `KW ${c.kw[w]}: ${fmtH(tot)} Std geplant, Obergrenze ${fmtH(cap)} Std (Mindestbesetzung hat Vorrang)`); }
    }
    for (const e of emps) {
      const x = st[e.id];
      for (let w = 0; w < c.weeks; w++) {
        const h = x.wk[w] / 60, T = tgt[e.id][w];
        if (h < T.min - 0.01) { minDef += T.min - h; W('stunden', `KW ${c.kw[w]}: ${e.name} hat ${fmtH(h)} von mind. ${fmtH(T.min)} Std`, null, e); }
        if (h > T.max + 0.01) { maxOver += h - T.max; W('stunden', `KW ${c.kw[w]}: ${e.name} hat ${fmtH(h)} Std, max. ${fmtH(T.max)}`, null, e); }
        if (set.maxDaysCheck && x.dw[w] > set.maxDays) { other++; W('regel', `KW ${c.kw[w]}: ${e.name} arbeitet ${x.dw[w]} Tage (max. ${set.maxDays})`, null, e); }
      }
      if (e.gfb && +e.wage > 0 && +e.limit > 0) {
        const pay = x.mo / 60 * e.wage;
        if (pay > +e.limit + 0.005) { gfbOver += pay - e.limit; W('gfb', `${e.name}: Verdienst ${pay.toFixed(2)} € über der Grenze von ${(+e.limit).toFixed(2)} €`, null, e); }
      }
    }
    const avg = k => emps.reduce((a, e) => a + st[e.id][k], 0) / (emps.length || 1);
    const aL = avg('late'), aS = avg('sat');
    const fair = emps.reduce((a, e) => a + (st[e.id].late - aL) ** 2 + (st[e.id].sat - aS) ** 2 + st[e.id].pref * 2, 0);
    const score = gapMin * 1000 + keyFails * 5000 + other * 3000 + capOver * 300 + minDef * 100 + maxOver * 100 + gfbOver * 50 + fair;
    const order = { luecke: 0, schluessel: 1, regel: 2, stunden: 3, gfb: 4 };
    warn.sort((a, b) => order[a.type] - order[b.type]);
    return { warn, gaps, bad, st, wkTot, tgt, score, c };
  }
  const fmtH = h => (Math.round(h * 4) / 4).toLocaleString('de-DE');

  function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

  // Mehrere Versuche, der beste gewinnt ("probiert automatisch eine andere Lösung")
  function plan(state, ym, tries = 40) {
    let best = null;
    for (let i = 0; i < tries; i++) {
      const sh = attempt(state, ym, mulberry(i * 7919 + 17));
      const ev = evaluate(state, ym, sh);
      if (!best || ev.score < best.ev.score) best = { sh, ev, tries: i + 1 };
      if (ev.score < 1 && i >= 4) break;
    }
    return best;
  }

  const api = { plan, evaluate, ctx, tm, fm, fmtH, workMin, pauseMin, real, K, DOW, isoWeek };
  if (typeof module !== 'undefined') module.exports = api; else root.Planner = api;
})(this);
