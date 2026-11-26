/* Export: Monatsplan als PDF und Excel (.xlsx) – ohne fremde Bibliotheken, dann über das Handy teilen. */
(function (root) {
  const P = root.Planner;

  // Tabelle aus Plan bauen: Zeilen = Tage, Spalten = Mitarbeiter
  function grid(S, ym, ev) {
    const c = ev.c, md = S.months[ym], emps = S.emps;
    const title = `Dienstplan ${new Date(c.y, c.m - 1, 1).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' })}`;
    const head = ['Tag', ...emps.map(e => e.name)];
    const rows = c.days.map(day => {
      const lab = `${P.DOW[day.dow]} ${day.d}.${c.m}.` + (day.holiday ? ' Feiertag' : '');
      return { kind: day.closed ? 'closed' : ev.gaps[day.d] ? 'gap' : '', cells: [lab, ...emps.map(e => {
        const k = P.K(e.id, day.d), v = md.shifts[k];
        if (md.vacation[k]) return { t: 'Urlaub', k: 'u' };
        if (P.real(v)) return { t: `${P.fm(v.s)}–${P.fm(v.e)}`, k: '' };
        return { t: day.closed ? '' : md.cannot[k] ? 'kann nicht' : '', k: '' };
      })] };
    });
    rows.push({ kind: 'sum', cells: ['Stunden', ...emps.map(e => ({ t: P.fmtH(ev.st[e.id].mo / 60) }))] });
    rows.push({ kind: 'sum', cells: ['Min–Max', ...emps.map(e => { const t = ev.tgt[e.id]; return { t: `${P.fmtH(t.reduce((a, x) => a + x.min, 0))}–${P.fmtH(t.reduce((a, x) => a + x.max, 0))}` }; })] });
    return { title, head, rows };
  }

  /* ---------- Excel ---------- */
  const esc = s => String(s).replace(/[<>&"]/g, ch => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[ch]);
  const col = i => (i >= 26 ? String.fromCharCode(64 + Math.floor(i / 26)) : '') + String.fromCharCode(65 + i % 26);
  function xlsx(g) {
    const all = [[g.title], [], g.head, ...g.rows.map(r => r.cells.map(x => typeof x === 'string' ? x : x.t))];
    const rows = all.map((r, ri) => `<row r="${ri + 1}">` + r.map((v, ci) => `<c r="${col(ci)}${ri + 1}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`).join('') + '</row>').join('');
    const NS = 'http://schemas.openxmlformats.org';
    return zip([
      ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`],
      ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${NS}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
      ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${NS}/officeDocument/2006/relationships"><sheets><sheet name="Dienstplan" sheetId="1" r:id="rId1"/></sheets></workbook>`],
      ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${NS}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`],
      ['xl/worksheets/sheet1.xml', `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="${NS}/spreadsheetml/2006/main"><cols><col min="1" max="1" width="16" customWidth="1"/><col min="2" max="${g.head.length}" width="13" customWidth="1"/></cols><sheetData>${rows}</sheetData></worksheet>`],
    ], 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  }
  const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc32 = b => { let c = ~0; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
  // ZIP ohne Kompression (reicht für .xlsx)
  function zip(files, type) {
    const enc = new TextEncoder(), parts = [], cd = [], now = new Date();
    const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    let off = 0;
    for (const [n, s] of files) {
      const name = enc.encode(n), data = enc.encode(s), crc = crc32(data);
      const h = new DataView(new ArrayBuffer(30));
      [[0, 0x04034b50, 4], [4, 20], [6, 0x0800], [8, 0], [10, 0], [12, date], [14, crc, 4], [18, data.length, 4], [22, data.length, 4], [26, name.length], [28, 0]]
        .forEach(([o, v, l]) => l === 4 ? h.setUint32(o, v, true) : h.setUint16(o, v, true));
      const c = new DataView(new ArrayBuffer(46));
      [[0, 0x02014b50, 4], [4, 20], [6, 20], [8, 0x0800], [10, 0], [12, 0], [14, date], [16, crc, 4], [20, data.length, 4], [24, data.length, 4], [28, name.length], [30, 0], [32, 0], [34, 0], [36, 0], [38, 0, 4], [42, off, 4]]
        .forEach(([o, v, l]) => l === 4 ? c.setUint32(o, v, true) : c.setUint16(o, v, true));
      parts.push(new Uint8Array(h.buffer), name, data); cd.push(new Uint8Array(c.buffer), name);
      off += 30 + name.length + data.length;
    }
    const size = cd.reduce((a, b) => a + b.length, 0), e = new DataView(new ArrayBuffer(22));
    [[0, 0x06054b50, 4], [8, files.length], [10, files.length], [12, size, 4], [16, off, 4]].forEach(([o, v, l]) => l === 4 ? e.setUint32(o, v, true) : e.setUint16(o, v, true));
    return new Blob([...parts, ...cd, new Uint8Array(e.buffer)], { type });
  }

  /* ---------- PDF (A4 quer, eine Seite) ---------- */
  const WIN = { '–': 0x96, '€': 0x80, '„': 0x84, '“': 0x93, '✕': 0x78 };
  const pstr = s => '(' + [...s].map(ch => {
    let c = WIN[ch] || ch.charCodeAt(0); if (c > 255) c = 63;
    if (c === 40 || c === 41 || c === 92) return '\\' + ch;
    return c < 32 || c > 126 ? '\\' + c.toString(8).padStart(3, '0') : String.fromCharCode(c);
  }).join('') + ')';
  function pdf(g) {
    const W = 842, H = 595, M = 28, rows = [{ kind: 'head', cells: g.head }, ...g.rows];
    const top = H - 56, rh = Math.min(16, (top - M) / rows.length), c0 = 88, cw = (W - 2 * M - c0) / (g.head.length - 1);
    const fs = Math.max(4.5, Math.min(8, rh * 0.62, (cw - 4) / (11 * 0.52)));
    const fit = (t, w) => { const max = Math.floor((w - 4) / (fs * 0.52)); return t.length > max ? t.slice(0, Math.max(1, max - 1)) + '.' : t; };
    const fill = { closed: '0.88 0.88 0.88', gap: '1 0.85 0.85', head: '0.85 0.88 0.95', sum: '0.94 0.94 0.94', u: '0.78 0.87 1' };
    let s = `BT /F2 14 Tf ${M} ${H - 38} Td ${pstr(g.title)} Tj ET\n0.5 w 0.6 G\n`;
    rows.forEach((r, ri) => {
      const y = top - (ri + 1) * rh;
      r.cells.forEach((cell, ci) => {
        const x = ci ? M + c0 + (ci - 1) * cw : M, w = ci ? cw : c0, t = typeof cell === 'string' ? cell : cell.t, k = (cell && cell.k) || (ci === 0 || r.kind !== 'gap' ? r.kind : '');
        if (fill[k]) s += `${fill[k]} rg ${x} ${y} ${w} ${rh} re f\n`;
        s += `${x} ${y} ${w} ${rh} re S\n`;
        if (t) s += `0 g BT /F${r.kind === 'head' || ci === 0 ? 2 : 1} ${fs.toFixed(1)} Tf ${(x + 2).toFixed(1)} ${(y + rh * 0.3).toFixed(1)} Td ${pstr(fit(t, w))} Tj ET\n`;
      });
    });
    const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>`,
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
      `<< /Length ${s.length} >>\nstream\n${s}\nendstream`];
    let out = '%PDF-1.4\n'; const offs = [];
    objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const x = out.length;
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
    return new Blob([out], { type: 'application/pdf' });
  }

  // Teilen (Handy) – sonst herunterladen
  async function share(blob, name) {
    const f = new File([blob], name, { type: blob.type });
    if (navigator.canShare && navigator.canShare({ files: [f] })) {
      try { await navigator.share({ files: [f], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  root.Export = { grid, xlsx, pdf, share };
})(this);
