/* GlucoTracx v2.5 — Modular Application Logic (Zero-Data-Loss Migration) */
(function() {
  'use strict';

  // ==================== STATE & SAFE MIGRATION ====================
  const DEFAULT_SETTINGS = { low: 70, high: 180, unit: 'mg/dL', apiKey: '', dayMode: '', medReminders: true, theme: 'light' };

  const DEFAULT_MEDS = [
    {
      id: 'rm_lantus',
      name: 'Injection Lantus',
      dose: '16 U',
      type: 'insulin',
      times: '10:00 PM (Target: Night 80-120, Fasting 100-120; if night low, decrease by 1 U)',
      reminderTimes: ['22:00'],
      intervalDays: 1,
      stock: null,
      stockUnit: 'cartridges'
    },
    {
      id: 'rm_humalog',
      name: 'Injection Humalog',
      dose: '20 U / 20 U / 19 U',
      type: 'insulin',
      times: 'Breakfast 20 U, Lunch 20 U, Dinner 19 U (Increase by 2 U if glucose > 201 mg/dL)',
      reminderTimes: ['08:30', '13:30', '20:30'],
      intervalDays: 1,
      stock: null,
      stockUnit: 'cartridges'
    },
    {
      id: 'rm_calgrow',
      name: 'Cap Calgrow XT',
      dose: '1 Cap',
      type: 'oral',
      times: 'After Lunch (Alternate Days)',
      reminderTimes: ['14:00'],
      intervalDays: 2,
      stock: null,
      stockUnit: 'days'
    },
    {
      id: 'rm_drise',
      name: 'Cap D-Rise 60000 IU',
      dose: '60000 Units',
      type: 'oral',
      times: '1 Capsule every 15 Days',
      reminderTimes: ['10:00'],
      intervalDays: 15,
      stock: null,
      stockUnit: 'capsules'
    }
  ];

  const DEFAULT_RX = [
    {
      id: 'rx_fortis_20261221',
      doctor: 'Dr. Abhay Inderjit Ahluwalia (Fortis Memorial, Gurugram)',
      notes: 'Follow-up: 21 May 2027 • Tests: HbA1c, Glucose F & PP, KFT, Lipid Profile',
      date: '2026-12-21'
    }
  ];

  function safeParse(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (raw == null || raw === '') return fallback;
      const parsed = JSON.parse(raw);
      return parsed == null ? fallback : parsed;
    } catch (e) {
      return fallback;
    }
  }

  // Non-destructive read with legacy key fallback
  function loadWithFallback(primaryKey, altKeys, fallback) {
    const primary = safeParse(primaryKey, null);
    if (primary !== null) return primary;
    for (const k of altKeys) {
      const alt = safeParse(k, null);
      if (alt !== null) {
        try { localStorage.setItem(primaryKey, JSON.stringify(alt)); } catch (_) {}
        return alt;
      }
    }
    return fallback;
  }

  function normalizeLog(l) {
    if (!l || typeof l !== 'object') return null;
    const copy = Object.assign({}, l);
    if (!copy.id) copy.id = 'log_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
    if (!copy.ts) {
      copy.ts = copy.timestamp || copy.datetime || copy.date || new Date().toISOString();
    }
    if (copy.type === 'glucose' && copy.val == null) {
      copy.val = copy.value != null ? copy.value : copy.reading;
    }
    if (copy.type === 'meal') {
      const extracted = typeof window.gtExtractMealItems === 'function' ? window.gtExtractMealItems(copy) : [];
      if ((!Array.isArray(copy.items) || !copy.items.length) && extracted.length) {
        copy.items = extracted;
      }
      if (!copy.mealName && extracted.length) {
        copy.mealName = extracted.map(it => it.qty && Number(it.qty) !== 1 ? `${it.name} (${it.qty}x)` : it.name).join(' + ');
      }
      if (copy.carbs == null && copy.totalCarbs != null) copy.carbs = copy.totalCarbs;
      if (copy.cal == null && (copy.kcal != null || copy.calories != null || copy.totalCal != null)) {
        copy.cal = copy.kcal ?? copy.calories ?? copy.totalCal;
      }
    }
    return copy;
  }

  function normalizeMed(m, idx) {
    if (!m || typeof m !== 'object') return null;
    const name = String(m.name || m.medName || m.title || m.drug || m.label || '').trim();
    if (!name) return null;
    const rawType = String(m.type || m.category || '').toLowerCase();
    const isInsulin = rawType.includes('ins') || /insulin|humalog|lantus|novorapid|tresiba|toujeo|apidra|basaglar|fiasp|ryzodeg|mixtard|actrapid/i.test(name);
    const rawTimes = Array.isArray(m.times) ? m.times.join(', ') : (m.times || m.schedule || m.time || m.freq || m.frequency || 'Daily');
    const rawStock = m.stock ?? m.qty ?? m.remaining ?? m.count ?? null;
    return Object.assign({}, m, {
      id: String(m.id || ('rm_' + Date.now() + '_' + (idx || 0))),
      name,
      dose: String(m.dose || m.dosage || m.units || m.strength || '').trim(),
      type: isInsulin ? 'insulin' : 'oral',
      times: String(rawTimes).trim() || 'Daily',
      stock: (rawStock !== null && rawStock !== '') ? Number(rawStock) : null,
      stockUnit: String(m.stockUnit || m.unit || (isInsulin ? 'cartridges' : 'days')).trim()
    });
  }

  function getDeletedFoodIds() {
    const arr = safeParse('gt_deleted_foods', []);
    return new Set(Array.isArray(arr) ? arr : []);
  }

  function mergeDefaultFoods(savedFoods) {
    const deleted = getDeletedFoodIds();
    const defaults = (window.GT_DEFAULT_FOODS || []).map(x => Object.assign({}, x));
    const normFn = typeof window.gtNormalizeFood === 'function'
      ? window.gtNormalizeFood
      : (x => (x && x.name ? x : null));

    const savedArr = Array.isArray(savedFoods) ? savedFoods.map((f, i) => normFn(f, i)).filter(Boolean) : [];
    const seenIds = new Set();
    const seenNames = new Set();
    const merged = [];

    savedArr.forEach(f => {
      const nKey = f.name.toLowerCase();
      if (!seenIds.has(f.id) && !seenNames.has(nKey)) {
        seenIds.add(f.id);
        seenNames.add(nKey);
        merged.push(f);
      }
    });

    defaults.forEach(f => {
      const nKey = f.name.toLowerCase();
      if (!deleted.has(f.id) && !seenIds.has(f.id) && !seenNames.has(nKey)) {
        seenIds.add(f.id);
        seenNames.add(nKey);
        merged.push(f);
      }
    });

    return merged;
  }

  const state = {
    logs: loadWithFallback('gt_logs', ['glucotrack_logs', 'glucotracx_logs'], []).map(normalizeLog).filter(Boolean),
    meds: loadWithFallback('gt_meds', ['gt_regimen', 'gt_med', 'glucotrack_meds', 'glucotracx_meds', 'glucotrack_regimen', 'meds', 'medications', 'regimen', 'activeMeds'], []).map(normalizeMed).filter(Boolean),
    labs: loadWithFallback('gt_labs', ['glucotrack_labs', 'glucotracx_labs'], []),
    rx: loadWithFallback('gt_rx', ['glucotrack_rx'], []),
    combos: loadWithFallback('gt_combos', ['glucotrack_combos'], []),
    foods: mergeDefaultFoods(loadWithFallback('gt_foods', ['glucotrack_foods', 'gt_custom_foods'], null)),
    settings: Object.assign({}, DEFAULT_SETTINGS, loadWithFallback('gt_set', ['glucotrack_settings', 'gt_settings'], {}))
  };
  const wasReset = localStorage.getItem('gt_was_reset') === '1';
  if (!wasReset && !state.meds.length) {
    state.meds = DEFAULT_MEDS.map(m => Object.assign({}, m));
  }
  if (!wasReset && !state.rx.length) {
    state.rx = DEFAULT_RX.map(r => Object.assign({}, r));
  }
  try {
    localStorage.setItem('gt_foods', JSON.stringify(state.foods));
    if (state.meds.length) localStorage.setItem('gt_meds', JSON.stringify(state.meds));
    if (state.rx.length) localStorage.setItem('gt_rx', JSON.stringify(state.rx));
  } catch (_) {}

  let plate = [];
  let selectedSite = '';
  let currentTab = 'today';
  let activeDrawerView = null;
  let archiveRange = 7;
  let editingLogId = null;
  let mealSlotManuallyChanged = false;
  let pdfExcludedDates = new Set();

  // Rescue Timer State
  let timerSeconds = 1200; // 20:00
  let timerInterval = null;

  function persist(key, data) {
    try { localStorage.setItem(key, JSON.stringify(data)); } catch (e) { showToast('Storage full — export a JSON backup.'); }
  }

  // ==================== DATE & FORMAT HELPERS ====================
  function localDateKey(dt) {
    const d = dt ? new Date(dt) : new Date();
    if (isNaN(d)) return new Date().toISOString().slice(0, 10);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function localTimeInput(dt) {
    const d = dt ? new Date(dt) : new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function fmtTime(ts) {
    const d = new Date(ts);
    if (isNaN(d)) return '--';
    return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
  }

  function fmtDateNice(dk) {
    const parts = dk.split('-');
    if (parts.length !== 3) return dk;
    const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    const today = localDateKey();
    const yest = localDateKey(Date.now() - 86400000);
    const prefix = dk === today ? 'Today • ' : (dk === yest ? 'Yesterday • ' : '');
    return prefix + d.toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
  }

  function fmtGlucose(mgdl) {
    const n = Number(mgdl);
    if (!n) return '--';
    if (state.settings.unit === 'mmol/L') return (n / 18).toFixed(1);
    return String(Math.round(n));
  }

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // Convert ANY meal log (current or legacy schema) into vertical bulleted HTML list
  function renderMealBulletsHtml(log) {
    const extracted = typeof window.gtExtractMealItems === 'function' ? window.gtExtractMealItems(log) : [];
    const items = extracted.map(it => {
      const qtyStr = it.qty && Number(it.qty) !== 1 ? ` <strong>(${it.qty}x)</strong>` : '';
      const carbStr = it.carbs != null ? ` <span style="color:var(--muted);font-size:12px;">• ${Math.round(Number(it.carbs) * (Number(it.qty) || 1))}g C</span>` : '';
      return `${escHtml(it.name)}${qtyStr}${carbStr}`;
    });
    if (!items.length) items.push('Meal logged');
    return `<ul class="meal-bullets">${items.map(li => `<li>${li}</li>`).join('')}</ul>`;
  }

  function showToast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('show'), 2600);
  }

  // ==================== THEME (OAT LATTE / DARK ESPRESSO) ====================
  function applyTheme(themeName, redrawCharts) {
    const isDark = themeName === 'dark';
    document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', isDark ? '#1B130F' : '#F7F3EC');
    const btn = document.getElementById('drawerThemeBtn');
    if (btn) btn.textContent = isDark ? '☀️ Oat Latte' : '🌙 Dark Espresso';
    const sel = document.getElementById('setTheme');
    if (sel) sel.value = isDark ? 'dark' : 'light';
    if (redrawCharts) {
      if (activeDrawerView === 'archive') renderArchive();
      else if (currentTab === 'today') renderToday();
      else if (currentTab === 'insights') renderInsights();
    }
  }

  window.setTheme = function(themeName) {
    state.settings.theme = themeName === 'dark' ? 'dark' : 'light';
    persist('gt_set', state.settings);
    applyTheme(state.settings.theme, true);
  };

  window.toggleTheme = function() {
    const next = state.settings.theme === 'dark' ? 'light' : 'dark';
    window.setTheme(next);
    showToast(next === 'dark' ? '🌙 Dark Espresso theme enabled' : '☀️ Oat Latte theme enabled');
  };


  // ==================== NAVIGATION & SIDEBAR DRAWER ====================
  window.switchTab = function(tab) {
    activeDrawerView = null;
    currentTab = tab;
    document.querySelectorAll('.drawer-view').forEach(v => v.classList.remove('active'));
    document.querySelectorAll('.tab-view').forEach(v => v.classList.remove('active'));
    const target = document.getElementById('tab-' + tab);
    if (target) target.classList.add('active');
    document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));

    if (tab !== 'track' && editingLogId) clearEditState(false);
    if (tab === 'today') renderToday();
    if (tab === 'track') renderTrack();
    if (tab === 'care') renderCare();
    if (tab === 'insights') renderInsights();
    if (tab === 'reports') { renderPdfDateSelector(); renderLogHistory(); }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  window.openDrawer = function() {
    document.getElementById('drawerBackdrop').classList.add('open');
    document.getElementById('sidebarDrawer').classList.add('open');
    updateOnlineBadge();
  };

  window.closeDrawer = function() {
    document.getElementById('drawerBackdrop').classList.remove('open');
    document.getElementById('sidebarDrawer').classList.remove('open');
  };

  window.openDrawerView = function(viewName) {
    closeDrawer();
    activeDrawerView = viewName;
    document.querySelectorAll('.tab-view').forEach(v => v.classList.remove('active'));
    document.querySelectorAll('.drawer-view').forEach(v => v.classList.remove('active'));
    const el = document.getElementById('view-' + viewName);
    if (el) el.classList.add('active');
    document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));

    if (viewName === 'archive') renderArchive();
    if (viewName === 'labs') renderLabs();
    if (viewName === 'foods') renderFoodDatabaseList();
    if (viewName === 'clinic') renderClinicMode();
    if (viewName === 'settings') populateSettingsForm();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  window.closeDrawerView = function() {
    switchTab(currentTab || 'today');
  };

  window.quickTrack = function(seg, presetContext) {
    switchTab('track');
    switchTrackSeg(seg);
    if (seg === 'glucose' && presetContext) {
      const ctxEl = document.getElementById('gContext');
      if (ctxEl) ctxEl.value = presetContext;
    }
  };

  window.switchTrackSeg = function(seg) {
    document.querySelectorAll('.seg-btn').forEach(b => b.classList.toggle('active', b.dataset.seg === seg));
    ['glucose', 'meal', 'med', 'vitals'].forEach(s => {
      const el = document.getElementById('seg-' + s);
      if (el) el.style.display = s === seg ? 'block' : 'none';
    });
    if (seg === 'med') renderMedTrackControls();
    if (seg === 'meal') {
      renderSavedCombosBar();
      if (!editingLogId && !mealSlotManuallyChanged) {
        const mTimeEl = document.getElementById('mTime');
        const tVal = (mTimeEl && mTimeEl.value) ? mTimeEl.value : localTimeInput();
        if (mTimeEl && !mTimeEl.value) mTimeEl.value = tVal;
        const slotEl = document.getElementById('mealSlot');
        if (slotEl) slotEl.value = getDefaultMealSlot(tVal);
      }
    }
  };

  window.toggleChip = function(btn) { btn.classList.toggle('active'); };

  // ==================== CANVAS LINE CHART HELPER ====================
  function drawGlucoseChart(canvasId, readings, emptyText, isSingleDay) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(280, rect.width || 320);
    const h = 210;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);

    const isDark = state.settings.theme === 'dark';

    // Background
    ctx.fillStyle = isDark ? '#201611' : '#F7F3EC';
    ctx.fillRect(0, 0, w, h);

    const lowT = Number(state.settings.low || 70);
    const highT = Number(state.settings.high || 180);
    const padL = 38, padR = 14, padT = 16, padB = 26;
    const pw = w - padL - padR, ph = h - padT - padB;

    if (!readings.length) {
      ctx.fillStyle = isDark ? '#C2AF9D' : '#7A6355';
      ctx.font = 'italic 17px "Instrument Serif", Georgia, serif';
      ctx.textAlign = 'center';
      ctx.fillText(emptyText || 'No glucose readings yet', w / 2, h / 2);
      return;
    }

    const sorted = readings.slice().sort((a, b) => new Date(a.ts) - new Date(b.ts));
    const vals = sorted.map(r => Number(r.val));
    const maxV = Math.max(220, ...vals.map(v => v + 20));
    const minV = 40;
    const mapY = v => padT + ph - ((Math.min(maxV, Math.max(minV, v)) - minV) / (maxV - minV)) * ph;

    // Green target band
    const yHigh = mapY(highT);
    const yLow = mapY(lowT);
    ctx.fillStyle = isDark ? 'rgba(122, 217, 168, 0.14)' : 'rgba(46, 111, 78, 0.13)';
    ctx.fillRect(padL, yHigh, pw, Math.max(2, yLow - yHigh));

    // Horizontal grid lines
    ctx.strokeStyle = isDark ? '#3D2D23' : '#E6DEC9';
    ctx.lineWidth = 1;
    ctx.fillStyle = isDark ? '#C2AF9D' : '#7A6355';
    ctx.font = 'italic 13px "Instrument Serif", Georgia, serif';
    ctx.textAlign = 'right';
    [50, lowT, 140, highT, 240].filter(v => v <= maxV).forEach(v => {
      const y = mapY(v);
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
      ctx.fillText(fmtGlucose(v), padL - 6, y + 3);
    });

    const pts = sorted.map((r, i) => {
      const x = sorted.length === 1 ? padL + pw / 2 : padL + (i / (sorted.length - 1)) * pw;
      const y = mapY(Number(r.val));
      const lbl = isSingleDay ? fmtTime(r.ts) : localDateKey(r.ts).slice(5);
      return { x, y, v: Number(r.val), lbl };
    });

    // Trend line
    if (pts.length > 1) {
      ctx.strokeStyle = isDark ? '#D6AE84' : '#6B4226';
      ctx.lineWidth = 2.4;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();
    }

    // Points + values
    pts.forEach((p, idx) => {
      ctx.fillStyle = p.v < lowT ? (isDark ? '#FF8A91' : '#B4232C') : (p.v > highT ? (isDark ? '#F5B86A' : '#B26A1E') : (isDark ? '#7AD9A8' : '#2E6F4E'));
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = isDark ? '#261B15' : '#FFFDF9';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      if (pts.length <= 8 || idx === 0 || idx === pts.length - 1) {
        ctx.fillStyle = isDark ? '#F5EDE2' : '#362218';
        ctx.font = 'italic 14px "Instrument Serif", Georgia, serif';
        ctx.textAlign = 'center';
        ctx.fillText(fmtGlucose(p.v), p.x, p.y - 8);
      }
    });

    // X-axis labels
    ctx.fillStyle = isDark ? '#C2AF9D' : '#7A6355';
    ctx.font = 'italic 13px "Instrument Serif", Georgia, serif';
    ctx.textAlign = 'left';
    ctx.fillText(pts[0].lbl, padL, h - 8);
    if (pts.length > 1) {
      ctx.textAlign = 'right';
      ctx.fillText(pts[pts.length - 1].lbl, w - padR, h - 8);
    }
  }

  // ==================== TAB 1: TODAY RENDER ====================
  function renderToday() {
    const lowT = Number(state.settings.low || 70);
    const highT = Number(state.settings.high || 180);
    const unit = state.settings.unit || 'mg/dL';
    const todayKey = localDateKey();

    // Active Day Mode pill
    const pill = document.getElementById('modePill');
    if (state.settings.dayMode) {
      pill.textContent = state.settings.dayMode === 'Sick Day' ? '🤒 Sick Day' : '✈️ Travel';
      pill.classList.add('active');
    } else {
      pill.classList.remove('active');
    }

    // All glucose logs sorted newest first
    const gAll = state.logs.filter(l => l.type === 'glucose' && Number(l.val) > 0)
      .sort((a, b) => new Date(b.ts) - new Date(a.ts));

    const latest = gAll[0];
    document.getElementById('heroUnit').textContent = unit;
    const hypoBanner = document.getElementById('hypoBanner');

    if (latest) {
      const v = Number(latest.val);
      document.getElementById('heroGlucose').textContent = fmtGlucose(v);
      const badge = document.getElementById('heroStatusBadge');
      if (v < lowT) {
        badge.className = 'badge badge-crimson';
        badge.textContent = 'Low • Take Action';
        hypoBanner.classList.add('show');
        document.getElementById('hypoBannerSub').textContent =
          `Latest reading: ${fmtGlucose(v)} ${unit} (${fmtTime(latest.ts)}). Tap for 20-Min Timer & packed rescue options.`;
      } else if (v > highT) {
        badge.className = 'badge badge-amber';
        badge.textContent = 'Above Target';
        hypoBanner.classList.remove('show');
      } else {
        badge.className = 'badge badge-green';
        badge.textContent = 'In Range';
        hypoBanner.classList.remove('show');
      }
      document.getElementById('heroMeta').textContent =
        `${latest.context || 'Reading'} • ${fmtDateNice(localDateKey(latest.ts))} at ${fmtTime(latest.ts)}`;
    } else {
      document.getElementById('heroGlucose').textContent = '--';
      document.getElementById('heroStatusBadge').className = 'badge badge-oat';
      document.getElementById('heroStatusBadge').textContent = 'No readings yet';
      document.getElementById('heroMeta').textContent = 'Tap "+ Glucose" below to log your first reading.';
      hypoBanner.classList.remove('show');
    }

    // Low Stock Alert Banner
    const lowStockMeds = state.meds.filter(m => {
      if (m.stock == null || m.stock === '') return false;
      const st = Number(m.stock);
      return m.type === 'insulin' ? st <= 1 : st <= 5;
    });
    const stockBanner = document.getElementById('stockBanner');
    if (lowStockMeds.length) {
      stockBanner.classList.add('show');
      stockBanner.innerHTML = '⚠️ Low Stock Refill Alert: ' + lowStockMeds.map(m =>
        `<strong>${escHtml(m.name)}</strong> (${m.stock} ${escHtml(m.stockUnit || 'left')})`
      ).join(', ');
    } else {
      stockBanner.classList.remove('show');
    }

    // 30-Day Est HbA1c & TIR
    const cutoff30 = Date.now() - 30 * 86400000;
    const g30 = gAll.filter(l => new Date(l.ts).getTime() >= cutoff30);
    if (g30.length) {
      const avg = g30.reduce((s, l) => s + Number(l.val), 0) / g30.length;
      const a1c = (avg + 46.7) / 28.7;
      const tir = Math.round((g30.filter(l => Number(l.val) >= lowT && Number(l.val) <= highT).length / g30.length) * 100);
      document.getElementById('kpiA1c').textContent = a1c.toFixed(1) + '%';
      document.getElementById('kpiTir').textContent = `TIR: ${tir}% (${g30.length} logs)`;
    } else {
      document.getElementById('kpiA1c').textContent = '--';
      document.getElementById('kpiTir').textContent = 'TIR: --';
    }

    // Next Due Med KPI
    if (state.meds.length) {
      const m0 = state.meds[0];
      document.getElementById('kpiNextMed').textContent = m0.name;
      document.getElementById('kpiNextMedTime').textContent = `${m0.dose || ''} • ${m0.times || 'Daily'}`;
    } else {
      document.getElementById('kpiNextMed').textContent = 'None set';
      document.getElementById('kpiNextMedTime').textContent = 'Add in Care tab';
    }

    // 1-DAY-ONLY TODAY GLUCOSE CURVE
    const todayGlucose = gAll.filter(l => localDateKey(l.ts) === todayKey);
    document.getElementById('todayCurveSub').textContent =
      `${todayGlucose.length} reading${todayGlucose.length === 1 ? '' : 's'} logged today (${todayKey})`;
    drawGlucoseChart('todayCurveCanvas', todayGlucose, 'No glucose readings logged today yet', true);

    // Today's Meals (Vertical Bulleted Lists)
    const todayMeals = state.logs.filter(l => l.type === 'meal' && localDateKey(l.ts) === todayKey)
      .sort((a, b) => new Date(b.ts) - new Date(a.ts));
    document.getElementById('todayMealsCount').textContent = todayMeals.length;
    const mBox = document.getElementById('todayMealsList');
    if (!todayMeals.length) {
      mBox.innerHTML = '<div class="empty-state">No meals logged today.</div>';
    } else {
      mBox.innerHTML = todayMeals.map(m => {
        const tier = window.gtCarbTier(m.carbs);
        return `<div class="log-row">
          <div class="log-row-top">
            <strong>${escHtml(m.slot || 'Meal')} • ${fmtTime(m.ts)}</strong>
            <span class="badge ${tier.cls}">${Math.round(Number(m.carbs || 0))}g Carbs</span>
          </div>
          ${renderMealBulletsHtml(m)}
          <div class="log-row-top" style="margin-top:4px;">
            <span class="card-sub">${m.cal ? Math.round(Number(m.cal)) + ' kcal' : ''}${m.notes ? (m.cal ? ' • ' : '') + escHtml(m.notes) : ''}</span>
            <button class="btn btn-outline btn-sm" style="padding:3px 9px;font-size:11px;" onclick="editLogEntry('${escHtml(m.id)}')">Edit</button>
          </div>
        </div>`;
      }).join('');
    }

    // Today's Meds
    const todayMeds = state.logs.filter(l => l.type === 'med' && localDateKey(l.ts) === todayKey)
      .sort((a, b) => new Date(b.ts) - new Date(a.ts));
    document.getElementById('todayMedsCount').textContent = todayMeds.length;
    const medBox = document.getElementById('todayMedsList');
    if (!todayMeds.length) {
      medBox.innerHTML = '<div class="empty-state">No medications logged today.</div>';
    } else {
      medBox.innerHTML = todayMeds.map(m => `<div class="log-row">
        <div class="log-row-top">
          <strong>${escHtml(m.medName || m.name || 'Medication')}</strong>
          <span class="badge badge-oat">${escHtml(m.dose || '')}</span>
        </div>
        <div class="log-row-top" style="margin-top:4px;">
          <span class="card-sub">${fmtTime(m.ts)}${m.site ? ' • Site: ' + escHtml(m.site) : ''}${m.notes ? ' • ' + escHtml(m.notes) : ''}</span>
          <button class="btn btn-outline btn-sm" style="padding:3px 9px;font-size:11px;" onclick="editLogEntry('${escHtml(m.id)}')">Edit</button>
        </div>
      </div>`).join('');
    }
  }

  // ==================== TAB 2: TRACK ====================
  function getDefaultMealSlot(timeStr) {
    let hr = new Date().getHours();
    if (typeof timeStr === 'string' && /^\d{1,2}:\d{2}/.test(timeStr)) {
      hr = parseInt(timeStr.split(':')[0], 10);
    }
    if (hr >= 6 && hr < 11) return 'Breakfast';
    if (hr >= 11 && hr < 16) return 'Lunch';
    if (hr >= 16 && hr < 19) return 'Snack';
    if (hr >= 19 && hr < 24) return 'Dinner';
    return 'Snack';
  }

  window.onMealSlotManualChange = function() {
    mealSlotManuallyChanged = true;
  };

  window.onMealTimeChange = function() {
    if (editingLogId || mealSlotManuallyChanged) return;
    const tVal = document.getElementById('mTime').value;
    if (tVal) document.getElementById('mealSlot').value = getDefaultMealSlot(tVal);
  };

  function updateEditModeUI(labelText) {
    const banner = document.getElementById('editBanner');
    const txt = document.getElementById('editBannerText');
    const isEditing = !!editingLogId;
    if (banner) banner.classList.toggle('show', isEditing);
    if (txt && labelText) txt.textContent = labelText;
    const bG = document.getElementById('btnSaveGlucose');
    const bM = document.getElementById('btnSaveMeal');
    const bMed = document.getElementById('btnSaveMed');
    const bV = document.getElementById('btnSaveVitals');
    if (bG) bG.textContent = isEditing ? 'Update Glucose Reading' : 'Save Glucose Reading';
    if (bM) bM.textContent = isEditing ? 'Update Meal Log' : 'Save Meal Log';
    if (bMed) bMed.textContent = isEditing ? 'Update Medication / Insulin' : 'Save Medication / Insulin';
    if (bV) bV.textContent = isEditing ? 'Update Vitals' : 'Save Vitals';
  }

  function clearEditState(resetForms) {
    editingLogId = null;
    mealSlotManuallyChanged = false;
    updateEditModeUI('');
    if (resetForms) {
      plate = [];
      selectedSite = '';
      ['gVal', 'gNotes', 'mNotes', 'medCustomName', 'medDose', 'medNotes', 'vBP', 'vWeight', 'vPulse', 'vNotes'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
      });
      const ms = document.getElementById('medSelect');
      if (ms) ms.value = '';
      document.querySelectorAll('#gTags .chip.active').forEach(c => c.classList.remove('active'));
      renderPlate();
      renderMedTrackControls();
    }
  }

  window.cancelEditLog = function() {
    clearEditState(true);
    showToast('Edit cancelled.');
    switchTab('reports');
  };

  window.editLogEntry = function(id) {
    const log = state.logs.find(l => l.id === id);
    if (!log) return showToast('Entry not found.');
    editingLogId = id;
    const dt = new Date(log.ts || Date.now());
    const dStr = localDateKey(dt);
    const tStr = localTimeInput(dt);
    const seg = log.type === 'glucose' ? 'glucose' : (log.type === 'meal' ? 'meal' : (log.type === 'med' ? 'med' : 'vitals'));

    switchTab('track');
    switchTrackSeg(seg);
    updateEditModeUI(`✏️ Editing ${seg.toUpperCase()} entry (${dStr} • ${fmtTime(dt)})`);

    if (seg === 'glucose') {
      document.getElementById('gVal').value = state.settings.unit === 'mmol/L' ? (Number(log.val) / 18).toFixed(1) : Math.round(Number(log.val || 0));
      const ctxEl = document.getElementById('gContext');
      if (ctxEl && log.context) ctxEl.value = log.context;
      document.getElementById('gDate').value = dStr;
      document.getElementById('gTime').value = tStr;
      document.getElementById('gNotes').value = log.notes || '';
      const tagSet = new Set(Array.isArray(log.tags) ? log.tags : []);
      document.querySelectorAll('#gTags .chip').forEach(c => c.classList.toggle('active', tagSet.has(c.textContent)));
    } else if (seg === 'meal') {
      mealSlotManuallyChanged = true;
      const slotEl = document.getElementById('mealSlot');
      if (slotEl && log.slot) slotEl.value = log.slot;
      document.getElementById('mDate').value = dStr;
      document.getElementById('mTime').value = tStr;
      document.getElementById('mNotes').value = log.notes || '';
      const extracted = typeof window.gtExtractMealItems === 'function' ? window.gtExtractMealItems(log) : [];
      plate = extracted.map((it, idx) => {
        const dbMatch = state.foods.find(f => (f.name || '').toLowerCase() === (it.name || '').toLowerCase());
        return {
          id: it.id || (dbMatch ? dbMatch.id : ('ed_' + Date.now() + '_' + idx)),
          name: it.name,
          serving: it.serving || (dbMatch ? dbMatch.serving : '1 serving'),
          qty: Number(it.qty || 1),
          cal: it.cal != null ? Number(it.cal) : (dbMatch ? Number(dbMatch.cal || 0) : 0),
          carbs: it.carbs != null ? Number(it.carbs) : (dbMatch ? Number(dbMatch.carbs || 0) : 0),
          pro: it.pro != null ? Number(it.pro) : (dbMatch ? Number(dbMatch.pro || 0) : 0),
          fat: it.fat != null ? Number(it.fat) : (dbMatch ? Number(dbMatch.fat || 0) : 0)
        };
      });
      renderPlate();
    } else if (seg === 'med') {
      const mName = log.medName || log.name || '';
      const mIdx = state.meds.findIndex(m => (m.name || '').toLowerCase() === mName.toLowerCase());
      selectedSite = log.site || '';
      renderMedTrackControls();
      const sel = document.getElementById('medSelect');
      if (sel) sel.value = mIdx >= 0 ? String(mIdx) : '';
      document.getElementById('medCustomName').value = mName;
      populateMedDosageDropdowns(mIdx >= 0 ? state.meds[mIdx] : null, mName);
      if (log.prescribedDose) {
        const pSel = document.getElementById('medPrescribedSelect');
        if (pSel && Array.from(pSel.options).some(o => o.value === log.prescribedDose)) pSel.value = log.prescribedDose;
      }
      if (log.extraDose != null) {
        const eSel = document.getElementById('medExtraSelect');
        if (eSel) eSel.value = String(log.extraDose);
      }
      document.getElementById('medDose').value = log.dose || '';
      document.getElementById('medDate').value = dStr;
      document.getElementById('medTime').value = tStr;
      document.getElementById('medNotes').value = log.notes || '';
    } else if (seg === 'vitals') {
      document.getElementById('vBP').value = log.bp || '';
      document.getElementById('vWeight').value = log.weight || '';
      document.getElementById('vPulse').value = log.pulse || '';
      document.getElementById('vDate').value = dStr;
      document.getElementById('vNotes').value = log.notes || '';
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  function renderTrack() {
    const today = localDateKey();
    const nowTime = localTimeInput();
    if (!editingLogId) {
      ['gDate', 'mDate', 'medDate', 'vDate'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = today;
      });
      ['gTime', 'mTime', 'medTime'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = nowTime;
      });
      if (!mealSlotManuallyChanged) {
        const slotEl = document.getElementById('mealSlot');
        if (slotEl) slotEl.value = getDefaultMealSlot(nowTime);
      }
    }
    document.querySelectorAll('.unit-lbl').forEach(el => el.textContent = state.settings.unit || 'mg/dL');
    renderPlate();
    renderSavedCombosBar();
    renderMedTrackControls();
  }

  window.saveGlucoseLog = function() {
    let rawVal = parseFloat(document.getElementById('gVal').value);
    if (!rawVal || rawVal <= 0) return showToast('Enter a valid glucose reading.');
    // Store internally in mg/dL
    const mgdl = state.settings.unit === 'mmol/L' ? Math.round(rawVal * 18) : Math.round(rawVal);
    const d = document.getElementById('gDate').value || localDateKey();
    const t = document.getElementById('gTime').value || localTimeInput();
    const tags = Array.from(document.querySelectorAll('#gTags .chip.active')).map(c => c.textContent);
    if (state.settings.dayMode && !tags.includes(state.settings.dayMode)) tags.push(state.settings.dayMode);

    const updatedFields = {
      type: 'glucose',
      val: mgdl,
      context: document.getElementById('gContext').value,
      tags,
      notes: document.getElementById('gNotes').value.trim(),
      ts: new Date(`${d}T${t}:00`).toISOString()
    };
    const wasEditing = !!editingLogId;
    if (wasEditing) {
      const idx = state.logs.findIndex(l => l.id === editingLogId);
      if (idx >= 0) state.logs[idx] = Object.assign({}, state.logs[idx], updatedFields);
      clearEditState(false);
    } else {
      state.logs.push(Object.assign({ id: 'g_' + Date.now() }, updatedFields));
    }
    persist('gt_logs', state.logs);

    document.getElementById('gVal').value = '';
    document.getElementById('gNotes').value = '';
    document.querySelectorAll('#gTags .chip.active').forEach(c => c.classList.remove('active'));

    if (!wasEditing && mgdl < Number(state.settings.low || 70)) {
      showToast('🚨 Low sugar logged! Opening Rescue Guide...');
      openDrawerView('rescue');
    } else {
      showToast(wasEditing ? 'Glucose entry updated.' : 'Glucose reading saved.');
      switchTab(wasEditing ? 'reports' : 'today');
    }
  };

  // Meal Search + Opt-In Online Lookup
  window.onMealSearchInput = function() {
    const q = document.getElementById('mealSearchInput').value.trim().toLowerCase();
    const resBox = document.getElementById('mealSearchResults');
    const onlinePrompt = document.getElementById('onlineLookupPrompt');
    const onlineRes = document.getElementById('onlineSearchResults');
    onlineRes.innerHTML = '';

    if (q.length < 2) {
      resBox.style.display = 'none';
      onlinePrompt.classList.remove('show');
      return;
    }

    const matches = state.foods.filter(f => (f.name || '').toLowerCase().includes(q)).slice(0, 12);
    if (matches.length) {
      resBox.style.display = 'block';
      resBox.innerHTML = matches.map(f => {
        const tier = window.gtCarbTier(f.carbs);
        return `<div class="search-row" onclick="addFoodToPlate('${escHtml(f.id)}')">
          <div>
            <div style="font-weight:700;font-size:14px;">${escHtml(f.name)}</div>
            <div style="font-size:12px;color:var(--muted);">${escHtml(f.serving || '1 serving')} • ${f.cal || 0} kcal • ${f.carbs || 0}g C</div>
          </div>
          <span class="badge ${tier.cls}">+ Add</span>
        </div>`;
      }).join('');
      onlinePrompt.classList.remove('show');
    } else {
      resBox.style.display = 'none';
      if (navigator.onLine) {
        onlinePrompt.classList.add('show');
      } else {
        onlinePrompt.classList.remove('show');
      }
    }
  };

  window.runOnlineFoodSearch = async function() {
    const q = document.getElementById('mealSearchInput').value.trim();
    const out = document.getElementById('onlineSearchResults');
    if (!q) return;
    if (!navigator.onLine) {
      out.innerHTML = '<div class="card-sub">You are offline. Use Scan Label or Add Manually.</div>';
      return;
    }
    out.innerHTML = '<div class="card-sub">Searching Open Food Facts...</div>';
    try {
      const url = `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(q)}&search_simple=1&action=process&json=1&page_size=5`;
      const resp = await fetch(url);
      const data = await resp.json();
      const prods = (data.products || []).filter(p => p.product_name && p.nutriments).slice(0, 5);
      if (!prods.length) {
        out.innerHTML = '<div class="card-sub">No close matches found online. Tap "Scan Label / Add Manually" above.</div>';
        return;
      }
      window._gtOnlineResults = prods.map((p, idx) => {
        const n = p.nutriments || {};
        return {
          id: 'web_' + Date.now() + '_' + idx,
          name: p.product_name + (p.brands ? ` (${p.brands.split(',')[0]})` : ''),
          serving: p.serving_size || '100g',
          cal: Math.round(n['energy-kcal_serving'] || n['energy-kcal_100g'] || 0),
          carbs: Number((n.carbohydrates_serving || n.carbohydrates_100g || 0).toFixed(1)),
          pro: Number((n.proteins_serving || n.proteins_100g || 0).toFixed(1)),
          fat: Number((n.fat_serving || n.fat_100g || 0).toFixed(1)),
          fib: Number((n.fiber_serving || n.fiber_100g || 0).toFixed(1))
        };
      });
      out.innerHTML = window._gtOnlineResults.map((item, i) => `
        <div class="search-row" style="background:var(--surface);border-radius:10px;margin-top:6px;border:1px solid var(--border);">
          <div>
            <div style="font-weight:700;font-size:13.5px;">${escHtml(item.name)}</div>
            <div style="font-size:12px;color:var(--muted);">${escHtml(item.serving)} • ${item.cal} kcal • ${item.carbs}g Carbs</div>
          </div>
          <button type="button" class="btn btn-sm" onclick="pickOnlineFood(${i})">Use &amp; Save</button>
        </div>`).join('');
    } catch (e) {
      out.innerHTML = '<div class="card-sub">Online lookup failed. Please add manually.</div>';
    }
  };

  window.pickOnlineFood = function(idx) {
    const item = (window._gtOnlineResults || [])[idx];
    if (!item) return;
    state.foods.unshift(item);
    persist('gt_foods', state.foods);
    addFoodToPlate(item.id);
    document.getElementById('onlineLookupPrompt').classList.remove('show');
    showToast('Added to plate & saved to offline food DB.');
  };

  window.addFoodToPlate = function(foodId) {
    const f = state.foods.find(x => x.id === foodId);
    if (!f) return;
    plate.push({
      id: f.id,
      name: f.name,
      serving: f.serving || '1 serving',
      qty: 1,
      cal: Number(f.cal || 0),
      carbs: Number(f.carbs || 0),
      pro: Number(f.pro || 0),
      fat: Number(f.fat || 0)
    });
    document.getElementById('mealSearchInput').value = '';
    document.getElementById('mealSearchResults').style.display = 'none';
    renderPlate();
  };

  window.updatePlateQty = function(idx, val) {
    if (!plate[idx]) return;
    plate[idx].qty = parseFloat(val) || 1;
    renderPlate();
  };

  window.removePlateItem = function(idx) {
    plate.splice(idx, 1);
    renderPlate();
  };

  function renderPlate() {
    const box = document.getElementById('plateItemsList');
    const totEl = document.getElementById('plateTotals');
    if (!plate.length) {
      box.innerHTML = '<div class="empty-state" style="padding:12px;">Search and tap foods above to build your meal plate.</div>';
      totEl.textContent = '';
      return;
    }
    const opts = window.GT_PORTION_OPTIONS || [0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 9, 10];
    let tCal = 0, tCarb = 0, tPro = 0, tFat = 0;

    box.innerHTML = plate.map((it, i) => {
      const q = Number(it.qty || 1);
      const c = Math.round(it.carbs * q * 10) / 10;
      const kcal = Math.round(it.cal * q);
      tCal += kcal; tCarb += c; tPro += it.pro * q; tFat += it.fat * q;

      const optionsHtml = opts.map(o =>
        `<option value="${o}" ${Number(o) === q ? 'selected' : ''}>${o}x</option>`
      ).join('');

      return `<div class="plate-item">
        <div class="plate-item-info">
          <div class="plate-item-title">• ${escHtml(it.name)}</div>
          <div class="plate-item-macros">${escHtml(it.serving)} • ${c}g C • ${kcal} kcal</div>
        </div>
        <select class="portion-select" aria-label="Portion multiplier" onchange="updatePlateQty(${i}, this.value)">
          ${optionsHtml}
        </select>
        <button type="button" class="icon-btn" style="width:34px;height:34px;font-size:14px;" onclick="removePlateItem(${i})" title="Remove">✕</button>
      </div>`;
    }).join('');

    const tier = window.gtCarbTier(tCarb);
    totEl.innerHTML = `Total: ${Math.round(tCarb)}g Carbs • ${Math.round(tCal)} kcal • ${Math.round(tPro)}g P • ${Math.round(tFat)}g F <span class="badge ${tier.cls}" style="margin-left:6px;">${tier.label}</span>`;
  }

  window.saveMealLog = function() {
    if (!plate.length) return showToast('Add at least one food item to your plate.');
    const d = document.getElementById('mDate').value || localDateKey();
    const t = document.getElementById('mTime').value || localTimeInput();
    const tCarb = plate.reduce((s, it) => s + it.carbs * it.qty, 0);
    const tCal = plate.reduce((s, it) => s + it.cal * it.qty, 0);

    const itemsCopy = plate.map(it => Object.assign({}, it));
    const updatedFields = {
      type: 'meal',
      slot: document.getElementById('mealSlot').value,
      items: itemsCopy,
      mealName: itemsCopy.map(it => it.qty && Number(it.qty) !== 1 ? `${it.name} (${it.qty}x)` : it.name).join(' + '),
      carbs: Math.round(tCarb * 10) / 10,
      cal: Math.round(tCal),
      notes: document.getElementById('mNotes').value.trim(),
      ts: new Date(`${d}T${t}:00`).toISOString()
    };
    const wasEditing = !!editingLogId;
    if (wasEditing) {
      const idx = state.logs.findIndex(l => l.id === editingLogId);
      if (idx >= 0) state.logs[idx] = Object.assign({}, state.logs[idx], updatedFields);
      clearEditState(false);
    } else {
      updatedFields.tags = state.settings.dayMode ? [state.settings.dayMode] : [];
      state.logs.push(Object.assign({ id: 'm_' + Date.now() }, updatedFields));
    }
    persist('gt_logs', state.logs);
    plate = [];
    mealSlotManuallyChanged = false;
    document.getElementById('mNotes').value = '';
    renderPlate();
    showToast(wasEditing ? 'Meal entry updated.' : 'Meal logged.');
    switchTab(wasEditing ? 'reports' : 'today');
  };

  window.saveCurrentPlateAsCombo = function() {
    if (!plate.length) return showToast('Add items to your plate first.');
    const name = prompt('Name this combo meal (e.g. "2 Roti + Dal + Curd"):');
    if (!name || !name.trim()) return;
    state.combos.push({ id: 'cb_' + Date.now(), name: name.trim(), items: plate.map(x => Object.assign({}, x)) });
    persist('gt_combos', state.combos);
    renderSavedCombosBar();
    showToast('Combo meal saved!');
  };

  window.loadComboToPlate = function(id) {
    const cb = state.combos.find(c => c.id === id);
    if (!cb) return;
    plate = cb.items.map(x => Object.assign({}, x));
    renderPlate();
    showToast(`Loaded "${cb.name}"`);
  };

  function renderSavedCombosBar() {
    const bar = document.getElementById('savedCombosBar');
    const chips = document.getElementById('savedCombosChips');
    if (!state.combos.length) { bar.style.display = 'none'; return; }
    bar.style.display = 'block';
    chips.innerHTML = state.combos.map(c =>
      `<button type="button" class="chip" onclick="loadComboToPlate('${escHtml(c.id)}')">★ ${escHtml(c.name)}</button>`
    ).join('');
  }

  // Med / Insulin Track & 12-Zone Site Rotation
  function getLeastRecentlyUsedSite() {
    const sites = window.GT_INJECTION_SITES || [];
    const lastUsed = {};
    sites.forEach(s => lastUsed[s] = 0);
    state.logs.filter(l => l.type === 'med' && l.site).forEach(l => {
      const t = new Date(l.ts).getTime() || 0;
      if (lastUsed[l.site] != null && t > lastUsed[l.site]) lastUsed[l.site] = t;
    });
    return sites.slice().sort((a, b) => lastUsed[a] - lastUsed[b])[0] || sites[0];
  }

  function detectMedUnit(medObj, nameFallback, doseFallback) {
    const nameStr = String((medObj && medObj.name) || nameFallback || '');
    const doseStr = String((medObj && medObj.dose) || doseFallback || '');
    const isIns = (medObj && medObj.type === 'insulin') ||
      /insulin|humalog|lantus|novorapid|tresiba|toujeo|apidra|basaglar|fiasp|ryzodeg|mixtard|actrapid/i.test(nameStr) ||
      /\b\d+(?:\.\d+)?\s*u\b/i.test(doseStr);
    if (isIns) return { singular: 'unit', plural: 'units', short: 'U' };
    if (/\bcap(sule)?s?\b/i.test(nameStr) || /\bcap(sule)?s?\b/i.test(doseStr)) {
      return { singular: 'cap', plural: 'caps', short: 'cap' };
    }
    if (/\btab(let)?s?\b/i.test(nameStr) || /\btab(let)?s?\b/i.test(doseStr)) {
      return { singular: 'tab', plural: 'tabs', short: 'tab' };
    }
    if (/\bunit(s)?\b/i.test(doseStr)) return { singular: 'unit', plural: 'units', short: 'Units' };
    if (/\bmg\b/i.test(doseStr)) return { singular: 'tab', plural: 'tabs', short: 'tab' };
    if (/\bml\b/i.test(doseStr)) return { singular: 'ml', plural: 'ml', short: 'ml' };
    return { singular: 'tab', plural: 'tabs', short: 'tab' };
  }

  function parsePrescribedDoseOptions(medObj) {
    if (!medObj) return [];
    const opts = [];
    const timesStr = String(medObj.times || '');
    const doseStr = String(medObj.dose || '').trim();
    const labeledRe = /(Breakfast|Lunch|Dinner|Bedtime|Morning|Night)\s+(\d+(?:\.\d+)?\s*(?:U|Units|Cap|Caps|Tab|Tabs|mg|ml))/gi;
    let m;
    while ((m = labeledRe.exec(timesStr)) !== null) {
      const val = m[2].trim();
      const label = `${val} (${m[1]})`;
      if (!opts.some(o => o.label === label)) opts.push({ val, label });
    }
    if (opts.length) return opts;
    const parts = doseStr.split(/\s*[\/,;]\s*/).map(s => s.trim()).filter(Boolean);
    const seen = new Set();
    parts.forEach(p => {
      if (!seen.has(p)) {
        seen.add(p);
        opts.push({ val: p, label: p });
      }
    });
    return opts;
  }

  function populateMedDosageDropdowns(medObj, nameFallback) {
    const pSel = document.getElementById('medPrescribedSelect');
    const eSel = document.getElementById('medExtraSelect');
    if (!pSel || !eSel) return;

    const unitInfo = detectMedUnit(medObj, nameFallback, medObj ? medObj.dose : '');
    const prescribedOpts = parsePrescribedDoseOptions(medObj);

    if (prescribedOpts.length) {
      pSel.innerHTML = prescribedOpts.map(o => `<option value="${escHtml(o.val)}">${escHtml(o.label)}</option>`).join('') +
        '<option value="__custom__">Custom / Manual</option>';
    } else {
      pSel.innerHTML = '<option value="__custom__">Custom / Manual</option>';
    }

    let extraHtml = '<option value="0">0 (No extra)</option>';
    for (let k = 1; k <= 10; k++) {
      const uLbl = k === 1 ? unitInfo.singular : unitInfo.plural;
      extraHtml += `<option value="${k}">+${k} ${escHtml(uLbl)}</option>`;
    }
    eSel.innerHTML = extraHtml;
  }

  window.onMedDoseDropdownChange = function() {
    const pSel = document.getElementById('medPrescribedSelect');
    const eSel = document.getElementById('medExtraSelect');
    const doseInput = document.getElementById('medDose');
    if (!pSel || !eSel || !doseInput) return;

    const medIdx = document.getElementById('medSelect').value;
    const medObj = medIdx !== '' ? state.meds[Number(medIdx)] : null;
    const nameStr = document.getElementById('medCustomName').value.trim();
    const unitInfo = detectMedUnit(medObj, nameStr, pSel.value !== '__custom__' ? pSel.value : doseInput.value);

    const pVal = pSel.value;
    const extra = parseInt(eSel.value, 10) || 0;

    if (pVal === '__custom__' || !pVal) {
      if (extra > 0 && !doseInput.value.trim()) {
        doseInput.value = `+${extra} ${extra === 1 ? unitInfo.singular : unitInfo.plural}`;
      }
      return;
    }

    if (extra === 0) {
      doseInput.value = pVal;
      return;
    }

    const extraUnitLbl = extra === 1 ? unitInfo.singular : unitInfo.plural;
    const numMatch = pVal.match(/^(\d+(?:\.\d+)?)\s*(.*)$/);
    if (numMatch) {
      const baseNum = parseFloat(numMatch[1]);
      const baseUnit = (numMatch[2] || '').trim();
      const sameUnit =
        (unitInfo.short === 'U' && /^u(nit)?s?$/i.test(baseUnit)) ||
        (unitInfo.short === 'cap' && /^cap(sule)?s?$/i.test(baseUnit)) ||
        (unitInfo.short === 'tab' && /^tab(let)?s?$/i.test(baseUnit)) ||
        (unitInfo.short === 'ml' && /^ml$/i.test(baseUnit));
      if (sameUnit) {
        const total = baseNum + extra;
        const totalUnit = unitInfo.short === 'U' ? 'U' : (total === 1 ? unitInfo.singular : unitInfo.plural);
        doseInput.value = `${total} ${totalUnit} (${baseNum} + ${extra} ${extraUnitLbl})`;
        return;
      }
    }
    doseInput.value = `${pVal} + ${extra} ${extraUnitLbl}`;
  };

  window.onMedCustomNameInput = function() {
    const sel = document.getElementById('medSelect');
    if (sel && sel.value !== '') return;
    const nameStr = document.getElementById('medCustomName').value.trim();
    const curExtra = document.getElementById('medExtraSelect') ? document.getElementById('medExtraSelect').value : '0';
    populateMedDosageDropdowns(null, nameStr);
    if (document.getElementById('medExtraSelect')) document.getElementById('medExtraSelect').value = curExtra;
  };

  function renderMedTrackControls() {
    const sel = document.getElementById('medSelect');
    const prevVal = sel ? sel.value : '';
    sel.innerHTML = '<option value="">-- Custom / One-Time Entry --</option>' +
      state.meds.map((m, i) => `<option value="${i}">${escHtml(m.name)} (${escHtml(m.dose || '')})</option>`).join('');
    if (prevVal !== '' && state.meds[Number(prevVal)]) {
      sel.value = prevVal;
    }

    const activeMed = sel.value !== '' ? state.meds[Number(sel.value)] : null;
    if (!editingLogId) {
      populateMedDosageDropdowns(activeMed, document.getElementById('medCustomName').value.trim());
    }

    const lru = getLeastRecentlyUsedSite();
    const picker = document.getElementById('sitePicker');
    picker.innerHTML = (window.GT_INJECTION_SITES || []).map(s => {
      const isRec = s === lru;
      const isAct = s === selectedSite;
      return `<button type="button" class="chip ${isRec ? 'recommended' : ''} ${isAct ? 'active' : ''}" onclick="selectInjectionSite('${escHtml(s)}')">${escHtml(s)}</button>`;
    }).join('');
  }

  window.onMedSelectChange = function() {
    const idx = document.getElementById('medSelect').value;
    if (idx === '') {
      populateMedDosageDropdowns(null, document.getElementById('medCustomName').value.trim());
      return;
    }
    const m = state.meds[Number(idx)];
    if (!m) return;
    document.getElementById('medCustomName').value = m.name || '';
    populateMedDosageDropdowns(m, m.name);
    window.onMedDoseDropdownChange();
  };

  window.selectInjectionSite = function(site) {
    selectedSite = selectedSite === site ? '' : site;
    const lru = getLeastRecentlyUsedSite();
    const picker = document.getElementById('sitePicker');
    picker.innerHTML = (window.GT_INJECTION_SITES || []).map(s => {
      const isRec = s === lru;
      const isAct = s === selectedSite;
      return `<button type="button" class="chip ${isRec ? 'recommended' : ''} ${isAct ? 'active' : ''}" onclick="selectInjectionSite('${escHtml(s)}')">${escHtml(s)}</button>`;
    }).join('');
  };

  window.saveMedLog = function() {
    const name = document.getElementById('medCustomName').value.trim();
    if (!name) return showToast('Enter medication or insulin name.');
    const d = document.getElementById('medDate').value || localDateKey();
    const t = document.getElementById('medTime').value || localTimeInput();
    const pSel = document.getElementById('medPrescribedSelect');
    const eSel = document.getElementById('medExtraSelect');

    const updatedFields = {
      type: 'med',
      medName: name,
      dose: document.getElementById('medDose').value.trim(),
      prescribedDose: (pSel && pSel.value && pSel.value !== '__custom__') ? pSel.value : '',
      extraDose: eSel ? (parseInt(eSel.value, 10) || 0) : 0,
      site: selectedSite,
      notes: document.getElementById('medNotes').value.trim(),
      ts: new Date(`${d}T${t}:00`).toISOString()
    };
    const wasEditing = !!editingLogId;
    if (wasEditing) {
      const idx = state.logs.findIndex(l => l.id === editingLogId);
      if (idx >= 0) state.logs[idx] = Object.assign({}, state.logs[idx], updatedFields);
      clearEditState(false);
    } else {
      state.logs.push(Object.assign({ id: 'med_' + Date.now() }, updatedFields));
    }
    persist('gt_logs', state.logs);
    selectedSite = '';
    document.getElementById('medNotes').value = '';
    showToast(wasEditing ? 'Medication entry updated.' : 'Medication logged.');
    switchTab(wasEditing ? 'reports' : 'today');
  };

  window.saveVitalsLog = function() {
    const bp = document.getElementById('vBP').value.trim();
    const weight = document.getElementById('vWeight').value.trim();
    const pulse = document.getElementById('vPulse').value.trim();
    if (!bp && !weight && !pulse) return showToast('Enter at least one vital.');
    const d = document.getElementById('vDate').value || localDateKey();
    const updatedFields = {
      type: 'vitals',
      bp, weight, pulse,
      notes: document.getElementById('vNotes').value.trim(),
      ts: new Date(`${d}T${localTimeInput()}:00`).toISOString()
    };
    const wasEditing = !!editingLogId;
    if (wasEditing) {
      const idx = state.logs.findIndex(l => l.id === editingLogId);
      if (idx >= 0) {
        const origTime = localTimeInput(new Date(state.logs[idx].ts || Date.now()));
        updatedFields.ts = new Date(`${d}T${origTime}:00`).toISOString();
        state.logs[idx] = Object.assign({}, state.logs[idx], updatedFields);
      }
      clearEditState(false);
    } else {
      state.logs.push(Object.assign({ id: 'v_' + Date.now() }, updatedFields));
    }
    persist('gt_logs', state.logs);
    ['vBP', 'vWeight', 'vPulse', 'vNotes'].forEach(id => document.getElementById(id).value = '');
    showToast(wasEditing ? 'Vitals entry updated.' : 'Vitals saved.');
    switchTab(wasEditing ? 'reports' : 'today');
  };

  // ==================== TAB 3: CARE ====================
  function renderCare() {
    const box = document.getElementById('careRegimenList');
    if (!state.meds.length) {
      box.innerHTML = '<div class="empty-state">No active medications added yet. Expand "Add / Edit Medication" below.</div>';
    } else {
      box.innerHTML = state.meds.map((m, i) => `
        <div class="log-row">
          <div class="log-row-top">
            <strong>${escHtml(m.name)}</strong>
            <span class="badge badge-oat">${escHtml(m.dose || '-')}</span>
          </div>
          <div class="card-sub">${escHtml(m.times || 'Daily')} • Stock: ${m.stock != null ? escHtml(m.stock + ' ' + (m.stockUnit || '')) : 'Not tracked'}</div>
          <div style="display:flex;gap:8px;margin-top:8px;">
            <button class="btn btn-soft btn-sm" onclick="quickLogRegimenMed(${i})">✓ Mark Taken</button>
            <button class="btn btn-outline btn-sm" onclick="deleteRegimenMed(${i})">Delete</button>
          </div>
        </div>`).join('');
    }

    const rxBox = document.getElementById('rxList');
    if (!state.rx.length) {
      rxBox.innerHTML = '<div class="empty-state" style="padding:10px;">No saved prescriptions.</div>';
    } else {
      rxBox.innerHTML = state.rx.map((r, i) => `
        <div class="log-row">
          <div class="log-row-top">
            <strong>${escHtml(r.doctor || 'Prescription')}</strong>
            <button class="btn btn-outline btn-sm" onclick="deleteRx(${i})">✕</button>
          </div>
          <div class="card-sub">${escHtml(r.notes || '')} • ${escHtml((r.date || '').slice(0, 10))}</div>
        </div>`).join('');
    }
  }

  window.addRegimenMed = function() {
    const name = document.getElementById('regName').value.trim();
    if (!name) return showToast('Enter medication name.');
    const remRaw = (document.getElementById('regReminderTimes') ? document.getElementById('regReminderTimes').value : '').trim();
    const reminderTimes = remRaw ? remRaw.split(',').map(s => s.trim()).filter(s => /^\d{1,2}:\d{2}$/.test(s)).map(s => s.padStart(5, '0')) : [];
    const timesStr = document.getElementById('regTimes').value.trim() || 'Daily';
    const intervalDays = /alternate/i.test(timesStr) ? 2 : (/15\s*day/i.test(timesStr) ? 15 : 1);
    state.meds.push({
      id: 'rm_' + Date.now(),
      name,
      dose: document.getElementById('regDose').value.trim(),
      type: document.getElementById('regType').value,
      times: timesStr,
      reminderTimes,
      intervalDays,
      stock: document.getElementById('regStock').value !== '' ? Number(document.getElementById('regStock').value) : null,
      stockUnit: document.getElementById('regStockUnit').value.trim() || 'units'
    });
    persist('gt_meds', state.meds);
    try { localStorage.removeItem('gt_was_reset'); } catch (_) {}
    ['regName', 'regDose', 'regTimes', 'regStock', 'regStockUnit', 'regReminderTimes'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    renderCare();
    showToast('Saved to Active Regimen.');
  };

  window.quickLogRegimenMed = function(i) {
    const m = state.meds[i];
    if (!m) return;
    state.logs.push({
      id: 'med_' + Date.now(),
      type: 'med',
      medName: m.name,
      dose: m.dose,
      site: m.type === 'insulin' ? getLeastRecentlyUsedSite() : '',
      notes: 'Marked taken from Care',
      ts: new Date().toISOString()
    });
    persist('gt_logs', state.logs);
    showToast(`Logged ${m.name}`);
  };

  window.deleteRegimenMed = function(i) {
    if (!confirm('Remove this medication from your active regimen?')) return;
    state.meds.splice(i, 1);
    persist('gt_meds', state.meds);
    renderCare();
  };

  window.savePrescription = function() {
    const doctor = document.getElementById('rxDoctor').value.trim();
    const notes = document.getElementById('rxNotes').value.trim();
    if (!doctor && !notes) return showToast('Enter prescription details.');
    state.rx.unshift({ id: 'rx_' + Date.now(), doctor, notes, date: localDateKey() });
    persist('gt_rx', state.rx);
    document.getElementById('rxDoctor').value = '';
    document.getElementById('rxNotes').value = '';
    renderCare();
    showToast('Prescription saved.');
  };

  window.deleteRx = function(i) {
    state.rx.splice(i, 1);
    persist('gt_rx', state.rx);
    renderCare();
  };

  window.exportScheduleICS = function() {
    if (!state.meds.length) return showToast('Add medications first.');
    let ics = 'BEGIN:VCALENDAR\nVERSION:2.0\nPRODID:-//GlucoTracx//MedSchedule//EN\n';
    const dStr = localDateKey().replace(/-/g, '');
    state.meds.forEach((m, idx) => {
      ics += `BEGIN:VEVENT\nUID:gt-med-${idx}-${Date.now()}@glucotracx\nDTSTART:${dStr}T080000\nRRULE:FREQ=DAILY\nSUMMARY:${m.name} (${m.dose || ''})\nDESCRIPTION:Schedule: ${m.times || 'Daily'}\nEND:VEVENT\n`;
    });
    ics += 'END:VCALENDAR';
    const blob = new Blob([ics], { type: 'text/calendar' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'GlucoTracx_MedSchedule.ics';
    a.click();
  };

  // ==================== TAB 4: INSIGHTS ====================
  function renderInsights() {
    const lowT = Number(state.settings.low || 70);
    const highT = Number(state.settings.high || 180);
    const cutoff14 = Date.now() - 14 * 86400000;
    const g14 = state.logs.filter(l => l.type === 'glucose' && Number(l.val) > 0 && new Date(l.ts).getTime() >= cutoff14);
    drawGlucoseChart('insightsCanvas', g14, 'No glucose logs in the last 14 days', false);

    const tirBox = document.getElementById('insightsTirSummary');
    if (g14.length) {
      const inR = Math.round((g14.filter(l => l.val >= lowT && l.val <= highT).length / g14.length) * 100);
      const lowP = Math.round((g14.filter(l => l.val < lowT).length / g14.length) * 100);
      const highP = Math.max(0, 100 - inR - lowP);
      tirBox.innerHTML = `<span class="badge badge-green">In Range: ${inR}%</span> <span class="badge badge-crimson">Low: ${lowP}%</span> <span class="badge badge-amber">High: ${highP}%</span>`;
    } else {
      tirBox.textContent = '';
    }

    // Date-Wise Daily Insights + Pre-Meal -> Post-Meal Delta & Multi-Meal Attribution
    const gLogs = state.logs.filter(l => l.type === 'glucose' && Number(l.val) > 0)
      .sort((a, b) => new Date(a.ts) - new Date(b.ts));
    const deltaBox = document.getElementById('insightsMealDeltas');

    const dayGroups = {};
    state.logs.forEach(l => {
      if (l.type !== 'meal' && l.type !== 'glucose') return;
      const dk = localDateKey(l.ts);
      if (!dayGroups[dk]) dayGroups[dk] = { meals: [], glucose: [] };
      if (l.type === 'meal') dayGroups[dk].meals.push(l);
      if (l.type === 'glucose' && Number(l.val) > 0) dayGroups[dk].glucose.push(l);
    });

    const dateKeys = Object.keys(dayGroups).sort().reverse();
    if (!dateKeys.length) {
      deltaBox.innerHTML = '<div class="empty-state">Log meals and glucose readings to see date-wise daily insights and pre→post meal impact.</div>';
      return;
    }

    deltaBox.innerHTML = dateKeys.map(dk => {
      const dg = dayGroups[dk];
      const dayG = dg.glucose.slice().sort((a, b) => new Date(a.ts) - new Date(b.ts));
      const dayM = dg.meals.slice().sort((a, b) => new Date(b.ts) - new Date(a.ts));

      let summaryHtml = '';
      if (dayG.length) {
        const vals = dayG.map(x => Number(x.val));
        const avg = Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
        const minV = Math.min(...vals);
        const maxV = Math.max(...vals);
        const inR = Math.round((vals.filter(v => v >= lowT && v <= highT).length / vals.length) * 100);
        const lows = vals.filter(v => v < lowT).length;
        const highs = vals.filter(v => v > highT).length;
        const totalCarbs = Math.round(dayM.reduce((s, m) => s + Number(m.carbs || 0), 0));
        summaryHtml = `<div class="log-row" style="background:var(--bg);border-color:var(--oat);">
          <div class="log-row-top" style="flex-wrap:wrap;">
            <strong>Daily Summary</strong>
            <span class="badge ${inR >= 70 ? 'badge-green' : 'badge-amber'}">TIR: ${inR}%</span>
          </div>
          <div class="card-sub" style="margin-top:4px;">
            Glucose (${dayG.length}): Min ${fmtGlucose(minV)} • Avg ${fmtGlucose(avg)} • Max ${fmtGlucose(maxV)} ${escHtml(state.settings.unit)}
            ${lows ? ` • <strong style="color:var(--crimson);">${lows} Low</strong>` : ''}
            ${highs ? ` • <strong style="color:var(--amber);">${highs} High</strong>` : ''}
            ${dayM.length ? ` • Total Carbs: ${totalCarbs}g` : ''}
          </div>
        </div>`;
      }

      const mealsHtml = dayM.map(m => {
        const mt = new Date(m.ts).getTime();
        const pre = gLogs.slice().reverse().find(g => { const d = mt - new Date(g.ts).getTime(); return d >= 0 && d <= 90 * 60000; });
        const post = gLogs.find(g => { const d = new Date(g.ts).getTime() - mt; return d >= 60 * 60000 && d <= 210 * 60000; });
        let deltaBadge = '<span class="badge badge-oat">No paired post-meal reading</span>';
        if (pre && post) {
          const diff = Math.round(Number(post.val) - Number(pre.val));
          const sign = diff >= 0 ? '+' : '';
          const cls = diff > 60 ? 'badge-crimson' : (diff > 40 ? 'badge-amber' : 'badge-green');
          deltaBadge = `<span class="badge ${cls}">Delta: ${sign}${diff} mg/dL (${fmtGlucose(pre.val)} → ${fmtGlucose(post.val)})</span>`;
        } else if (post) {
          deltaBadge = `<span class="badge badge-oat">Post-Meal: ${fmtGlucose(post.val)} ${escHtml(state.settings.unit)}</span>`;
        }
        return `<div class="log-row">
          <div class="log-row-top" style="flex-wrap:wrap;">
            <strong>${escHtml(m.slot || 'Meal')} • ${fmtTime(m.ts)}</strong>
            ${deltaBadge}
          </div>
          ${renderMealBulletsHtml(m)}
          <div class="card-sub">Total: ${Math.round(Number(m.carbs || 0))}g carbs${m.cal ? ` • ${Math.round(Number(m.cal))} kcal` : ''}</div>
        </div>`;
      }).join('');

      return `<div class="date-group">
        <div class="date-group-hdr">
          <span>${fmtDateNice(dk)}</span>
          <span class="badge badge-oat">${dayG.length} glucose • ${dayM.length} ${dayM.length === 1 ? 'meal' : 'meals'}</span>
        </div>
        ${summaryHtml}
        ${mealsHtml || '<div class="card-sub" style="padding:4px 6px;">No meals logged on this date.</div>'}
      </div>`;
    }).join('');
  }

  // ==================== TAB 5: REPORTS & DATE-WISE LOG HISTORY ====================
  function getDatesInPdfRange(range) {
    const cutoff = range === 'all' ? 0 : Date.now() - Number(range) * 86400000;
    const set = new Set();
    state.logs.forEach(l => {
      const t = new Date(l.ts || l.date || Date.now()).getTime();
      if (t >= cutoff) set.add(localDateKey(l.ts || l.date));
    });
    return Array.from(set).sort().reverse();
  }

  window.renderPdfDateSelector = function() {
    const rangeEl = document.getElementById('pdfRange');
    const box = document.getElementById('pdfDatesBox');
    const grid = document.getElementById('pdfDatesGrid');
    const lbl = document.getElementById('pdfDatesLabel');
    if (!rangeEl || !box || !grid) return;

    const dates = getDatesInPdfRange(rangeEl.value);
    if (!dates.length) {
      box.style.display = 'none';
      return;
    }
    box.style.display = 'block';
    const selectedCount = dates.filter(d => !pdfExcludedDates.has(d)).length;
    if (lbl) lbl.textContent = `Include Dates in PDF (${selectedCount} of ${dates.length} selected)`;

    grid.innerHTML = dates.map(dk => {
      const checked = !pdfExcludedDates.has(dk);
      return `<label class="pdf-date-chip">
        <input type="checkbox" ${checked ? 'checked' : ''} onchange="togglePdfDate('${escHtml(dk)}', this.checked)" />
        <span>${escHtml(dk)}</span>
      </label>`;
    }).join('');
  };

  window.togglePdfDate = function(dk, isChecked) {
    if (isChecked) pdfExcludedDates.delete(dk);
    else pdfExcludedDates.add(dk);
    window.renderPdfDateSelector();
  };

  window.setAllPdfDates = function(selectAll) {
    const rangeEl = document.getElementById('pdfRange');
    if (!rangeEl) return;
    const dates = getDatesInPdfRange(rangeEl.value);
    dates.forEach(dk => {
      if (selectAll) pdfExcludedDates.delete(dk);
      else pdfExcludedDates.add(dk);
    });
    window.renderPdfDateSelector();
  };

  window.triggerPDFDownload = function() {
    const range = document.getElementById('pdfRange').value;
    if (typeof window.gtGeneratePDFReport !== 'function') return showToast('PDF module not loaded.');
    const dates = getDatesInPdfRange(range);
    const selectedDates = dates.filter(dk => !pdfExcludedDates.has(dk));
    if (dates.length && !selectedDates.length) {
      return showToast('Select at least one date to export.');
    }
    window.gtGeneratePDFReport(state.logs, state.meds, state.labs, state.settings, range, dates.length ? selectedDates : null);
    showToast('PDF Clinical Report downloaded!');
  };

  window.renderLogHistory = function() {
    const filterType = document.getElementById('historyFilter').value;
    const q = (document.getElementById('historySearch').value || '').trim().toLowerCase();
    const box = document.getElementById('dateWiseHistoryContainer');

    let list = state.logs.slice().sort((a, b) => new Date(b.ts) - new Date(a.ts));
    if (filterType !== 'all') list = list.filter(l => l.type === filterType);
    if (q) {
      list = list.filter(l => JSON.stringify(l).toLowerCase().includes(q));
    }

    if (!list.length) {
      box.innerHTML = '<div class="empty-state">No matching logs found.</div>';
      return;
    }

    // Group date-wise
    const groups = {};
    list.forEach(l => {
      const dk = localDateKey(l.ts);
      if (!groups[dk]) groups[dk] = [];
      groups[dk].push(l);
    });

    const lowT = Number(state.settings.low || 70);
    const highT = Number(state.settings.high || 180);

    box.innerHTML = Object.keys(groups).sort().reverse().map(dk => {
      const dayItems = groups[dk];
      const rowsHtml = dayItems.map(l => {
        let body = '';
        if (l.type === 'glucose') {
          const v = Number(l.val);
          const cls = v < lowT ? 'badge-crimson' : (v > highT ? 'badge-amber' : 'badge-green');
          body = `<div class="log-row-top">
            <div><span class="badge ${cls}">${fmtGlucose(v)} ${escHtml(state.settings.unit)}</span> <strong>${escHtml(l.context || 'Glucose')}</strong></div>
            <span class="card-sub">${fmtTime(l.ts)}</span>
          </div>`;
        } else if (l.type === 'meal') {
          const tier = window.gtCarbTier(l.carbs);
          body = `<div class="log-row-top">
            <div><span class="badge ${tier.cls}">MEAL • ${Math.round(Number(l.carbs || 0))}g C</span> <strong>${escHtml(l.slot || '')}</strong></div>
            <span class="card-sub">${fmtTime(l.ts)}</span>
          </div>
          ${renderMealBulletsHtml(l)}`;
        } else if (l.type === 'med') {
          body = `<div class="log-row-top">
            <div><span class="badge badge-oat">MED/INS</span> <strong>${escHtml(l.medName || l.name || 'Med')}</strong> (${escHtml(l.dose || '')})</div>
            <span class="card-sub">${fmtTime(l.ts)}</span>
          </div>
          ${l.site ? `<div class="card-sub">Site: ${escHtml(l.site)}</div>` : ''}`;
        } else {
          body = `<div class="log-row-top">
            <div><span class="badge badge-oat">VITALS</span> ${l.bp ? 'BP ' + escHtml(l.bp) : ''} ${l.weight ? '• ' + escHtml(l.weight) + 'kg' : ''} ${l.pulse ? '• HR ' + escHtml(l.pulse) : ''}</div>
            <span class="card-sub">${fmtTime(l.ts)}</span>
          </div>`;
        }

        const tagsHtml = Array.isArray(l.tags) && l.tags.length
          ? `<div style="margin-top:5px;">${l.tags.map(t => `<span class="badge badge-oat" style="margin-right:4px;">${escHtml(t)}</span>`).join('')}</div>` : '';
        const notesHtml = l.notes ? `<div class="card-sub" style="margin-top:4px;">${escHtml(l.notes)}</div>` : '';

        return `<div class="log-row">
          ${body}${tagsHtml}${notesHtml}
          <div style="display:flex;justify-content:flex-end;gap:6px;margin-top:6px;">
            <button class="btn btn-soft btn-sm" style="padding:3px 9px;font-size:11px;" onclick="editLogEntry('${escHtml(l.id)}')">Edit</button>
            <button class="btn btn-outline btn-sm" style="padding:3px 8px;font-size:11px;" onclick="deleteLogEntry('${escHtml(l.id)}')">Delete</button>
          </div>
        </div>`;
      }).join('');

      return `<div class="date-group">
        <div class="date-group-hdr">
          <span>${fmtDateNice(dk)}</span>
          <span class="badge badge-oat">${dayItems.length} ${dayItems.length === 1 ? 'log' : 'logs'}</span>
        </div>
        ${rowsHtml}
      </div>`;
    }).join('');
  };

  window.deleteLogEntry = function(id) {
    if (!confirm('Delete this log entry?')) return;
    state.logs = state.logs.filter(l => l.id !== id);
    persist('gt_logs', state.logs);
    renderPdfDateSelector();
    renderLogHistory();
    applyTheme(state.settings.theme, false);
  renderToday();
    showToast('Log deleted.');
  };

  // ==================== PUSH NOTIFICATIONS & PERSISTENT 20-MIN RESCUE TIMER ====================
  function postToSW(msg) {
    if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
      navigator.serviceWorker.controller.postMessage(msg);
    } else if ('serviceWorker' in navigator) {
      navigator.serviceWorker.ready.then(reg => {
        if (reg && reg.active) reg.active.postMessage(msg);
      }).catch(() => {});
    }
  }

  function sendAppNotification(title, body, tag, hash) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.ready.then(reg => {
        if (reg && reg.showNotification) {
          reg.showNotification(title, {
            body,
            icon: './icon-192.png?v=2',
            badge: './icon-192.png?v=2',
            tag: tag || 'glucotracx-alert',
            vibrate: [200, 100, 200, 100, 300],
            requireInteraction: true,
            data: { hash: hash || '' }
          });
        } else {
          new Notification(title, { body, icon: './icon-192.png?v=2', tag });
        }
      }).catch(() => {
        try { new Notification(title, { body, icon: './icon-192.png?v=2', tag }); } catch (_) {}
      });
    } else {
      try { new Notification(title, { body, icon: './icon-192.png?v=2', tag }); } catch (_) {}
    }
  }

  window.requestNotifPermission = async function() {
    if (!('Notification' in window)) {
      showToast('Push notifications are not supported in this browser.');
      return false;
    }
    try {
      const perm = await Notification.requestPermission();
      updateNotifPermUI();
      if (perm === 'granted') {
        showToast('🔔 Push notifications enabled!');
        return true;
      } else {
        showToast('Notification permission denied. Enable it in browser/site settings.');
        return false;
      }
    } catch (e) {
      return false;
    }
  };

  window.sendTestNotification = async function() {
    if (!('Notification' in window)) return showToast('Notifications not supported.');
    if (Notification.permission !== 'granted') {
      const ok = await window.requestNotifPermission();
      if (!ok) return;
    }
    sendAppNotification('GlucoTracx Test Alert', 'Push notifications are working for your 20-Min Rescue Timer & Med Reminders.', 'gt-test', '');
    showToast('Test notification sent!');
  };

  function updateNotifPermUI() {
    const badge = document.getElementById('notifPermBadge');
    if (!badge) return;
    if (!('Notification' in window)) {
      badge.textContent = 'Unsupported';
      badge.className = 'badge badge-amber';
    } else if (Notification.permission === 'granted') {
      badge.textContent = 'Enabled';
      badge.className = 'badge badge-green';
    } else if (Notification.permission === 'denied') {
      badge.textContent = 'Blocked';
      badge.className = 'badge badge-crimson';
    } else {
      badge.textContent = 'Not Enabled';
      badge.className = 'badge badge-amber';
    }
  }

  function getRescueEndTs() {
    const raw = Number(localStorage.getItem('gt_rescue_end_ts') || 0);
    return isNaN(raw) ? 0 : raw;
  }

  function getRescuePausedSec() {
    const raw = localStorage.getItem('gt_rescue_paused_sec');
    if (raw == null || raw === '') return 1200;
    const n = Number(raw);
    return isNaN(n) ? 1200 : Math.max(0, Math.min(1200, n));
  }

  function updateTimerDisplay() {
    const endTs = getRescueEndTs();
    const isRunning = endTs > 0;
    const remaining = isRunning ? Math.max(0, Math.ceil((endTs - Date.now()) / 1000)) : getRescuePausedSec();
    timerSeconds = remaining;

    const mins = Math.floor(remaining / 60);
    const secs = remaining % 60;
    const formatted = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

    const digitsEl = document.getElementById('rescueTimerDigits');
    const barEl = document.getElementById('rescueTimerBar');
    const btnEl = document.getElementById('timerStartBtn');
    const headerPill = document.getElementById('timerHeaderPill');

    if (digitsEl) digitsEl.textContent = formatted;
    if (barEl) barEl.style.width = `${(remaining / 1200) * 100}%`;
    if (btnEl) {
      btnEl.textContent = isRunning ? 'Pause Timer' : (remaining < 1200 && remaining > 0 ? 'Resume Timer' : 'Start 20m Timer');
    }
    if (headerPill) {
      if (isRunning && remaining > 0) {
        headerPill.textContent = `🚨 ${formatted}`;
        headerPill.classList.add('active');
      } else {
        headerPill.classList.remove('active');
      }
    }

    if (isRunning && remaining <= 0) {
      finishRescueTimer();
    }
  }

  function finishRescueTimer() {
    clearInterval(timerInterval);
    timerInterval = null;
    localStorage.removeItem('gt_rescue_end_ts');
    localStorage.setItem('gt_rescue_paused_sec', '0');
    postToSW({ type: 'CANCEL_RESCUE_TIMER' });
    updateTimerDisplay();
    sendAppNotification(
      '⏰ 20-Min Rescue Timer Up!',
      '20 minutes have passed. Re-check your blood glucose reading now.',
      'gt-rescue-timer',
      '#rescue'
    );
    showToast('⏰ 20 minutes complete — re-check your glucose now!');
  }

  function ensureTimerTicker() {
    if (timerInterval) return;
    timerInterval = setInterval(() => {
      if (getRescueEndTs() > 0) {
        updateTimerDisplay();
      } else {
        clearInterval(timerInterval);
        timerInterval = null;
      }
    }, 1000);
  }

  window.toggleRescueTimer = async function() {
    const endTs = getRescueEndTs();
    if (endTs > 0) {
      const rem = Math.max(0, Math.ceil((endTs - Date.now()) / 1000));
      localStorage.removeItem('gt_rescue_end_ts');
      localStorage.setItem('gt_rescue_paused_sec', String(rem));
      clearInterval(timerInterval);
      timerInterval = null;
      postToSW({ type: 'CANCEL_RESCUE_TIMER' });
      updateTimerDisplay();
    } else {
      if ('Notification' in window && Notification.permission === 'default') {
        await window.requestNotifPermission();
      }
      let rem = getRescuePausedSec();
      if (rem <= 0) rem = 1200;
      const newEndTs = Date.now() + rem * 1000;
      localStorage.setItem('gt_rescue_end_ts', String(newEndTs));
      localStorage.removeItem('gt_rescue_paused_sec');
      postToSW({ type: 'SCHEDULE_RESCUE_TIMER', endTs: newEndTs });
      ensureTimerTicker();
      updateTimerDisplay();
      showToast('⏱️ 20-min Rescue Timer running in background.');
    }
  };

  window.resetRescueTimer = function() {
    clearInterval(timerInterval);
    timerInterval = null;
    localStorage.removeItem('gt_rescue_end_ts');
    localStorage.setItem('gt_rescue_paused_sec', '1200');
    postToSW({ type: 'CANCEL_RESCUE_TIMER' });
    updateTimerDisplay();
  };

  // ==================== MEDICATION PUSH REMINDER SCHEDULER ====================
  function getMedReminderTimes(m) {
    if (Array.isArray(m.reminderTimes) && m.reminderTimes.length) return m.reminderTimes;
    const txt = String(m.times || '');
    const found = [];
    const reTime = /(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/gi;
    let match;
    while ((match = reTime.exec(txt)) !== null) {
      let hr = parseInt(match[1], 10);
      const min = match[2] ? parseInt(match[2], 10) : 0;
      const ampm = (match[3] || '').toLowerCase();
      if (!ampm && !match[2]) continue;
      if (ampm === 'pm' && hr < 12) hr += 12;
      if (ampm === 'am' && hr === 12) hr = 0;
      if (hr >= 0 && hr <= 23 && min >= 0 && min <= 59) {
        const hhmm = `${String(hr).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
        if (!found.includes(hhmm)) found.push(hhmm);
      }
    }
    if (found.length) return found;
    if (/breakfast/i.test(txt)) found.push('08:30');
    if (/after lunch/i.test(txt)) found.push('14:00');
    else if (/lunch/i.test(txt)) found.push('13:30');
    if (/dinner/i.test(txt)) found.push('20:30');
    if (/bedtime|night/i.test(txt)) found.push('22:00');
    return found;
  }

  function isMedDueToday(m) {
    const interval = Number(m.intervalDays || (/alternate/i.test(m.times || '') ? 2 : (/15\s*day/i.test(m.times || '') ? 15 : 1)));
    if (interval <= 1) return true;
    const anchor = new Date(2026, 11, 21);
    const now = new Date();
    const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const diffDays = Math.floor((todayMidnight - anchor) / 86400000);
    return diffDays >= 0 && (diffDays % interval === 0);
  }

  function checkMedicationReminders() {
    if (state.settings.medReminders === false) return;
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    if (!state.meds.length) return;

    const now = new Date();
    const todayKey = localDateKey(now);
    const nowMins = now.getHours() * 60 + now.getMinutes();
    const notified = safeParse('gt_notified_meds', {});
    let changed = false;

    state.meds.forEach(m => {
      if (!isMedDueToday(m)) return;
      const times = getMedReminderTimes(m);
      times.forEach(hhmm => {
        const parts = hhmm.split(':');
        if (parts.length !== 2) return;
        const schedMins = parseInt(parts[0], 10) * 60 + parseInt(parts[1], 10);
        const diff = nowMins - schedMins;
        const notifKey = `${m.id}_${todayKey}_${hhmm}`;
        if (diff >= 0 && diff <= 5 && !notified[notifKey]) {
          notified[notifKey] = Date.now();
          changed = true;
          sendAppNotification(
            `💊 Medication Due: ${m.name}`,
            `Dose: ${m.dose || 'As prescribed'} (${hhmm}) • Tap to log`,
            `gt-med-${m.id}-${hhmm}`,
            '#track-med'
          );
        }
      });
    });

    if (changed) {
      const cutoff = Date.now() - 7 * 86400000;
      Object.keys(notified).forEach(k => { if (notified[k] < cutoff) delete notified[k]; });
      persist('gt_notified_meds', notified);
    }
  }

  window.toggleMedReminders = function(checked) {
    state.settings.medReminders = !!checked;
    persist('gt_set', state.settings);
    if (checked && 'Notification' in window && Notification.permission === 'default') {
      window.requestNotifPermission();
    }
    showToast(checked ? 'Medication reminders enabled.' : 'Medication reminders paused.');
  };

  window.updateMedReminderTimes = function(idx, val) {
    const m = state.meds[idx];
    if (!m) return;
    const parsed = String(val || '').split(',').map(s => s.trim()).filter(s => /^\d{1,2}:\d{2}$/.test(s)).map(s => s.padStart(5, '0'));
    m.reminderTimes = parsed;
    persist('gt_meds', state.meds);
    showToast(`Updated reminder times for ${m.name}`);
  };

  function renderMedReminderTimesSettings() {
    updateNotifPermUI();
    const cb = document.getElementById('setMedReminders');
    if (cb) cb.checked = state.settings.medReminders !== false;
    const box = document.getElementById('medReminderTimesList');
    if (!box) return;
    if (!state.meds.length) {
      box.innerHTML = '<div class="card-sub">No active medications yet. Add them in the Care tab.</div>';
      return;
    }
    box.innerHTML = state.meds.map((m, i) => {
      const tStr = getMedReminderTimes(m).join(', ');
      const freqNote = m.intervalDays > 1 ? ` (Every ${m.intervalDays} days)` : ' (Daily)';
      return `<div class="form-group" style="margin-bottom:10px;">
        <label>${escHtml(m.name)}${escHtml(freqNote)} — 24h Times (HH:MM)</label>
        <input type="text" value="${escHtml(tStr)}" placeholder="e.g. 08:30, 13:30, 20:30" onchange="updateMedReminderTimes(${i}, this.value)" />
      </div>`;
    }).join('');
  }

  // ==================== SIDEBAR VIEW 2: GLUCOSE ARCHIVE ====================
  window.setArchiveRange = function(days, btn) {
    archiveRange = days;
    document.querySelectorAll('[data-arch]').forEach(b => b.classList.remove('active'));
    if (btn) btn.classList.add('active');
    renderArchive();
  };

  function renderArchive() {
    const cutoff = archiveRange === 'all' ? 0 : Date.now() - Number(archiveRange) * 86400000;
    const gList = state.logs.filter(l => l.type === 'glucose' && Number(l.val) > 0 && new Date(l.ts).getTime() >= cutoff);
    drawGlucoseChart('archiveCanvas', gList, 'No archived glucose readings in this range', false);

    // Collapsible date-wise summaries
    const groups = {};
    state.logs.filter(l => new Date(l.ts).getTime() >= cutoff).forEach(l => {
      const dk = localDateKey(l.ts);
      if (!groups[dk]) groups[dk] = [];
      groups[dk].push(l);
    });
    const box = document.getElementById('archiveDailySummaries');
    const keys = Object.keys(groups).sort().reverse();
    if (!keys.length) {
      box.innerHTML = '<div class="empty-state">No archived days yet.</div>';
      return;
    }
    box.innerHTML = keys.map(dk => {
      const dayG = groups[dk].filter(l => l.type === 'glucose' && Number(l.val) > 0);
      const dayM = groups[dk].filter(l => l.type === 'meal');
      const avg = dayG.length ? Math.round(dayG.reduce((s, x) => s + Number(x.val), 0) / dayG.length) : null;
      const minV = dayG.length ? Math.min(...dayG.map(x => Number(x.val))) : null;
      const maxV = dayG.length ? Math.max(...dayG.map(x => Number(x.val))) : null;
      return `<details class="acc">
        <summary>${fmtDateNice(dk)} <span class="badge badge-oat">${avg ? 'Avg ' + fmtGlucose(avg) : dayM.length + ' meals'}</span></summary>
        <div class="acc-body">
          ${dayG.length ? `<div class="card-sub" style="margin-bottom:8px;">Glucose (${dayG.length}): Min ${fmtGlucose(minV)} • Avg ${fmtGlucose(avg)} • Max ${fmtGlucose(maxV)} ${escHtml(state.settings.unit)}</div>` : ''}
          ${dayM.map(m => `<div style="margin-bottom:8px;"><strong>${escHtml(m.slot || 'Meal')} (${fmtTime(m.ts)}):</strong>${renderMealBulletsHtml(m)}</div>`).join('')}
        </div>
      </details>`;
    }).join('');
  }

  // ==================== SIDEBAR VIEW 3: LAB REPORTS ====================
  function renderLabs() {
    const dEl = document.getElementById('labDate');
    if (dEl && !dEl.value) dEl.value = localDateKey();
    const box = document.getElementById('labsListContainer');
    if (!state.labs.length) {
      box.innerHTML = '<div class="empty-state">No lab reports stored yet. Add your HbA1c, KFT, Lipid Profile, or TSH above.</div>';
      return;
    }
    box.innerHTML = state.labs.map((lb, i) => {
      const cls = lb.status === 'High' || lb.status === 'Low' ? 'badge-crimson' : (lb.status === 'Borderline' ? 'badge-amber' : 'badge-green');
      return `<div class="log-row">
        <div class="log-row-top">
          <strong>${escHtml(lb.name)}</strong>
          <span class="badge ${cls}">${escHtml(lb.val)} ${escHtml(lb.unit || '')} • ${escHtml(lb.status || 'Normal')}</span>
        </div>
        <div class="log-row-top" style="margin-top:4px;">
          <span class="card-sub">${escHtml((lb.date || '').slice(0, 10))}</span>
          <button class="btn btn-outline btn-sm" style="padding:2px 8px;font-size:11px;" onclick="deleteLab(${i})">Delete</button>
        </div>
      </div>`;
    }).join('');
  }

  window.saveLabResult = function() {
    const name = document.getElementById('labName').value.trim();
    const val = document.getElementById('labVal').value.trim();
    if (!name || !val) return showToast('Enter biomarker name and value.');
    state.labs.unshift({
      id: 'lb_' + Date.now(),
      name,
      val,
      unit: document.getElementById('labUnit').value.trim(),
      date: document.getElementById('labDate').value || localDateKey(),
      status: document.getElementById('labStatus').value
    });
    persist('gt_labs', state.labs);
    ['labName', 'labVal', 'labUnit'].forEach(id => document.getElementById(id).value = '');
    renderLabs();
    showToast('Lab biomarker saved.');
  };

  window.deleteLab = function(i) {
    if (!confirm('Delete this lab result?')) return;
    state.labs.splice(i, 1);
    persist('gt_labs', state.labs);
    renderLabs();
  };

  // ==================== SIDEBAR VIEW 4: FOOD DATABASE & SCANNER ====================
  window.renderFoodDatabaseList = function() {
    const q = (document.getElementById('foodDbSearch').value || '').trim().toLowerCase();
    const filtered = state.foods.filter(f => (f.name || '').toLowerCase().includes(q));
    document.getElementById('foodDbCount').textContent = state.foods.length;
    const box = document.getElementById('foodDbList');
    if (!filtered.length) {
      box.innerHTML = '<div class="empty-state">No foods match your filter.</div>';
      return;
    }
    box.innerHTML = filtered.slice(0, 150).map(f => {
      const tier = window.gtCarbTier(f.carbs);
      return `<div class="plate-item">
        <div class="plate-item-info">
          <div class="plate-item-title">${escHtml(f.name)}</div>
          <div class="plate-item-macros">${escHtml(f.serving || '1 serving')} • ${f.carbs || 0}g C • ${f.cal || 0} kcal • ${f.pro || 0}g P</div>
        </div>
        <span class="badge ${tier.cls}">${tier.label}</span>
        <button class="btn btn-outline btn-sm" onclick="deleteFoodFromDb('${escHtml(f.id)}')">Delete</button>
      </div>`;
    }).join('');
  };

  window.addCustomFoodItem = function() {
    const name = document.getElementById('cfName').value.trim();
    if (!name) return showToast('Enter a food name.');
    state.foods.unshift({
      id: 'cf_' + Date.now(),
      name,
      serving: document.getElementById('cfServing').value.trim() || '1 serving',
      carbs: parseFloat(document.getElementById('cfCarbs').value) || 0,
      cal: parseFloat(document.getElementById('cfCal').value) || 0,
      pro: parseFloat(document.getElementById('cfPro').value) || 0,
      fat: parseFloat(document.getElementById('cfFat').value) || 0,
      fib: 0
    });
    persist('gt_foods', state.foods);
    ['cfName', 'cfServing', 'cfCarbs', 'cfCal', 'cfPro', 'cfFat'].forEach(id => document.getElementById(id).value = '');
    renderFoodDatabaseList();
    showToast('Food saved to offline database.');
  };

  window.deleteFoodFromDb = function(id) {
    if (!confirm('Permanently delete this food item from your database?')) return;
    const deleted = getDeletedFoodIds();
    deleted.add(id);
    persist('gt_deleted_foods', Array.from(deleted));
    state.foods = state.foods.filter(f => f.id !== id);
    persist('gt_foods', state.foods);
    renderFoodDatabaseList();
    showToast('Food removed.');
  };

  window.handleNutritionLabelScan = async function(ev) {
    const file = ev.target.files[0];
    const msg = document.getElementById('scanStatusMsg');
    if (!file) return;
    if (!state.settings.apiKey || !navigator.onLine) {
      msg.textContent = 'Add a Gemini API key in Settings (and be online) for automatic Vision extraction, or enter values manually below.';
      return;
    }
    msg.textContent = 'Reading nutrition label...';
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const b64 = reader.result.split(',')[1];
        const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(state.settings.apiKey)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{
              parts: [
                { text: 'Extract nutrition facts from this image/PDF as strict JSON with keys: name, serving, cal, carbs, pro, fat (numbers for macros). No markdown.' },
                { inline_data: { mime_type: file.type || 'image/jpeg', data: b64 } }
              ]
            }]
          })
        });
        const data = await resp.json();
        const txt = (data.candidates?.[0]?.content?.parts?.[0]?.text || '').replace(/```json|```/g, '').trim();
        const parsed = JSON.parse(txt);
        document.getElementById('cfName').value = parsed.name || '';
        document.getElementById('cfServing').value = parsed.serving || '1 serving';
        document.getElementById('cfCal').value = parsed.cal || 0;
        document.getElementById('cfCarbs').value = parsed.carbs || 0;
        document.getElementById('cfPro').value = parsed.pro || 0;
        document.getElementById('cfFat').value = parsed.fat || 0;
        msg.textContent = 'Extracted! Review the pre-filled fields below and tap Save.';
      } catch (e) {
        msg.textContent = 'Could not auto-read label. Please fill fields manually below.';
      }
    };
    reader.readAsDataURL(file);
  };

  // ==================== SIDEBAR VIEW 5: CLINIC MODE ====================
  function renderClinicMode() {
    const lowT = Number(state.settings.low || 70);
    const highT = Number(state.settings.high || 180);
    const gAll = state.logs.filter(l => l.type === 'glucose' && Number(l.val) > 0);
    const statsFor = days => {
      const cut = Date.now() - days * 86400000;
      const arr = gAll.filter(l => new Date(l.ts).getTime() >= cut);
      if (!arr.length) return { avg: '--', a1c: '--', tir: '--', n: 0 };
      const avg = arr.reduce((s, x) => s + Number(x.val), 0) / arr.length;
      const tir = Math.round((arr.filter(x => x.val >= lowT && x.val <= highT).length / arr.length) * 100);
      return { avg: fmtGlucose(avg), a1c: ((avg + 46.7) / 28.7).toFixed(1) + '%', tir: tir + '%', n: arr.length };
    };
    const s14 = statsFor(14), s30 = statsFor(30), s90 = statsFor(90);
    const latestA1c = state.labs.find(l => (l.name || '').toLowerCase().includes('hba1c'));

    document.getElementById('clinicModeBody').innerHTML = `
      <div class="card">
        <h3 class="card-title" style="margin-bottom:10px;">Glycemic Summary (${escHtml(state.settings.unit)})</h3>
        <table class="data-table">
          <thead><tr><th>Window</th><th>Avg</th><th>Est. HbA1c</th><th>TIR (${lowT}-${highT})</th><th>Readings</th></tr></thead>
          <tbody>
            <tr><td><strong>14 Days</strong></td><td>${s14.avg}</td><td>${s14.a1c}</td><td>${s14.tir}</td><td>${s14.n}</td></tr>
            <tr><td><strong>30 Days</strong></td><td>${s30.avg}</td><td>${s30.a1c}</td><td>${s30.tir}</td><td>${s30.n}</td></tr>
            <tr><td><strong>90 Days</strong></td><td>${s90.avg}</td><td>${s90.a1c}</td><td>${s90.tir}</td><td>${s90.n}</td></tr>
          </tbody>
        </table>
        <div class="card-sub" style="margin-top:8px;">Latest Lab HbA1c: <strong>${latestA1c ? escHtml(latestA1c.val + (latestA1c.unit || '%') + ' (' + (latestA1c.date || '').slice(0, 10) + ')') : 'Not recorded'}</strong></div>
      </div>
      <div class="card">
        <h3 class="card-title" style="margin-bottom:8px;">Active Regimen</h3>
        ${state.meds.length ? `<ul class="meal-bullets">${state.meds.map(m => `<li><strong>${escHtml(m.name)}</strong> — ${escHtml(m.dose || '-')} (${escHtml(m.times || 'Daily')})</li>`).join('')}</ul>` : '<div class="empty-state">No active medications listed.</div>'}
      </div>`;
  }

  // ==================== SIDEBAR VIEW 6: BACKUP, RESTORE & SAFE RESET ====================
  window.exportJSONBackup = function() {
    const payload = {
      app: 'GlucoTracx',
      version: '2.5',
      exportedAt: new Date().toISOString(),
      gt_logs: state.logs,
      gt_meds: state.meds,
      meds: state.meds,
      gt_labs: state.labs,
      gt_rx: state.rx,
      gt_combos: state.combos,
      gt_foods: state.foods,
      gt_set: state.settings
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `GlucoTracx_Backup_${localDateKey()}.json`;
    a.click();
    showToast('JSON Backup downloaded.');
  };

  window.exportCSVLogs = function() {
    const rows = [['Date', 'Time', 'Type', 'Reading', 'Meal/Items', 'Carbs', 'Med/Dose', 'Site', 'Notes']];
    state.logs.forEach(l => {
      const mealItems = l.type === 'meal' && typeof window.gtExtractMealItems === 'function' ? window.gtExtractMealItems(l) : [];
      const mealTxt = mealItems.length ? mealItems.map(i => i.qty && Number(i.qty) !== 1 ? `${i.name} (${i.qty}x)` : i.name).join('; ') : (l.mealName || '');
      rows.push([
        localDateKey(l.ts), fmtTime(l.ts), l.type || '', l.val || '',
        mealTxt, l.carbs || '', `${l.medName || ''} ${l.dose || ''}`.trim(), l.site || '', l.notes || ''
      ]);
    });
    const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `GlucoTracx_Logs_${localDateKey()}.csv`;
    a.click();
    showToast('CSV exported.');
  };

  window.importJSONBackup = function(ev) {
    const file = ev.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const d = JSON.parse(reader.result);
        const logs = d.gt_logs || d.logs || d.entries || d.history || (d.data && d.data.logs) || [];
        const meds = d.gt_meds || d.gt_regimen || d.meds || d.medications || d.regimen || d.activeMeds || d.medList || (d.data && (d.data.gt_meds || d.data.meds || d.data.regimen)) || [];
        const labs = d.gt_labs || d.labs || d.labReports || (d.data && d.data.labs) || [];
        const rx = d.gt_rx || d.rx || d.prescriptions || [];
        const combos = d.gt_combos || d.combos || [];
        const rawFoods = d.gt_foods || d.foods || d.customFoods || [];
        const rawSet = d.gt_set || d.settings || null;
        if (Array.isArray(logs)) { state.logs = logs.map(normalizeLog).filter(Boolean); persist('gt_logs', state.logs); }
        if (Array.isArray(meds)) { state.meds = meds.map(normalizeMed).filter(Boolean); persist('gt_meds', state.meds); }
        if (Array.isArray(labs)) { state.labs = labs; persist('gt_labs', state.labs); }
        if (Array.isArray(rx)) { state.rx = rx; persist('gt_rx', state.rx); }
        if (Array.isArray(combos)) { state.combos = combos; persist('gt_combos', state.combos); }
        state.foods = mergeDefaultFoods(Array.isArray(rawFoods) ? rawFoods : []);
        persist('gt_foods', state.foods);
        if (rawSet) { state.settings = Object.assign({}, DEFAULT_SETTINGS, rawSet); persist('gt_set', state.settings); applyTheme(state.settings.theme, false); }
        showToast('Backup restored successfully!');
        switchTab('today');
      } catch (e) {
        showToast('Invalid JSON backup file.');
      }
    };
    reader.readAsText(file);
  };

  window.openResetModal = function() {
    document.getElementById('resetConfirmInput').value = '';
    document.getElementById('resetModal').classList.add('open');
  };
  window.closeResetModal = function() {
    document.getElementById('resetModal').classList.remove('open');
  };
  window.executeSafeReset = function() {
    if (document.getElementById('resetConfirmInput').value.trim() !== 'RESET') {
      return showToast('Please type RESET in capitals to confirm.');
    }
    state.logs = [];
    state.meds = [];
    state.labs = [];
    state.rx = [];
    state.combos = [];
    state.settings = Object.assign({}, DEFAULT_SETTINGS);
    persist('gt_logs', state.logs);
    persist('gt_meds', state.meds);
    persist('gt_labs', state.labs);
    persist('gt_rx', state.rx);
    persist('gt_combos', state.combos);
    persist('gt_set', state.settings);
    try { localStorage.setItem('gt_was_reset', '1'); } catch (_) {}
    // Keep gt_foods intact!
    applyTheme(state.settings.theme, false);
    closeResetModal();
    showToast('Personal data erased. Offline food DB preserved.');
    switchTab('today');
  };

  // ==================== SIDEBAR VIEW 7: SETTINGS ====================
  function populateSettingsForm() {
    document.getElementById('setLow').value = state.settings.low || 70;
    document.getElementById('setHigh').value = state.settings.high || 180;
    document.getElementById('setUnit').value = state.settings.unit || 'mg/dL';
    const thEl = document.getElementById('setTheme'); if (thEl) thEl.value = state.settings.theme || 'light';
    document.getElementById('setDayMode').value = state.settings.dayMode || '';
    document.getElementById('setApiKey').value = state.settings.apiKey || '';
    renderMedReminderTimesSettings();
  }

  window.saveSettingsForm = function() {
    state.settings.low = Number(document.getElementById('setLow').value) || 70;
    state.settings.high = Number(document.getElementById('setHigh').value) || 180;
    state.settings.unit = document.getElementById('setUnit').value || 'mg/dL';
    const thEl = document.getElementById('setTheme'); if (thEl) state.settings.theme = thEl.value || 'light';
    applyTheme(state.settings.theme, false);
    state.settings.dayMode = document.getElementById('setDayMode').value || '';
    state.settings.apiKey = document.getElementById('setApiKey').value.trim();
    persist('gt_set', state.settings);
    showToast('Settings saved.');
    switchTab('today');
  };

  window.loadSampleDemoData = function() {
    if (state.logs.length && !confirm('You already have personal logs saved. Append sample entries for testing?')) return;
    const now = Date.now();
    const samples = [
      { id: 's1_' + now, type: 'glucose', val: 108, context: 'Fasting', tags: [], ts: new Date(now - 6 * 3600000).toISOString() },
      { id: 's2_' + now, type: 'meal', slot: 'Breakfast', items: [{ name: 'Poha (Kanda / Veg)', qty: 1, carbs: 35, cal: 210 }, { name: 'Boiled Egg (Whole)', qty: 2, carbs: 0.6, cal: 78 }], carbs: 36.2, cal: 366, ts: new Date(now - 5 * 3600000).toISOString() },
      { id: 's3_' + now, type: 'glucose', val: 146, context: 'Post-Meal (2h)', tags: [], ts: new Date(now - 3 * 3600000).toISOString() },
      { id: 's4_' + now, type: 'glucose', val: 64, context: 'Random', tags: ['Exercise'], notes: 'Felt slightly shaky after walk', ts: new Date(now - 15 * 60000).toISOString() },
      { id: 's5_' + now, type: 'glucose', val: 122, context: 'Fasting', tags: [], ts: new Date(now - 28 * 3600000).toISOString() }
    ];
    state.logs.push(...samples);
    persist('gt_logs', state.logs);
    showToast('Sample data loaded.');
    switchTab('today');
  };

  function updateOnlineBadge() {
    const b = document.getElementById('onlineStatusBadge');
    if (!b) return;
    if (navigator.onLine) {
      b.textContent = 'Online';
      b.className = 'badge badge-green';
    } else {
      b.textContent = 'Offline';
      b.className = 'badge badge-amber';
    }
  }

  // ==================== BOOT ====================
  window.addEventListener('online', updateOnlineBadge);
  window.addEventListener('offline', updateOnlineBadge);
  window.addEventListener('resize', () => {
    if (activeDrawerView === 'archive') renderArchive();
    else if (currentTab === 'today') renderToday();
    else if (currentTab === 'insights') renderInsights();
  });

  function handleNavHash(hash) {
    if (hash === '#rescue') openDrawerView('rescue');
    else if (hash === '#track-med') quickTrack('med');
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
    navigator.serviceWorker.addEventListener('message', ev => {
      if (ev.data && ev.data.type === 'NAVIGATE_HASH') handleNavHash(ev.data.hash);
    });
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      updateTimerDisplay();
      checkMedicationReminders();
    }
  });

  renderToday();
  if (getRescueEndTs() > 0) ensureTimerTicker();
  updateTimerDisplay();
  updateOnlineBadge();
  checkMedicationReminders();
  setInterval(checkMedicationReminders, 30000);
  if (window.location.hash) handleNavHash(window.location.hash);
})();
