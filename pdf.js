/* GlucoTracx v2.5 — Pure-JS Offline Tabular & Graphical PDF 1.4 Generator */
window.gtGeneratePDFReport = function(logs, meds, labs, settings, rangeDays) {
  const PAGE_W = 595.28, PAGE_H = 841.89, M = 36;
  const CW = PAGE_W - M * 2;
  const lowT = Number(settings.low || 70);
  const highT = Number(settings.high || 180);

  // Filter logs by rangeDays
  const now = Date.now();
  const cutoff = rangeDays === 'all' ? 0 : now - (Number(rangeDays) * 86400000);
  const filtered = logs
    .filter(l => new Date(l.ts || l.date || now).getTime() >= cutoff)
    .sort((a, b) => new Date(a.ts || a.date).getTime() - new Date(b.ts || b.date).getTime());

  const gLogs = filtered.filter(l => l.type === 'glucose' && Number(l.val) > 0);

  // Helpers
  const esc = s => String(s || '')
    .replace(/[^\x20-\x7E]/g, ch => {
      if (ch === '•' || ch === '·') return '-';
      if (ch === '→') return '->';
      if (ch === '—' || ch === '–') return '-';
      return ' ';
    })
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');

  const fmtColor = hex => {
    const r = parseInt(hex.slice(1, 3), 16) / 255;
    const g = parseInt(hex.slice(3, 5), 16) / 255;
    const b = parseInt(hex.slice(5, 7), 16) / 255;
    return `${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)}`;
  };

  const wrapLines = (text, maxChars) => {
    const rawLines = String(text || '').split('\n');
    const out = [];
    rawLines.forEach(raw => {
      const words = raw.split(/\s+/).filter(Boolean);
      if (!words.length) return;
      let cur = '';
      words.forEach(w => {
        if ((cur + ' ' + w).trim().length <= maxChars) {
          cur = (cur + ' ' + w).trim();
        } else {
          if (cur) out.push(cur);
          cur = w.length > maxChars ? w.slice(0, maxChars - 1) + '-' : w;
        }
      });
      if (cur) out.push(cur);
    });
    return out.length ? out : ['-'];
  };

  const mealToLines = (log) => {
    let items = [];
    if (Array.isArray(log.items) && log.items.length) {
      items = log.items.map(it => `- ${it.name}${it.qty && it.qty !== 1 ? ` (${it.qty}x)` : ''}`);
    } else if (log.mealName || log.desc || log.title) {
      const raw = String(log.mealName || log.desc || log.title);
      const parts = raw.split(/\s*\+\s*|\n/).map(s => s.trim()).filter(Boolean);
      items = parts.map(p => `- ${p}`);
    }
    if (log.carbs != null && log.carbs !== '') {
      items.push(`Total: ${Math.round(Number(log.carbs))}g carbs` + (log.cal ? `, ${Math.round(Number(log.cal))} kcal` : ''));
    }
    return items.length ? items.join('\n') : '-';
  };

  // Pages stream builder
  const pages = [];
  let cmds = [];
  let y = PAGE_H - M;

  const newPage = () => {
    if (cmds.length) pages.push(cmds.join('\n'));
    cmds = [];
    // Soft oat background tint at very top strip
    y = PAGE_H - M;
  };

  const rect = (x, yBottom, w, h, fillHex, strokeHex) => {
    let c = 'q ';
    if (fillHex) c += `${fmtColor(fillHex)} rg `;
    if (strokeHex) c += `${fmtColor(strokeHex)} RG 0.6 w `;
    c += `${x.toFixed(2)} ${yBottom.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re `;
    c += (fillHex && strokeHex) ? 'B ' : (fillHex ? 'f ' : 'S ');
    c += 'Q';
    cmds.push(c);
  };

  const text = (str, x, yPos, size, font, colorHex) => {
    cmds.push(`BT /${font || 'F1'} ${size || 9} Tf ${fmtColor(colorHex || '#362218')} rg 1 0 0 1 ${x.toFixed(2)} ${yPos.toFixed(2)} Tm (${esc(str)}) Tj ET`);
  };

  const line = (x1, y1, x2, y2, colorHex, width) => {
    cmds.push(`q ${fmtColor(colorHex || '#E6DEC9')} RG ${(width || 0.7).toFixed(2)} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S Q`);
  };

  const ensureSpace = (needed) => {
    if (y - needed < M + 22) {
      newPage();
      return true;
    }
    return false;
  };

  // ==================== PAGE 1: SUMMARY & CHARTS ====================
  // Espresso Header Bar
  rect(M, y - 52, CW, 52, '#362218', null);
  text('GlucoTracx Clinical Report', M + 14, y - 24, 18, 'F2', '#FFFDF9');
  const rangeLabel = rangeDays === 'all' ? 'All-Time History' : `Last ${rangeDays} Days`;
  const genDate = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  text(`${rangeLabel}  |  Generated: ${genDate}  |  Target: ${lowT}-${highT} mg/dL`, M + 14, y - 41, 9, 'F1', '#EFE5D6');
  y -= 66;

  // Compute KPIs
  const avgG = gLogs.length ? (gLogs.reduce((s, l) => s + Number(l.val), 0) / gLogs.length) : 0;
  const estA1c = avgG ? ((avgG + 46.7) / 28.7) : 0;
  const inRange = gLogs.filter(l => Number(l.val) >= lowT && Number(l.val) <= highT).length;
  const belowCount = gLogs.filter(l => Number(l.val) < lowT).length;
  const aboveCount = gLogs.filter(l => Number(l.val) > highT).length;
  const tirPct = gLogs.length ? Math.round((inRange / gLogs.length) * 100) : 0;
  const lowPct = gLogs.length ? Math.round((belowCount / gLogs.length) * 100) : 0;
  const highPct = gLogs.length ? Math.max(0, 100 - tirPct - lowPct) : 0;

  // 4-Column KPI Summary Table
  const kpis = [
    { lbl: 'AVG GLUCOSE', val: avgG ? `${Math.round(avgG)} mg/dL` : '--', sub: `${gLogs.length} readings` },
    { lbl: 'EST. HbA1c (eAG)', val: estA1c ? `${estA1c.toFixed(1)}%` : '--', sub: 'ADAG formula' },
    { lbl: 'TIME IN RANGE', val: gLogs.length ? `${tirPct}%` : '--', sub: `${lowT}-${highT} mg/dL` },
    { lbl: 'TOTAL LOGS', val: `${filtered.length}`, sub: `${belowCount} low / ${aboveCount} high` }
  ];
  const kw = (CW - 18) / 4;
  kpis.forEach((k, i) => {
    const kx = M + i * (kw + 6);
    rect(kx, y - 54, kw, 54, '#FFFDF9', '#E6DEC9');
    text(k.lbl, kx + 8, y - 15, 7.5, 'F2', '#7A6355');
    text(k.val, kx + 8, y - 34, 14, 'F2', '#362218');
    text(k.sub, kx + 8, y - 47, 7.5, 'F1', '#7A6355');
  });
  y -= 70;

  // Vector Chart 1: Glucose Trend Line Chart
  text('Glucose Trend Chart', M, y, 11, 'F2', '#362218');
  y -= 8;
  const chH = 148;
  const chY = y - chH;
  rect(M, chY, CW, chH, '#FAF7F2', '#E6DEC9');

  const padL = 34, padR = 12, padT = 12, padB = 22;
  const plotX = M + padL, plotY = chY + padB, plotW = CW - padL - padR, plotH = chH - padT - padB;
  const maxVal = Math.max(240, ...gLogs.map(l => Number(l.val) + 20));
  const minVal = 40;
  const mapY = v => plotY + ((Math.min(maxVal, Math.max(minVal, v)) - minVal) / (maxVal - minVal)) * plotH;

  // Shaded green target band
  const bandBot = mapY(lowT);
  const bandTop = mapY(highT);
  rect(plotX, bandBot, plotW, Math.max(2, bandTop - bandBot), '#E7F3EC', null);

  // Horizontal grid lines
  [50, 70, 140, 180, 240].filter(v => v <= maxVal).forEach(v => {
    const gy = mapY(v);
    line(plotX, gy, plotX + plotW, gy, '#E0D7C5', 0.4);
    text(String(v), M + 6, gy - 3, 7, 'F1', '#7A6355');
  });

  if (gLogs.length >= 1) {
    const pts = gLogs.map((l, idx) => {
      const px = gLogs.length === 1 ? plotX + plotW / 2 : plotX + (idx / (gLogs.length - 1)) * plotW;
      const py = mapY(Number(l.val));
      return { x: px, y: py, v: Number(l.val), d: (l.ts || l.date || '').slice(5, 10) };
    });
    // Connect line
    if (pts.length > 1) {
      let path = `q ${fmtColor('#6B4226')} RG 1.3 w ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)} m `;
      for (let i = 1; i < pts.length; i++) path += `${pts[i].x.toFixed(2)} ${pts[i].y.toFixed(2)} l `;
      path += 'S Q';
      cmds.push(path);
    }
    // Dots
    pts.forEach(p => {
      const col = p.v < lowT ? '#B4232C' : (p.v > highT ? '#B26A1E' : '#2E6F4E');
      rect(p.x - 2.2, p.y - 2.2, 4.4, 4.4, col, null);
    });
    // X-axis first/mid/last dates
    text(pts[0].d, plotX, chY + 7, 7, 'F1', '#7A6355');
    if (pts.length > 2) text(pts[Math.floor(pts.length / 2)].d, plotX + plotW / 2 - 12, chY + 7, 7, 'F1', '#7A6355');
    if (pts.length > 1) text(pts[pts.length - 1].d, plotX + plotW - 24, chY + 7, 7, 'F1', '#7A6355');
  } else {
    text('No glucose readings logged in selected range.', plotX + 40, plotY + plotH / 2, 9, 'F1', '#7A6355');
  }
  y = chY - 18;

  // Vector Chart 2: Time-in-Range Horizontal Stacked Bar
  text('Time-in-Range Distribution', M, y, 11, 'F2', '#362218');
  y -= 10;
  const barH = 22;
  const barY = y - barH;
  if (gLogs.length) {
    const wLow = (lowPct / 100) * CW;
    const wIn = (tirPct / 100) * CW;
    const wHigh = Math.max(0, CW - wLow - wIn);
    if (wLow > 0) rect(M, barY, wLow, barH, '#B4232C', null);
    if (wIn > 0) rect(M + wLow, barY, wIn, barH, '#2E6F4E', null);
    if (wHigh > 0) rect(M + wLow + wIn, barY, wHigh, barH, '#B26A1E', null);
    text(`Low (<${lowT}): ${lowPct}%   |   In Range (${lowT}-${highT}): ${tirPct}%   |   High (>${highT}): ${highPct}%`, M, barY - 12, 8, 'F1', '#362218');
  } else {
    rect(M, barY, CW, barH, '#EFE5D6', '#E6DEC9');
    text('No readings available for TIR bar.', M + 10, barY + 7, 8, 'F1', '#7A6355');
  }
  y = barY - 28;

  // Vector Chart 3: Daily Average Bar Chart (up to last 10 days with readings)
  text('Daily Average Glucose (mg/dL)', M, y, 11, 'F2', '#362218');
  y -= 8;
  const dMap = {};
  gLogs.forEach(l => {
    const dk = (l.ts || l.date || '').slice(0, 10);
    if (!dk) return;
    if (!dMap[dk]) dMap[dk] = [];
    dMap[dk].push(Number(l.val));
  });
  const dKeys = Object.keys(dMap).sort().slice(-10);
  const bChH = 115;
  const bChY = y - bChH;
  rect(M, bChY, CW, bChH, '#FAF7F2', '#E6DEC9');
  if (dKeys.length) {
    const avgs = dKeys.map(k => ({ k: k.slice(5), avg: dMap[k].reduce((a, b) => a + b, 0) / dMap[k].length }));
    const maxAvg = Math.max(220, ...avgs.map(a => a.avg + 20));
    const slotW = (CW - 32) / avgs.length;
    const bw = Math.min(28, slotW * 0.62);
    avgs.forEach((item, i) => {
      const bx = M + 16 + i * slotW + (slotW - bw) / 2;
      const bh = (item.avg / maxAvg) * (bChH - 34);
      const col = item.avg < lowT ? '#B4232C' : (item.avg > highT ? '#B26A1E' : '#2E6F4E');
      rect(bx, bChY + 18, bw, bh, col, null);
      text(String(Math.round(item.avg)), bx + 2, bChY + 21 + bh, 7, 'F2', '#362218');
      text(item.k, bx, bChY + 6, 6.8, 'F1', '#7A6355');
    });
  } else {
    text('No daily averages to display.', M + 20, bChY + bChH / 2, 9, 'F1', '#7A6355');
  }

  // ==================== SUBSEQUENT PAGES: DATE-WISE LOG TABLES ====================
  newPage();
  text('Date-Wise Detailed Log History (Meals Listed Vertically)', M, y - 10, 13, 'F2', '#362218');
  y -= 26;

  // Group all filtered logs by YYYY-MM-DD (newest first)
  const grouped = {};
  filtered.slice().reverse().forEach(l => {
    const dk = (l.ts || l.date || new Date().toISOString()).slice(0, 10);
    if (!grouped[dk]) grouped[dk] = [];
    grouped[dk].push(l);
  });
  const dateKeys = Object.keys(grouped).sort().reverse();

  // 6-Column Layout: Time | Type | Reading | Meal & Carbs | Meds/Insulin | Notes
  const cols = [
    { name: 'Time', w: 46, chars: 8 },
    { name: 'Type', w: 54, chars: 10 },
    { name: 'Reading', w: 68, chars: 12 },
    { name: 'Meal & Carbs (Bulleted)', w: 165, chars: 31 },
    { name: 'Meds / Insulin', w: 105, chars: 20 },
    { name: 'Notes / Tags', w: CW - (46 + 54 + 68 + 165 + 105), chars: 16 }
  ];

  const drawTableHeader = () => {
    rect(M, y - 18, CW, 18, '#362218', null);
    let cx = M;
    cols.forEach(c => {
      text(c.name, cx + 4, y - 12, 7.5, 'F2', '#FFFDF9');
      cx += c.w;
    });
    y -= 18;
  };

  if (!dateKeys.length) {
    text('No logs recorded in this date range.', M, y - 14, 10, 'F1', '#7A6355');
    y -= 24;
  }

  dateKeys.forEach(dk => {
    const dayLogs = grouped[dk];
    ensureSpace(58);
    // Warm-tinted Date Header bar
    rect(M, y - 20, CW, 20, '#EFE5D6', '#D6AE84');
    const dayG = dayLogs.filter(l => l.type === 'glucose' && Number(l.val) > 0);
    const dayAvgStr = dayG.length ? ` | Avg Glucose: ${Math.round(dayG.reduce((s, x) => s + Number(x.val), 0) / dayG.length)} mg/dL` : '';
    text(`${dk}  (${dayLogs.length} entries${dayAvgStr})`, M + 8, y - 13, 9, 'F2', '#362218');
    y -= 22;
    drawTableHeader();

    dayLogs.forEach((l, idx) => {
      const dt = new Date(l.ts || l.date || Date.now());
      const timeStr = isNaN(dt) ? '--' : dt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
      const typeStr = (l.type || 'log').toUpperCase();
      let readingStr = '-';
      if (l.type === 'glucose') readingStr = `${l.val} mg/dL` + (l.context ? `\n(${l.context})` : '');
      else if (l.type === 'vitals') readingStr = [l.bp ? `BP ${l.bp}` : '', l.weight ? `${l.weight} kg` : '', l.pulse ? `HR ${l.pulse}` : ''].filter(Boolean).join('\n') || '-';

      const mealStr = l.type === 'meal' ? mealToLines(l) : '-';
      const medStr = l.type === 'med' ? `${l.medName || l.name || 'Med'}\n${l.dose || ''}${l.site ? `\nSite: ${l.site}` : ''}` : '-';
      const noteStr = [
        Array.isArray(l.tags) && l.tags.length ? l.tags.join(', ') : '',
        l.notes || ''
      ].filter(Boolean).join('\n') || '-';

      const cellLines = [
        wrapLines(timeStr, cols[0].chars),
        wrapLines(typeStr, cols[1].chars),
        wrapLines(readingStr, cols[2].chars),
        wrapLines(mealStr, cols[3].chars),
        wrapLines(medStr, cols[4].chars),
        wrapLines(noteStr, cols[5].chars)
      ];
      const maxL = Math.max(...cellLines.map(a => a.length));
      const rowH = Math.max(18, maxL * 10 + 8);

      if (ensureSpace(rowH + 6)) {
        drawTableHeader();
      }
      rect(M, y - rowH, CW, rowH, idx % 2 === 0 ? '#FFFDF9' : '#FAF7F2', '#E6DEC9');
      let cx = M;
      cellLines.forEach((linesArr, ci) => {
        linesArr.forEach((ln, li) => {
          text(ln, cx + 4, y - 11 - li * 10, 7.6, ci === 2 && l.type === 'glucose' ? 'F2' : 'F1', '#362218');
        });
        cx += cols[ci].w;
      });
      y -= rowH;
    });
    y -= 10;
  });

  // ==================== ACTIVE MEDICATIONS & LATEST LABS ====================
  if (meds && meds.length) {
    ensureSpace(65);
    text('Active Medications & Regimen', M, y - 10, 12, 'F2', '#362218');
    y -= 20;
    rect(M, y - 18, CW, 18, '#362218', null);
    text('Medication', M + 6, y - 12, 8, 'F2', '#FFFDF9');
    text('Dose & Schedule', M + 180, y - 12, 8, 'F2', '#FFFDF9');
    text('Stock Remaining', M + 410, y - 12, 8, 'F2', '#FFFDF9');
    y -= 18;
    meds.forEach((m, i) => {
      ensureSpace(22);
      rect(M, y - 20, CW, 20, i % 2 === 0 ? '#FFFDF9' : '#FAF7F2', '#E6DEC9');
      text(m.name || 'Medication', M + 6, y - 13, 8.2, 'F2', '#362218');
      text(`${m.dose || '-'}  |  ${m.times || m.schedule || 'Daily'}`, M + 180, y - 13, 8, 'F1', '#362218');
      text(m.stock != null ? `${m.stock} ${m.stockUnit || 'units'}` : '-', M + 410, y - 13, 8, 'F1', '#362218');
      y -= 20;
    });
    y -= 14;
  }

  if (labs && labs.length) {
    ensureSpace(65);
    text('Latest Lab Reports & Biomarkers', M, y - 10, 12, 'F2', '#362218');
    y -= 20;
    rect(M, y - 18, CW, 18, '#362218', null);
    text('Date', M + 6, y - 12, 8, 'F2', '#FFFDF9');
    text('Test / Biomarker', M + 84, y - 12, 8, 'F2', '#FFFDF9');
    text('Result', M + 270, y - 12, 8, 'F2', '#FFFDF9');
    text('Reference / Status', M + 370, y - 12, 8, 'F2', '#FFFDF9');
    y -= 18;
    labs.slice(0, 20).forEach((lb, i) => {
      ensureSpace(22);
      rect(M, y - 20, CW, 20, i % 2 === 0 ? '#FFFDF9' : '#FAF7F2', '#E6DEC9');
      text((lb.date || '').slice(0, 10), M + 6, y - 13, 8, 'F1', '#362218');
      text(lb.name || lb.test || 'Lab', M + 84, y - 13, 8.2, 'F2', '#362218');
      text(`${lb.val || '-'} ${lb.unit || ''}`, M + 270, y - 13, 8, 'F1', '#362218');
      text(lb.status || lb.ref || '-', M + 370, y - 13, 8, 'F1', '#362218');
      y -= 20;
    });
  }

  if (cmds.length) pages.push(cmds.join('\n'));

  // Add page numbers to every page
  const totalPages = pages.length;
  const finalPages = pages.map((stream, i) => {
    const footer = `\nBT /F1 8 Tf ${fmtColor('#7A6355')} rg 1 0 0 1 ${M} 16 Tm (GlucoTracx v2.5  |  Offline Clinical Export) Tj ET` +
                   `\nBT /F1 8 Tf ${fmtColor('#7A6355')} rg 1 0 0 1 ${(PAGE_W - M - 58).toFixed(2)} 16 Tm (Page ${i + 1} of ${totalPages}) Tj ET`;
    return stream + footer;
  });

  // Assemble PDF 1.4 binary
  const objs = [];
  const addObj = body => { objs.push(body); return objs.length; };

  const fontF1 = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const fontF2 = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  const pageIds = [];
  const pagesObjIdPlaceholder = addObj(''); // filled below

  finalPages.forEach(stream => {
    const contentId = addObj(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesObjIdPlaceholder} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] ` +
      `/Resources << /Font << /F1 ${fontF1} 0 R /F2 ${fontF2} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  });

  objs[pagesObjIdPlaceholder - 1] = `<< /Type /Pages /Kids [${pageIds.map(id => id + ' 0 R').join(' ')}] /Count ${pageIds.length} >>`;
  const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesObjIdPlaceholder} 0 R >>`);

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objs.forEach((body, idx) => {
    offsets.push(pdf.length);
    pdf += `${idx + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  }
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;

  const blob = new Blob([pdf], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `GlucoTracx_Report_${new Date().toISOString().slice(0, 10)}.pdf`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
};
