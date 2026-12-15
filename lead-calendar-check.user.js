// ==UserScript==
// @name         Amos Lead Calendar Check
// @namespace    amos-exteriors-lead-table
// @version      1.18.10
// @updateURL    https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/lead-calendar-check.user.js
// @downloadURL  https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/lead-calendar-check.user.js
// @description  Syncs a Lead Table week tab with the sales reps' AccuLynx calendars (fully automatic), then shows exactly what it changed and what it left for you.
// @author       Andrew Thomas (Mars 2) with Claude
// @match        https://docs.google.com/spreadsheets/d/*
// @match        https://my.acculynx.com/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addValueChangeListener
// @grant        GM_removeValueChangeListener
// @grant        GM_setClipboard
// @connect      my.acculynx.com
// @connect      script.google.com
// @connect      script.googleusercontent.com
// @run-at       document-idle
// @noframes
// ==/UserScript==

/*
  HOW IT WORKS (short version)
  1. Be logged in to AccuLynx in this Chrome. (If the script ever says it cannot reach AccuLynx, open
     https://my.acculynx.com/calendar in another tab and run again - it will use that tab instead.)
  2. Open the Lead Table in Google Sheets. A blue "Lead check" button appears bottom-right.
  3. Click it, type the dates (for example 11/9-11/15, or leave blank for the week tab that is open),
     and press RUN. Do not click anything in the sheet while it runs.
  4. It reads the week tab + the AccuLynx calendars, applies the fixes listed below, re-reads the
     sheet to verify, and shows a report. "Copy report" puts the report on your clipboard.
  5. "Undo last run" puts every cell it changed back the way it was.

  WHAT IT CHANGES AUTOMATICALLY (same rules as the Lead calendar check skill)
  - Linked lead whose AccuLynx entry says CXL / cancelled (or that moved to another day): slot cell and
    its Lead Pool copy turn yellow (a future-day cancel is also listed so you can move it to CANCELS).
  - "1LG" is corrected to "1L"; cells that hold only spaces are cleared (they break the column B counts).
  - A SCHED OFF / SO / NOW OFF cell on a future day with no off time behind it in AccuLynx is cleared, so
    the slot shows as open (the rep is open in AccuLynx). Task cells written as a range ("330-430 ...")
    are re-timed when AccuLynx differs by 15 minutes or more.
  - Lead whose AccuLynx start time differs from the sheet: text becomes "<old>> <new> ..." in the slot
    and the pool copy (all of the original wording is kept).
  - Pool/slot color mismatches: pool copy yellow when the slot is yellow; pool copy lime when the lead is
    placed; slot pastel green when a Lead Pool lead is booked on the rep's calendar.
  - Appointments on a rep's calendar that are missing from the sheet are added, linked to the job:
    Lead Pool leads = pastel green; rep-booked customer appointments = white; job tasks (sign-ups,
    adjuster, bebacks, photos, walks...) = dark red with white text. A SCHED OFF / SO / NOW OFF cell
    (anyone's) is replaced by a real appointment. Other people's text is never overwritten.
  - Off times and time limits ("Off", "Unavailable after 5", "Fishers by 5", "No leads after 2"...) block
    the slots a 2-hour lead (+ drive time) could not fit, using the exact AccuLynx wording.
  - Every customer appointment on the Mars 2 calendar is put in that day's Lead Pool if it is missing
    (white, linked, in a DO NOT FILL or empty pool cell). A gray-row note with nothing behind it on the
    rep's AccuLynx calendar is removed - the calendar is the only source.
  - Managers' empty slots get "paired"; reps with no AccuLynx calendar (noCalendar in CONFIG) get "SELF GEN".
  - Letters are black (links blue); white only on dark red cells and Patrick Murphy's blue column. Any white
    letters elsewhere in the pool/slot rows are corrected. Every cell the script writes gets Arial 9,
    wrapped, centered and middle-aligned.
  Everything it cannot decide is listed under LEFT FOR YOU in the report.

  RULES ADDED IN 1.6.0
  - Yellow and cyan cells are never recolored (except by the rules below); other colors are corrected.
  - Pastel green on a lead that is not assigned on a rep's AccuLynx calendar goes back to white.
  - Same link under two reps: a manager's copy becomes "paired w/ <rep>"; otherwise both turn cyan.
  - "Must Hit", "Can't Miss", "MUST HI" ... always become "CANT MISS". "NEEDS CALLED" is removed; the cell turns cyan.
  - Light red 2 cells are checked against AccuLynx like any other (only "SELF GEN" is left alone).
  - Lead Pool: column B under the names = leads still needed for that time row. A pool lead that is already
    placed under a rep counts once. Row layout, left to right: retail leads (end with a product), the open
    cells still needed, DO NOT FILL, then insurance leads (end with a last name) at the far right, earliest
    time on the far right. Recalculated every run.

  SETTINGS you may need to change over time are in the CONFIG block right below.
*/

(function () {
  'use strict';

  // =====================================================================================
  // CONFIG - edit these when reps, managers or spreadsheets change
  // =====================================================================================
  const CONFIG = {
    // Spreadsheets the button should appear on (id -> label). Add new copies here.
    SPREADSHEETS: {
      '170b4L23-iIy2D8LH_d2DvcQhulscqtMo6cs7p6byMDY': 'Lead Table 2026 (REAL)',
      '10Ca7c5tpct4dQ67S5_NPfwkVleX8mM-q5LH9i59icAI': 'Lead Table (training copy)'
    },
    // Reps as they appear on the names row (first name) and how they are named in AccuLynx.
    // nth = which "Pat" (left to right). manager = empty slots become "paired".
    // noCalendar = empty slots become "SELF GEN".
    REPS: [
      { first: 'Brian',   cal: 'Brian Freeman' },
      { first: 'Cody',    cal: 'Cody Tumey', manager: true },
      { first: 'Dakota',  cal: 'Dakota Douglass' },
      { first: 'David',   cal: 'David Karandos' },
      { first: 'Duke',    cal: 'Duke Antonijevic', manager: true },
      { first: 'Eric',    cal: 'Eric Bugh', manager: true },
      { first: 'Freddy',  cal: 'Fredrick Contreras' },
      { first: 'Hunter',  cal: 'Hunter Sroufe' },
      { first: 'Leah',    cal: 'Leah Young' },
      { first: 'Matthew', alias: ['Matt'], cal: 'Matt LLoyd' },
      { first: 'Nick',    cal: 'Nick Durm', manager: true },
      { first: 'Pat',     cal: 'Pat Serak' },
      { first: 'Patrick', cal: 'Patrick Murphy' },
      { first: 'Rob',     cal: 'Robert Yailey' },
      { first: 'Ryan',    cal: 'Ryan Oldham' },
      { first: 'Sean',    cal: 'Sean Michael' },
      { first: 'Seth',    cal: 'Seth Mireles' },
      { first: 'Zach',    cal: 'Zachary Laffin' }
    ],
    // Reps who left: a column still carrying one of these names is ignored (no calendar, nothing written, no warning).
    GONE: /\bpat\s+howard\b|^\*?\s*matt\s+o(neil)?\b/i,   // left reps + Matt ONeil's own columns (never Matthew Lloyd)
    // Office calendars where cancelled leads end up (used to recognise CXL).
    OFFICE_CALENDARS: ['Needs Conf', 'Mars 1', 'Mars 2', 'Mars 3', 'Matt O'],
    // Calendars whose customer appointments must all appear in the day's Lead Pool.
    POOL_CALENDARS: ['Mars 2'],
    // Columns that hold reps, and the CANCELS section.
    REP_COLS: ['C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W'],
    // Slot windows (minutes from midnight): first start time and last start time.
    SLOTS: [
      { name: 'Morning',   start: 10 * 60,      last: 11 * 60 + 45 },
      { name: 'Afternoon', start: 12 * 60,      last: 15 * 60 + 15 },
      { name: 'Evening',   start: 15 * 60 + 30, last: 18 * 60 + 30 }
    ],
    LEAD_MIN: 120,   // a lead takes about 2 hours
    DRIVE_MIN: 30,   // a lead must end this many minutes before a "home by" / "off after" time
    // Type-1 (note) events that never block anything unless they overlap a slot.
    IGNORE_TITLES: /^(daily check-?ins?|sales meeting|weekly sales meeting|office meeting|sales clinic)/i,
    MEETING_TITLES: /\b(meeting|mtg|1:1|1 ?vs ?1|1 on 1|one on one|approvals?|clinic|training|huddle)\b/i,
    OFF_TITLES: /\b(off|unavailable|vacation|pto|holiday|not working|out of office|no leads|home ?by|by \d|after \d|day off|night off)\b/i,
    // Job tasks (type-1 events tied to a job) that are not worth a cell.
    TRIVIAL_TASKS: /\b(text|call|check.?in|paired)\b/i,
    MAX_ROW: 100
  };

  // =====================================================================================
  // Small utilities
  // =====================================================================================
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const pad2 = (n) => String(n).padStart(2, '0');
  const normName = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const clean = (s) => String(s || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  const isoDate = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const addDays = (d, n) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() + n); return x; };
  const todayIso = () => isoDate(new Date());
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  function colLetter(i) { let s = ''; i += 1; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
  function colIndex(letters) { let n = 0; for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; }
  function splitAddr(addr) { const m = addr.match(/^([A-Z]+)(\d+)$/); return { col: m[1], row: +m[2] }; }
  // "*Cody Tumey 46237" -> "Cody"  (the names row holds name + home town; the * marks a manager)
  const firstWord = (s) => (clean(s).replace(/\*/g, '').trim().split(' ')[0] || '');

  // Office time formats: leads "1000" "200" "1230"; tasks "10-12" "1230-1" "4-530"
  function fmtLead(min) { const h = (Math.floor(min / 60) % 12) || 12; return `${h}${pad2(min % 60)}`; }
  function fmtTask(min) { const h = (Math.floor(min / 60) % 12) || 12; const mm = min % 60; return mm ? `${h}${pad2(mm)}` : `${h}`; }
  function fmtClock(min) { const h = (Math.floor(min / 60) % 12) || 12; return `${h}:${pad2(min % 60)}${min >= 720 ? 'p' : 'a'}`; }

  // "200" -> 14:00, "1000" -> 10:00, "900" -> 9:00, "1230" -> 12:30, "530" -> 17:30
  function leadTokenToMin(tok) {
    if (!/^\d{3,4}$/.test(tok)) return null;
    let h = +tok.slice(0, tok.length - 2); const mm = +tok.slice(-2);
    if (mm > 59) return null;
    if (h >= 1 && h <= 7) h += 12;
    return h * 60 + mm;
  }
  // "330" -> 15:30, "10" -> 10:00, "1230" -> 12:30, "4" -> 16:00 (hours 1-7 are afternoon)
  function rangeTokToMin(tok) {
    if (!/^\d{1,4}$/.test(tok)) return null;
    let h, mm;
    if (tok.length <= 2) { h = +tok; mm = 0; } else { h = +tok.slice(0, tok.length - 2); mm = +tok.slice(-2); }
    if (mm > 59 || h > 12 || h < 1) return null;
    if (h >= 1 && h <= 7) h += 12;
    return h * 60 + mm;
  }
  function cellLeadStart(text) {
    const t = clean(text);
    let m = t.match(/^(\d{3,4})\s*>\s*(\d{3,4})\b/); // "200> 1230 ..." -> use the new time
    if (m) return { tok: m[2], min: leadTokenToMin(m[2]), moved: true };
    m = t.match(/^(\d{3,4})(?=\s)/);
    if (m) return { tok: m[1], min: leadTokenToMin(m[1]), moved: false };
    return null;
  }

  // Google Sheets default palette: hex -> swatch name (used to restore colors on Undo)
  const PALETTE = (() => {
    const names = ['red berry', 'red', 'orange', 'yellow', 'green', 'cyan', 'cornflower blue', 'blue', 'purple', 'magenta'];
    const rows = {
      '': ['#980000', '#ff0000', '#ff9900', '#ffff00', '#00ff00', '#00ffff', '#4a86e8', '#0000ff', '#9900ff', '#ff00ff'],
      'light 3': ['#e6b8af', '#f4cccc', '#fce5cd', '#fff2cc', '#d9ead3', '#d0e0e3', '#c9daf8', '#cfe2f3', '#d9d2e9', '#ead1dc'],
      'light 2': ['#dd7e6b', '#ea9999', '#f9cb9c', '#ffe599', '#b6d7a8', '#a2c4c9', '#a4c2f4', '#9fc5e8', '#b4a7d6', '#d5a6bd'],
      'light 1': ['#cc4125', '#e06666', '#f6b26b', '#ffd966', '#93c47d', '#76a5af', '#6d9eeb', '#6fa8dc', '#8e7cc3', '#c27ba0'],
      'dark 1': ['#a61c00', '#cc0000', '#e69138', '#f1c232', '#6aa84f', '#45818e', '#3c78d8', '#3d85c6', '#674ea7', '#a64d79'],
      'dark 2': ['#85200c', '#990000', '#b45f06', '#bf9000', '#38761d', '#134f5c', '#1155cc', '#0b5394', '#351c75', '#741b47'],
      'dark 3': ['#5b0f00', '#660000', '#783f04', '#7f6000', '#274e13', '#0c343d', '#1c4587', '#073763', '#20124d', '#4c1130']
    };
    const map = {
      '#000000': 'black', '#434343': 'dark gray 4', '#666666': 'dark gray 3', '#999999': 'dark gray 2', '#b7b7b7': 'dark gray 1',
      '#cccccc': 'gray', '#d9d9d9': 'light gray 1', '#efefef': 'light gray 2', '#f3f3f3': 'light gray 3', '#ffffff': 'white'
    };
    for (const [suffix, hexes] of Object.entries(rows)) {
      hexes.forEach((hx, i) => {
        if (!suffix) { map[hx] = names[i]; return; }
        const [tone, num] = suffix.split(' ');
        map[hx] = `${tone} ${names[i]} ${num}`;
      });
    }
    return map;
  })();
  const COLORS = {
    LIME: '#00ff00', GREEN: '#d9ead3', YELLOW: '#ffff00', RED2: '#ea9999', RED1: '#e06666', CYAN: '#00ffff',
    LINK: '#1155cc', WHITE: '#ffffff', GRAY_TEXT: '#b7b7b7'
  };
  const SWATCH = { LINKBLUE: 'dark cornflower blue 2', LIME: 'green', GREEN: 'light green 3', YELLOW: 'yellow', RED2: 'light red 2', RED1: 'light red 1', WHITE: 'white', LINK: 'black', BLACK: 'black' };
  function normHex(c) {
    if (!c) return '';
    c = String(c).trim().toLowerCase();
    const m = c.match(/^#([0-9a-f]{3})$/);
    if (m) c = '#' + m[1].split('').map((x) => x + x).join('');
    const rgb = c.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/);
    if (rgb) c = '#' + [rgb[1], rgb[2], rgb[3]].map((n) => pad2((+n).toString(16))).join('');
    return c === '#fff' ? '#ffffff' : c;
  }
  const isWhiteBg = (hex) => !hex || hex === '#ffffff';

  // =====================================================================================
  // PART 1 - AccuLynx side: cache calendars + answer relay requests from the sheet tab
  // =====================================================================================
  if (location.hostname === 'my.acculynx.com') {
    const scrapeCalendars = () => {
      const found = {};
      document.querySelectorAll('[class*="calendar-"]').forEach((el) => {
        const m = (el.className || '').match(/calendar-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
        if (!m) return;
        const name = clean(el.textContent).slice(0, 60);
        if (name && !found[m[1]]) found[m[1]] = name;
      });
      return Object.entries(found).map(([id, name]) => ({ id, name }));
    };
    const toast = (msg, color) => {
      const d = document.createElement('div');
      d.textContent = msg;
      d.style.cssText = `position:fixed;bottom:16px;right:16px;z-index:2147483647;background:${color || '#1e7e34'};color:#fff;padding:8px 12px;border-radius:6px;font:13px/1.3 Arial,sans-serif;box-shadow:0 2px 8px rgba(0,0,0,.3)`;
      document.body.appendChild(d);
      setTimeout(() => d.remove(), 4000);
    };
    // Calendar list straight from the AccuLynx API (falls back to reading the page)
    const apiCalendars = async () => {
      try {
        const r = await fetch('/api/v4/calendars', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
        if (!r.ok) return [];
        const arr = await r.json();
        return (Array.isArray(arr) ? arr : []).map((c) => ({ id: c.CalendarId || c.Id || c.id, name: clean(c.Name || c.name) })).filter((c) => c.id && c.name);
      } catch (e) { return []; }
    };
    (async () => {
      let cals = await apiCalendars();
      if (cals.length < 5) { await new Promise((r) => setTimeout(r, 6000)); cals = scrapeCalendars(); }
      if (cals.length >= 5) {
        GM_setValue('lcc_calendars', { ts: Date.now(), list: cals });
        toast(`Lead check: ${cals.length} calendars saved`);
      }
    })();

    // Relay: the sheet tab asks, this tab answers with a same-origin fetch.
    GM_addValueChangeListener('lcc_request', async (name, oldV, req) => {
      if (!req || !req.id || Date.now() - (req.ts || 0) > 60000) return;
      try {
        if (req.type === 'calendars') {
          let cals = await apiCalendars();
          if (cals.length < 5) cals = scrapeCalendars();
          if (cals.length) GM_setValue('lcc_calendars', { ts: Date.now(), list: cals });
          GM_setValue('lcc_response', { id: req.id, ok: true, data: cals });
        } else if (req.type === 'details') {
          const out = {};
          for (const id of req.payload || []) {
            try { const r = await fetch(`/api/v4/appointments/${id}`, { credentials: 'same-origin', headers: { Accept: 'application/json' } }); if (r.ok) { const d = await r.json(); out[id] = { by: d.CreatedBY || '', at: d.Attendees || [] }; } } catch (e) { /* skip */ }
          }
          GM_setValue('lcc_response', { id: req.id, ok: true, data: out });
        } else if (req.type === 'search') {
          const r = await fetch('/api/v4/appointments/search', {
            method: 'POST', credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify(req.payload)
          });
          const text = await r.text();
          GM_setValue('lcc_response', { id: req.id, ok: r.ok, status: r.status, data: text.slice(0, 5000000) });
        }
      } catch (e) {
        GM_setValue('lcc_response', { id: req.id, ok: false, error: String(e) });
      }
    });
    return; // nothing else to do on AccuLynx pages
  }

  // =====================================================================================
  // PART 2 - Google Sheets side
  // =====================================================================================
  const ssidMatch = location.pathname.match(/\/spreadsheets\/d\/([^/]+)/);
  const SSID = ssidMatch ? ssidMatch[1] : null;
  if (!SSID || !CONFIG.SPREADSHEETS[SSID]) return; // not one of our Lead Tables

  // ---------- AccuLynx data access ----------
  function gmRequest(opts) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest(Object.assign({
        timeout: 40000,
        onload: (r) => resolve(r),
        onerror: () => reject(new Error('network error')),
        ontimeout: () => reject(new Error('timeout'))
      }, opts));
    });
  }
  function relay(type, payload) {
    return new Promise((resolve, reject) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      let lid = null;
      const timer = setTimeout(() => { if (lid !== null) GM_removeValueChangeListener(lid); reject(new Error('No answer from an open AccuLynx tab')); }, 30000);
      lid = GM_addValueChangeListener('lcc_response', (n, o, v) => {
        if (!v || v.id !== id) return;
        clearTimeout(timer); GM_removeValueChangeListener(lid); resolve(v);
      });
      GM_setValue('lcc_request', { id, type, payload, ts: Date.now() });
    });
  }
  async function getCalendars(log) {
    // 1) ask the AccuLynx API directly (uses the browser's AccuLynx login)
    try {
      const r = await gmRequest({ method: 'GET', url: 'https://my.acculynx.com/api/v4/calendars', headers: { Accept: 'application/json' } });
      if (r.status >= 200 && r.status < 300 && /^\s*\[/.test(r.responseText || '')) {
        const list = JSON.parse(r.responseText).map((c) => ({ id: c.CalendarId || c.Id || c.id, name: clean(c.Name || c.name) })).filter((c) => c.id && c.name);
        if (list.length >= 5) { GM_setValue('lcc_calendars', { ts: Date.now(), list }); return list; }
      } else log(`Direct calendar list call returned ${r.status}.`);
    } catch (e) { log(`Direct calendar list call failed (${e.message}).`); }
    // 2) the copy saved by the AccuLynx tab
    const cached = GM_getValue('lcc_calendars', null);
    if (cached && cached.list && cached.list.length >= 5) { log('Using the saved calendar list.'); return cached.list; }
    // 3) ask an open AccuLynx tab
    log('Asking an open AccuLynx tab for the calendar list...');
    try {
      const resp = await relay('calendars');
      if (resp.ok && resp.data && resp.data.length) return resp.data;
    } catch (e) { /* fall through */ }
    throw new Error('I could not get the AccuLynx calendar list. Log in to AccuLynx, open https://my.acculynx.com/calendar in another tab, then run again.');
  }
  async function fetchAppointments(calIds, startDate, endDateExclusive, log) {
    const body = {
      CalendarIds: calIds, EventTypes: [1, 2],
      DateRange: {
        Start: `${startDate.getFullYear()}/${pad2(startDate.getMonth() + 1)}/${pad2(startDate.getDate())} 00:00:00`,
        End: `${endDateExclusive.getFullYear()}/${pad2(endDateExclusive.getMonth() + 1)}/${pad2(endDateExclusive.getDate())} 00:00:00`
      },
      Filters: []
    };
    // 1) direct call with the browser's AccuLynx cookies
    try {
      const r = await gmRequest({
        method: 'POST', url: 'https://my.acculynx.com/api/v4/appointments/search',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        data: JSON.stringify(body)
      });
      const txt = r.responseText || '';
      if (r.status >= 200 && r.status < 300 && /^\s*[\[{]/.test(txt)) return JSON.parse(txt);
      log(`Direct AccuLynx call returned ${r.status}; trying the AccuLynx tab instead...`);
    } catch (e) {
      log(`Direct AccuLynx call failed (${e.message}); trying the AccuLynx tab instead...`);
    }
    // 2) relay through an open AccuLynx tab
    const resp = await relay('search', body);
    if (!resp.ok) throw new Error(`AccuLynx search failed (${resp.status || resp.error || 'unknown'}). Make sure you are logged in to AccuLynx and the calendar page is open.`);
    return JSON.parse(resp.data);
  }
  async function fetchDetails(ids, log) {
    const out = {}; if (!ids.length) return out;
    let direct = true;
    for (let i = 0; i < ids.length && direct; i += 12) {
      const part = ids.slice(i, i + 12);
      const rs = await Promise.all(part.map((id) => gmRequest({ method: 'GET', url: `https://my.acculynx.com/api/v4/appointments/${id}`, headers: { Accept: 'application/json' } }).catch(() => null)));
      rs.forEach((r, k) => { if (r && r.status === 200) { try { const d = JSON.parse(r.responseText); out[part[k]] = { by: d.CreatedBY || '', at: d.Attendees || [] }; } catch (e) { /* skip */ } } else direct = false; });
    }
    if (direct) return out;
    log('Reading appointment details through the AccuLynx tab...');
    try { const resp = await relay('details', ids.filter((id) => !out[id])); if (resp.ok) Object.assign(out, resp.data || {}); } catch (e) { log('Could not read appointment details (creator / attendees).'); }
    return out;
  }
  // Retail lead -> written with its product ("1000 Columbus siding/s/f"); insurance lead -> with the last name.
  function productOf(txt) {
    const m = txt.match(/(?:Product Interest|Service Of Interest|Interest(?:ed)? in|Interest)\s*:?\s*([^\n]*)/i);
    const src = (m ? m[1] : '').toLowerCase();
    const out = [];
    const add = (re, w) => { if (re.test(src) && !out.includes(w)) out.push(w); };
    add(/roof/, 'roof'); add(/\bsid(ing)?\b|hardie|vinyl/, 'siding'); add(/gutter/, 'gutters'); add(/window/, 'windows');
    add(/door/, 'door'); add(/soffit|fascia|s\/f/, 's/f'); add(/insulat/, 'insulation'); add(/skylight/, 'skylights'); add(/chimney/, 'chimney');
    if (out.length === 1) { const q = src.match(new RegExp('(\\d+)\\s*' + out[0].replace('/', '\\/').slice(0, 4))); return q ? `${q[1]} ${out[0]}` : out[0]; }
    if (!out.length) return '';
    const short = { siding: 'sid', windows: 'win', gutters: 'gut', 's/f': 'sf', skylights: 'sky', insulation: 'insul' };
    return out.map((w) => short[w] || w).join(', ');
  }
  function leadKind(details) {
    const txt = String(details || '');
    const notes = txt.replace(/^[\s\S]*?(Lead Notes:|NOTES:)/i, '');
    const isIns = /\binsurance\b|\bclaim\b|adjuster|hail|storm damage|inspection/i.test(notes);
    const legs = (txt.match(/\b([12])\s?L\b/g) || []).pop();
    return { isIns, product: isIns ? '' : productOf(notes), legs: legs ? legs.replace(/\s/g, '') : '' };
  }
  function leadText(ev) {
    const tail = (!ev.isIns && ev.product) ? ev.product : lastName(ev.job);
    return `${fmtLead(ev.sMin)} ${placeOf(ev)} ${tail} ${ev.legs || ''}`.replace(/\s+/g, ' ').trim();
  }
  function parseLocal(v) {
    if (!v) return null;
    if (typeof v === 'object') v = v.Local || v.local || v.DateTime || v.Value || '';
    v = String(v);
    let m = v.match(/(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
    if (m) return { date: `${m[1]}-${m[2]}-${m[3]}`, min: +m[4] * 60 + +m[5] };
    m = v.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::\d{2})?\s*([AP]M)?/i);
    if (m) {
      let h = +m[4]; const ap = (m[6] || '').toUpperCase();
      if (ap === 'PM' && h < 12) h += 12; if (ap === 'AM' && h === 12) h = 0;
      return { date: `${m[3]}-${pad2(+m[1])}-${pad2(+m[2])}`, min: h * 60 + +m[5] };
    }
    m = v.match(/\/Date\((\d+)/);
    if (m) { const d = new Date(+m[1]); return { date: isoDate(d), min: d.getHours() * 60 + d.getMinutes() }; }
    return null;
  }
  // AccuLynx puts the address on the occurrence as text: "1952 West Maple Court, \nCrawfordsville, IN, 47933"
  function addressParts(e, o) {
    let city = '', zip = '';
    const a = (o && (o.Address || o.address)) || e.Address || e.address || (e.Meta && (e.Meta.jobAddress || e.Meta.address || e.Meta.Address)) || null;
    if (a && typeof a === 'object') {
      city = a.City || a.city || a.CityName || '';
      zip = a.Zip || a.ZipCode || a.PostalCode || a.zip || a.postalCode || '';
    } else if (typeof a === 'string') {
      const zs = a.match(/\b\d{5}(?=(?:-\d{4})?\s*$)/) || (a.match(/\b\d{5}\b/g) || []).slice(-1); if (zs && zs.length) zip = String(zs[0]); // the zip is the LAST 5-digit number
      const c = a.match(/,\s*([A-Za-z .'-]+?)\s*,?\s*IN\b/i) || a.match(/,\s*([A-Za-z .'-]+),\s*[A-Z]{2}\b/); if (c) city = c[1];
    }
    return { city: clean(city), zip: clean(zip) };
  }
  // "Attendees" on an AccuLynx appointment = everyone who will be at it. Pull their names out of whatever
  // field AccuLynx uses (Attendees / Users / Assignees / Participants ...).
  function attendeeNames(e) {
    const names = new Set();
    const nameOf = (a) => {
      if (!a) return '';
      if (typeof a === 'string') return a;
      const full = a.FullName || a.fullName || a.DisplayName || a.displayName || a.Name || a.name || a.UserName || a.userName ||
        [a.FirstName || a.firstName, a.LastName || a.lastName].filter(Boolean).join(' ');
      return full || (a.User ? nameOf(a.User) : '') || (a.Calendar ? nameOf(a.Calendar) : '');
    };
    Object.keys(e || {}).forEach((k) => {
      if (!/attend|participant|assignee|invitee|^users$|guests/i.test(k)) return;
      const v = e[k]; (Array.isArray(v) ? v : [v]).forEach((a) => { const n = clean(nameOf(a)); if (n) names.add(n); });
    });
    return [...names];
  }
  // match an attendee name to a rep calendar ("Cody Tumey" -> "Cody Tumey Calendar")
  function calendarForPerson(name, calendars) {
    const n = normName(name); if (!n) return null;
    const parts = n.split(' ');
    return (calendars || []).find((c) => normName(c.name) === n) ||
           (calendars || []).find((c) => normName(c.name).includes(n)) ||
           (parts.length > 1 ? (calendars || []).find((c) => { const cn = normName(c.name); return cn.startsWith(parts[0]) && cn.includes(parts[parts.length - 1]); }) : null) || null;
  }
  function normalizeEvents(raw, calendars) {
    let list = raw;
    if (!Array.isArray(list)) {
      list = raw.Appointments || raw.Items || raw.Results || raw.Data || raw.Events || Object.values(raw).find(Array.isArray) || [];
    }
    const out = []; const seen = new Set();
    for (const e of list) {
      const cal = clean((e.Calendar && (e.Calendar.Name || e.Calendar.name)) || e.CalendarName || '');
      const occs = (e.Occurrences && e.Occurrences.length) ? e.Occurrences : [{ Start: e.Start, End: e.End, AllDay: e.IsAllDay }];
      for (const o of occs) {
        const s = parseLocal(o.Start); const en = parseLocal(o.End);
        if (!s) continue;
        const key = [cal, e.ReferenceId, s.date, s.min, e.Title].join('|');
        if (seen.has(key)) continue; seen.add(key);
        const { city, zip } = addressParts(e, o);
        const allDay = !!(o.AllDay || o.IsAllDay || e.IsAllDay) || (s.min === 0 && en && en.min === 0 && en.date !== s.date);
        out.push({
          cal, calN: normName(cal), title: clean(e.Title || ''), type: +(e.EventType || 0),
          job: clean((e.Meta && (e.Meta.jobName || e.Meta.JobName)) || e.JobName || ''),
          id: String(e.EventId || ''), ref: String(e.ReferenceId || e.JobId || ''), date: s.date, sMin: s.min,
          eMin: en && en.date === s.date ? en.min : (allDay ? 24 * 60 : s.min + 60), city, zip, allDay,
          outcome: clean(o.Outcome && (o.Outcome.Name || o.Outcome.name) || ''),
          ...leadKind(e.Details || e.Description || '')
        });
        // Paired appointment: the same appointment also counts on every attendee's own calendar.
        const base = out[out.length - 1];
        attendeeNames(e).forEach((nm) => {
          const c = calendarForPerson(nm, calendars);
          if (!c || normName(c.name) === base.calN) return;
          const k2 = [c.name, e.ReferenceId, s.date, s.min, e.Title].join('|');
          if (seen.has(k2)) return; seen.add(k2);
          out.push(Object.assign({}, base, { cal: c.name, calN: normName(c.name), attendeeOf: base.cal }));
        });
      }
    }
    return out;
  }

  // ---------- Sheet reading (htmlview export of the tab) ----------
  async function readSheet(gid) {
    const url = `/spreadsheets/d/${SSID}/htmlview/sheet?headers=true&gid=${gid}&_=${Date.now()}`;
    const r = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
    const html = await r.text();
    if (!/<table/i.test(html)) throw new Error('Could not read the sheet (htmlview returned no table). Try reloading the page.');
    return parseHtmlView(html);
  }
  // Plain-text parser (no DOMParser / innerHTML: Google Sheets enforces Trusted Types)
  function decodeEntities(s) {
    return String(s || '')
      .replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '')
      .replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (m, n) => String.fromCharCode(+n));
  }
  function parseHtmlView(html) {
    const styles = {};
    html.replace(/\.(s\d+)\s*\{([^}]*)\}/g, (m, cls, body) => {
      const bg = (body.match(/background-color:\s*([^;]+)/i) || [])[1];
      const fg = (body.match(/(?:^|;)\s*color:\s*([^;]+)/i) || [])[1];
      styles[cls] = { bg: normHex(bg), fg: normHex(fg) };
      return m;
    });
    // Visible columns, in order, from the header row (hidden columns such as A are not in the export)
    const vis = [];
    const headEnd = html.indexOf('</thead>');
    (headEnd > 0 ? html.slice(0, headEnd) : '').replace(/<th\b[^>]*id="[^"]*C(\d+)"[^>]*>/gi, (m, n) => { vis.push(+n); return m; });
    const letterAt = (pos) => colLetter(vis.length ? (vis[pos] !== undefined ? vis[pos] : vis[vis.length - 1] + (pos - vis.length + 1)) : pos);
    const cells = {}; const occ = {};
    const rows = html.split(/<tr\b/i).slice(1);
    for (const tr of rows) {
      const thM = tr.match(/<th\b[^>]*>([\s\S]*?)<\/th>/i);
      if (!thM) continue;
      const rn = parseInt(decodeEntities(thM[1]).trim(), 10);
      if (!rn || rn > CONFIG.MAX_ROW) continue;
      let pos = 0;
      const tdRe = /<td\b([^>]*)>([\s\S]*?)<\/td>/gi;
      let t;
      while ((t = tdRe.exec(tr))) {
        const attrs = t[1], inner = t[2];
        if (/freezebar/i.test(attrs)) continue;
        while (occ[`${rn}:${pos}`]) pos += 1;
        const cs = +((attrs.match(/colspan="?(\d+)/i) || [])[1] || 1), rs = +((attrs.match(/rowspan="?(\d+)/i) || [])[1] || 1);
        for (let r = 0; r < rs; r += 1) for (let c = 0; c < cs; c += 1) occ[`${rn + r}:${pos + c}`] = 1;
        const cls = ((attrs.match(/class="([^"]*)"/i) || [])[1] || '').match(/\bs\d+\b/);
        const st = (cls && styles[cls[0]]) || { bg: '', fg: '' };
        let ln = '';
        const a = inner.match(/<a\b[^>]*href="([^"]*)"/i);
        if (a) {
          ln = decodeEntities(a[1]);
          const q = ln.match(/[?&]q=([^&]+)/); if (/google\.com\/url/.test(ln) && q) ln = decodeURIComponent(q[1]);
        }
        const raw = decodeEntities(inner);
        cells[`${letterAt(pos)}${rn}`] = { raw, t: clean(raw), bg: st.bg, fg: st.fg, ln };
        pos += cs;
      }
    }
    return cells;
  }
  const jobIdOf = (ln) => ((ln || '').match(/\/jobs\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i) || [])[1] || '';
  const jobUrl = (id) => `https://my.acculynx.com/jobs/${id}`;

  // ---------- Week / tab helpers ----------
  function parseMD(tok, defaultYear) {
    const m = tok.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/);
    if (!m) return null;
    let y = m[3] ? +m[3] : defaultYear; if (y < 100) y += 2000;
    return new Date(y, +m[1] - 1, +m[2]);
  }
  function mondayOf(d) { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); const dow = (x.getDay() + 6) % 7; x.setDate(x.getDate() - dow); return x; }
  function tabNameFor(monday) {
    const sun = addDays(monday, 6);
    const f = (d) => `${d.getMonth() + 1}.${d.getDate()}.${String(d.getFullYear()).slice(-2)}`;
    return `${f(monday)}-${f(sun)}`;
  }
  function tabElements() { return Array.from(document.querySelectorAll('.docs-sheet-tab')); }
  function tabNameOf(el) { const n = el.querySelector('.docs-sheet-tab-name'); return clean(n ? n.textContent : el.textContent); }
  function activeTabName() { const a = document.querySelector('.docs-sheet-active-tab'); return a ? tabNameOf(a) : ''; }
  function weekFromTabName(name) {
    const m = name.match(/(\d{1,2})\.(\d{1,2})\.(\d{2})-/);
    if (!m) return null;
    return new Date(2000 + +m[3], +m[1] - 1, +m[2]);
  }
  function parseDateInput(text) {
    const t = clean(text).toLowerCase();
    const now = new Date();
    if (!t) {
      const wk = weekFromTabName(activeTabName());
      if (wk) return { start: wk, end: addDays(wk, 6), note: `the open tab (${tabNameFor(wk)})` };
      const nm = addDays(mondayOf(now), 7); return { start: nm, end: addDays(nm, 6), note: 'next week' };
    }
    if (/next week/.test(t)) { const nm = addDays(mondayOf(now), 7); return { start: nm, end: addDays(nm, 6), note: 'next week' }; }
    if (/this week/.test(t)) { const tm = mondayOf(now); return { start: tm, end: addDays(tm, 6), note: 'this week' }; }
    const toks = t.replace(/(\d{1,2})\.(\d{1,2})\.(\d{2,4})/g, '$1/$2/$3').match(/\d{1,2}\/\d{1,2}(?:\/\d{2,4})?/g) || [];   // "12.21.26-12.26.26" (the tab name) works too
    if (!toks.length) throw new Error(`I could not read the dates "${text}". Use something like 11/9-11/15.`);
    const start = parseMD(toks[0], now.getFullYear());
    const end = toks[1] ? parseMD(toks[1], start.getFullYear()) : start;
    if (end < start) throw new Error('The end date is before the start date.');
    return { start, end, note: toks.join(' to ') };
  }

  // ---------- Sheet writing primitives (synthetic UI events) ----------
  const UI = {
    nameBox: () => document.querySelector('#t-name-box'),
    editor: () => document.getElementById('waffle-rich-text-editor'),
    grid: () => document.querySelector('.grid-scrollable-wrapper') || document.querySelector('.grid-container'),
    fillBtn: () => document.getElementById('t-cell-color'),
    textBtn: () => document.getElementById('t-text-color')
  };
  function mouseSeq(el, x, y) {
    const o = { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: 1 };
    el.dispatchEvent(new MouseEvent('mousedown', o));
    el.dispatchEvent(new MouseEvent('mouseup', Object.assign({}, o, { buttons: 0 })));
    el.dispatchEvent(new MouseEvent('click', Object.assign({}, o, { buttons: 0 })));
  }
  function clickEl(el, dx) { const r = el.getBoundingClientRect(); mouseSeq(el, r.x + (dx === undefined ? r.width / 2 : dx), r.y + r.height / 2); }
  function paletteCell(name) {
    const pals = Array.from(document.querySelectorAll('.docs-material-colorpalette')).filter((e) => e.offsetParent !== null);
    const cells = pals.flatMap((p) => Array.from(p.querySelectorAll('.docs-material-colorpalette-cell')));
    return cells.find((c) => (c.getAttribute('title') || c.getAttribute('aria-label') || '').toLowerCase() === name.toLowerCase()) || null;
  }
  function menuItem(text) {
    return Array.from(document.querySelectorAll('.goog-menu .goog-menuitem'))
      .find((m) => m.offsetParent !== null && clean(m.textContent).toLowerCase().indexOf(text.toLowerCase()) === 0) || null;
  }
  // Finds the week tab. The exact name first ("12.21.26-12.27.26"); otherwise any tab that starts with the same Monday
  // ("12.21.26-12.26.26" for a short holiday week). Returns the tab's real name (the fast writer needs it).
  async function switchToTab(name) {
    const prefix = name.includes('-') ? name.split('-')[0] + '-' : null;
    const matches = (n) => n.includes(name) || (prefix && n.startsWith(prefix));
    if (matches(activeTabName())) return activeTabName();
    const el = tabElements().find((t) => tabNameOf(t).includes(name)) || (prefix ? tabElements().find((t) => tabNameOf(t).startsWith(prefix)) : null);
    if (!el) throw new Error(`There is no tab named ${name} (or starting with ${prefix || name}) in this spreadsheet.`);
    clickEl(el.querySelector('.docs-sheet-tab-name') || el);
    await sleep(1800);
    if (!matches(activeTabName())) throw new Error(`Could not switch to tab ${name}. Click it yourself and run again.`);
    return activeTabName();
  }
  function currentGid() { const m = location.hash.match(/gid=(\d+)/); return m ? m[1] : null; }
  async function goTo(addr) {
    const nb = UI.nameBox();
    if (!nb) throw new Error('Name box not found - is the sheet fully loaded?');
    nb.focus(); nb.value = addr;
    nb.dispatchEvent(new Event('input', { bubbles: true }));
    const k = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true };
    nb.dispatchEvent(new KeyboardEvent('keydown', k));
    nb.dispatchEvent(new KeyboardEvent('keyup', k));
    await sleep(650);
    if (!addr.includes(':') && nb.value.toUpperCase() !== addr) throw new Error(`Could not select cell ${addr} (name box shows ${nb.value}).`);
  }
  let overlayEl = null; let panelEl = null; let stopRequested = false;
  const checkStop = () => { if (stopRequested) throw new Error('Stopped by you (STOP button).'); };
  function commitClick() {
    const g = UI.grid(); const r = g.getBoundingClientRect(); const ed = UI.editor().getBoundingClientRect();
    const pts = [[0.5, 0.5], [0.3, 0.7], [0.7, 0.35], [0.25, 0.4], [0.6, 0.6]];
    if (overlayEl) overlayEl.style.pointerEvents = 'none';
    try {
      for (const [fx, fy] of pts) {
        const x = r.x + r.width * fx, y = r.y + r.height * fy;
        if (x >= ed.left - 6 && x <= ed.right + 6 && y >= ed.top - 6 && y <= ed.bottom + 6) continue;
        const el = document.elementFromPoint(x, y);
        if (!el || (panelEl && panelEl.contains(el)) || (overlayEl && overlayEl.contains(el))) continue;
        mouseSeq(el, x, y);
        return;
      }
      mouseSeq(g, r.x + r.width / 2, r.y + r.height / 2);
    } finally { if (overlayEl) overlayEl.style.pointerEvents = 'auto'; }
  }
  async function writeText(addr, text) {
    await goTo(addr);
    const ed = UI.editor(); ed.focus();
    const kd = { key: 'a', code: 'KeyA', keyCode: 65, which: 65, bubbles: true, cancelable: true };
    ed.dispatchEvent(new KeyboardEvent('keydown', kd));
    ed.dispatchEvent(new KeyboardEvent('keypress', Object.assign({}, kd, { charCode: 97 })));
    document.execCommand('selectAll', false, null);
    if (text === '') document.execCommand('delete', false, null); else document.execCommand('insertText', false, text);
    ed.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    ed.dispatchEvent(new KeyboardEvent('keyup', kd));
    await sleep(400);
    const inEdit = ed.getBoundingClientRect().y > -5000;
    commitClick();
    await sleep(650);
    if (!inEdit) throw new Error(`Edit mode did not open for ${addr}.`);
  }
  // Text color rule: black everywhere, white only on dark red (#e06666) or Patrick Murphy's blue (#0000ff); links blue.
  const PATRICK_BLUE = '#0000ff';
  const GRAY_DNF = '#b7b7b7'; // DO NOT FILL gray text stays
  function textColorFor(bgHex, linked) {
    if (bgHex === COLORS.RED1 || bgHex === PATRICK_BLUE) return SWATCH.WHITE;
    return linked ? SWATCH.LINKBLUE : SWATCH.BLACK;   // links show in the standard link blue, like Lead Table 2026
  }
  function visibleMenuItems() {
    const pops = Array.from(document.querySelectorAll('.goog-menu, [role="menu"], [role="listbox"], .docs-toolbar-popup, .goog-popup'))
      .filter((e) => e.offsetParent !== null && e.getBoundingClientRect().top > 40);
    return pops.flatMap((p) => Array.from(p.querySelectorAll('.goog-menuitem, [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], [role="button"]')))
      .filter((m) => m.offsetParent !== null);
  }
  function menuItemByLabel(labels) {
    const want = labels.map((l) => l.toLowerCase());
    const items = visibleMenuItems();
    const hit = items.find((m) => { const a = (m.getAttribute('aria-label') || '').toLowerCase().trim(); return want.some((w) => a === w || a.startsWith(w + ' ') || a.startsWith(w + ',')); }) ||
           items.find((m) => want.includes(clean(m.textContent).toLowerCase()));
    if (hit) return hit;
    // wrap / align pop-ups are rows of icons: <div class="docs-common-icon" aria-label="Wrap">
    const icon = Array.from(document.querySelectorAll('.docs-common-icon[aria-label]'))
      .find((e) => e.offsetParent !== null && e.getBoundingClientRect().top > 95 && want.includes(e.getAttribute('aria-label').toLowerCase().trim()));
    return icon ? (icon.closest('[role="button"], .goog-toolbar-button, .goog-flat-button, .goog-inline-block') || icon.parentElement || icon) : null;
  }
  // Open a toolbar menu button and pick an item (used for wrap / align / font).
  async function pickFromToolbar(buttonId, labels) {
    const btn = document.getElementById(buttonId);
    if (!btn) throw new Error(`Toolbar button ${buttonId} not found`);
    clickEl(btn); await sleep(600);
    let item = menuItemByLabel(labels);
    if (!item) { await sleep(600); item = menuItemByLabel(labels); }
    if (!item) { clickEl(btn); await sleep(200); throw new Error(`Menu item ${labels[0]} not found under ${buttonId}`); }
    clickEl(item); await sleep(450);
  }
  // Arial, size 9, wrap, centered, middle - applied to every cell the script writes text into.
  async function applyBaseFormat(addr, log) {
    const steps = [
      ['font Arial', () => pickFromToolbar('docs-font-family', ['Arial'])],
      ['size 9', async () => {
        const input = document.querySelector('#fontSizeSelect input');
        if (!input) throw new Error('font size box not found');
        input.focus(); input.value = '9';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        const k = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true };
        input.dispatchEvent(new KeyboardEvent('keydown', k)); input.dispatchEvent(new KeyboardEvent('keyup', k));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        await sleep(400);
      }],
      ['wrap', () => pickFromToolbar('t-textwrap', ['Wrap'])],
      ['center', () => pickFromToolbar('t-align', ['Center'])],
      ['middle', () => pickFromToolbar('t-valign', ['Middle'])]
    ];
    const failed = [];
    for (const [name, fn] of steps) {
      try { await goTo(addr); await fn(); } catch (e) { failed.push(name); }
    }
    if (failed.length && log) log(`  (format) ${addr}: could not set ${failed.join(', ')}`);
    return failed;
  }
  async function setColor(addr, which, name) {
    await goTo(addr);
    const btn = which === 'fill' ? UI.fillBtn() : UI.textBtn();
    if (!btn) throw new Error('Color button not found on the toolbar.');
    clickEl(btn); await sleep(500);
    let target = name === 'reset' ? menuItem('Reset') : paletteCell(name);
    if (!target) { await sleep(600); target = name === 'reset' ? menuItem('Reset') : paletteCell(name); } // palette can be slow to open
    if (!target) { clickEl(btn); await sleep(300); throw new Error(`Color "${name}" not found in the palette.`); }
    clickEl(target); await sleep(450);
  }

  // =====================================================================================
  // The comparison + plan
  // =====================================================================================
  function buildBlocks(cells, monday) {
    const blocks = [];
    const firsts = new Set(); CONFIG.REPS.forEach((r) => { firsts.add(r.first.toLowerCase()); (r.alias || []).forEach((a) => firsts.add(a.toLowerCase())); });
    for (let r = 3; r <= CONFIG.MAX_ROW; r += 1) {
      let hits = 0;
      CONFIG.REP_COLS.forEach((c) => { const t = firstWord((cells[`${c}${r}`] || {}).t).toLowerCase(); if (t && firsts.has(t)) hits += 1; });
      if (hits >= 8) {
        blocks.push({ names: r, header: r - 2, flags: r - 1, slots: [r + 1, r + 2, r + 3], note: r + 4, pool: [r - 5, r - 4, r - 3] });
        r += 6;
      }
    }
    blocks.forEach((b, i) => { b.date = addDays(monday, i); b.iso = isoDate(b.date); b.label = `${DOW[b.date.getDay()]} ${b.date.getMonth() + 1}/${b.date.getDate()}`; });
    return blocks;
  }
  function buildReps(cells, block, calendars) {
    const reps = []; const patCount = { };
    CONFIG.REP_COLS.forEach((col) => {
      const raw = clean((cells[`${col}${block.names}`] || {}).t);   // e.g. "*Cody Tumey 46237" or "Brian Freeman Fishers"
      const name = firstWord(raw);
      if (CONFIG.GONE.test(raw)) { reps.push({ col, name: name || col, star: false, cfg: null, gone: true, manager: false, noCal: false, cal: null, calN: null }); return; }
      const star = raw.includes('*');
      const low = name.toLowerCase();
      const matches = CONFIG.REPS.filter((r) => r.first.toLowerCase() === low || (r.alias || []).some((a) => a.toLowerCase() === low));
      let cfg = null;
      if (matches.length === 1) cfg = matches[0];
      else if (matches.length > 1) { patCount[low] = (patCount[low] || 0) + 1; cfg = matches.find((m) => m.nth === patCount[low]) || matches[0]; }
      let cal = null;
      if (cfg && !cfg.noCalendar) {
        const want = normName(cfg.cal);
        cal = calendars.find((c) => normName(c.name).includes(want)) ||
              calendars.find((c) => { const n = normName(c.name); return n.startsWith(want.split(' ')[0]) && n.includes(want.split(' ').slice(-1)[0]); }) || null;
      }
      reps.push({ col, name: name || col, star, cfg, manager: star || !!(cfg && cfg.manager), noCal: !!(cfg && cfg.noCalendar), cal, calN: cal ? normName(cal.name) : null });
    });
    return reps;
  }
  const isOfficeMade = (ev) => !!ev.createdBy && normName(ev.createdBy) !== ev.calN;   // not booked by the rep = assigned by us
  function meetingWords(title) {
    const w = []; const t = String(title || '');
    if (/1 ?vs? ?1|1:1|one on one|1 on 1/i.test(t)) w.push('1:1'); if (/approv/i.test(t)) w.push('approvals'); if (/clinic/i.test(t)) w.push('clinic'); if (/training/i.test(t)) w.push('training'); if (/meeting|mtg/i.test(t) && !w.length) w.push('meeting');
    return w.length ? w.join(' & ') : t.slice(0, 40);
  }
  const isOfficeCal = (calName) => CONFIG.OFFICE_CALENDARS.some((o) => normName(calName).includes(normName(o)));
  // "Brian Working Saturday no leads after 230pm" (9:00-2:30) marks when the rep IS available - it is not off time
  const isAvailNote = (t) => /\bworking\b/i.test(t) && !/not working|\boff\b/i.test(t);
  // "No leads after 2", "Night off no leads after 230pm": a lead may still START before that time
  const isLeadLimit = (t) => /\bno\b[\w\s]{0,15}\bleads?\b[\w\s]{0,6}\bafter\b/i.test(t);
  const OFF_WORDS = /\boff\b|block|unavailable|vacation|pto|day ?-?off|home ?by|need to be|\bno\b[\w\s]{0,12}\bleads?\b|not working|time off|flying/i;
  // Does this rep note take away the whole slot? (allDay, or it overlaps the slot's first lead + drive, and the slot is not still open later)
  function blocksSlot(ev, slot) {
    if (ev.allDay) return true;
    if (isLeadLimit(ev.title)) {                                                     // no allowed start left in this slot?
      const m = ev.title.match(/after\s*(\d{1,4})(?::(\d{2}))?/i);
      const said = m ? rangeTokToMin(m[1]) : null;                                     // "after 3pm" / "after 230pm" / "after 2"
      const limit = said !== null ? said + (m[2] ? +m[2] : 0) : ev.sMin;
      return Math.min(limit, ev.sMin) <= slot.start;
    }
    const leadEnd = slot.start + CONFIG.LEAD_MIN + CONFIG.DRIVE_MIN;
    if (!(ev.sMin <= leadEnd && ev.eMin > slot.start)) return false;   // a note starting exactly when the lead + drive would end still takes the slot (the office counts it that way)
    if (OFF_WORDS.test(ev.title) && ev.sMin <= slot.start && ev.eMin <= slot.last) return false;   // off ends before the slot's last start: still partly open
    return true;
  }
  const isCxlTitle = (t) => /\b(cxl|cxld|cancel|cancelled|canceled|no[\s-]?show|noshow)\b|cxl/i.test(t);
  const isOffCell = (cell) => !!cell && !cell.ln && /^(SCHED(ULED)?\s*OFF|SO|NOW\s*OFF)(\s|$)/i.test(clean(cell.t));
  // Cells the office keeps in fixed places at the right of the Lead Pool: "PGT & Call 1st" (cyan) and "CANCELS" (yellow), plus cancelled leads parked there
  const isFixedPool = (x) => /^(PGT\b.*|CANCELS?)$/i.test(clean(x.t)) || (x.bg === COLORS.CYAN && !x.ln);
  const isDnf = (cell) => !!cell && /^DO NOT FILL$/i.test(clean(cell.t));
  const slotIndexFor = (min) => (min < 12 * 60 ? 0 : (min < 15 * 60 + 30 ? 1 : 2));
  const PLACE_SHORT = { 'terre haute': 'TH' };
  const placeOf = (ev) => (/indianapolis/i.test(ev.city) && ev.zip ? ev.zip : (PLACE_SHORT[normName(ev.city)] || ev.city || ev.zip || ''));
  const lastName = (job) => { const s = clean(job).replace(/^IN-\d+:\s*/i, ''); const parts = s.split(/\s+/); return parts.length ? parts[parts.length - 1] : ''; };
  const TASK_WORDS = [[/follow ?-?up|f\/u/i, 'f/u'], [/be ?-?back/i, 'beback'], [/collect/i, 'Collect AR'], [/sign ?-?up|contract sign/i, 'SU'],
    [/inspect/i, 'inspection'], [/adjust/i, 'adjuster'], [/walk/i, 'walk'], [/photo/i, 'photos'], [/change order/i, 'change order'], [/repair/i, 'repair'], [/measure/i, 'measure']];
  function shortTaskTitle(ev) {
    const hit = TASK_WORDS.find(([re]) => re.test(ev.title)); if (hit) return hit[1];
    let t = ev.title;
    const jn = clean(ev.job).replace(/^IN-\d+:\s*/i, '');
    if (jn && t.toLowerCase().startsWith(jn.toLowerCase())) t = t.slice(jn.length).replace(/^[\s:(-]+/, '').replace(/\)$/, '');
    t = t.replace(/^IN-\d+:\s*/i, '');
    if (!t) t = lastName(ev.job) || 'job';
    return t.length > 32 ? `${t.slice(0, 30).trim()}..` : t;
  }

  function analyzeBlock(ctx, block) {
    const { cells, events, reps, plan, report } = ctx;
    const { iso, label } = block;
    const past = iso < todayIso();
    const dayEvents = events.filter((e) => e.date === iso);
    const repByCal = {}; reps.forEach((r) => { if (r.calN) repByCal[r.calN] = r; });
    const byRef = ctx.byRef;
    const cell = (addr) => cells[addr] || { raw: '', t: '', bg: '', fg: '', ln: '' };
    const slotRows = block.slots;
    const otherRows = [block.note, block.flags];
    const allRows = [...slotRows, ...otherRows];

    // Index of linked cells in this day block
    const linkedRefs = new Set();
    const poolCopies = {};   // jobId -> [addr]
    const slotCells = {};    // jobId -> [addr]
    // The flags row (INS / NO ROOF ...) is copied down from day to day, so a lead typed there on one day
    // shows up on every later day too. Only count it on the first day it appears.
    const skipCell = new Set();
    CONFIG.REP_COLS.forEach((c) => {
      const addr = `${c}${block.flags}`; const id = jobIdOf(cell(addr).ln);
      if (!id) return;
      if (ctx.flagsSeen.has(id)) skipCell.add(addr); else ctx.flagsSeen.add(id);
    });
    block.pool.forEach((r) => CONFIG.REP_COLS.forEach((c) => { const id = jobIdOf(cell(`${c}${r}`).ln); if (id) { linkedRefs.add(id); (poolCopies[id] = poolCopies[id] || []).push(`${c}${r}`); } }));
    allRows.forEach((r) => CONFIG.REP_COLS.forEach((c) => { const addr = `${c}${r}`; if (skipCell.has(addr)) return; const id = jobIdOf(cell(addr).ln); if (id) { linkedRefs.add(id); (slotCells[id] = slotCells[id] || []).push(addr); } }));

    const dayTag = (rep, extra) => `${label} ${rep ? rep.name : ''}${extra ? ' ' + extra : ''}`.replace(/\s+/g, ' ').trim();
    const makeYellow = (addr, reason) => { if (cell(addr).bg !== COLORS.YELLOW) plan.add(addr, { fill: SWATCH.YELLOW }, reason); };
    const yellowWithPool = (addr, id, reason) => { makeYellow(addr, reason); (poolCopies[id] || []).forEach((p) => makeYellow(p, `pool copy of ${addr}: ${reason}`)); };

    // ---- A. every linked slot / note / flags cell ----
    allRows.forEach((r) => CONFIG.REP_COLS.forEach((c) => {
      const addr = `${c}${r}`; const x = cell(addr); const id = jobIdOf(x.ln); if (!id || skipCell.has(addr)) return;
      const rep = reps.find((p) => p.col === c);
      if (rep && rep.gone) return;                                 // Matt O / reps who left: not checked
      const evsAll = byRef[id] || [];
      const sameDay = evsAll.filter((e) => e.date === iso);
      const onRep = sameDay.filter((e) => rep && rep.calN && e.calN === rep.calN);
      const pairedText = /paired|pair w/i.test(x.t);
      const onAnyRep = sameDay.filter((e) => repByCal[e.calN]);
      const office = sameDay.filter((e) => isOfficeCal(e.cal));
      const tag = dayTag(rep, `${addr} "${x.t.slice(0, 32)}"`);
      if (onRep.length || (pairedText && onAnyRep.length)) {
        const list = onRep.length ? onRep : onAnyRep;
        const ev = list.find((e) => e.type === 2) || list[0];
        const cx = list.find((e) => isCxlTitle(e.title));
        if (cx && !list.some((e) => e.type === 2 && !isCxlTitle(e.title))) {
          yellowWithPool(addr, id, `AccuLynx: "${cx.title}"`);
          return;
        }
        if (ev.type === 2 && !pairedText) {
          const ls = cellLeadStart(x.t);
          const diff = ls && ls.min !== null ? Math.abs(ls.min - ev.sMin) : 0;
          if (diff >= 15) {
            const newTok = fmtLead(ev.sMin);
            const rest = clean(x.t).replace(/^(\d{3,4})(\s*>\s*\d{3,4})?/, '').trim();
            const newText = `${ls.moved ? clean(x.t).match(/^(\d{3,4})/)[1] : ls.tok} > ${newTok} ${rest}`.trim();
            plan.add(addr, { text: newText, link: x.ln }, `AccuLynx time is ${fmtClock(ev.sMin)} (sheet said ${ls.tok})`);
            (poolCopies[id] || []).forEach((p) => { const pc = cell(p); const prest = clean(pc.t).replace(/^(\d{3,4})(\s*>\s*\d{3,4})?/, '').trim(); plan.add(p, { text: `${ls.tok} > ${newTok} ${prest}`.trim(), link: pc.ln }, `pool copy: time moved to ${fmtClock(ev.sMin)}`); });
          }
          if (slotRows.includes(r) && isWhiteBg(x.bg) && poolCopies[id]) {
            plan.add(addr, { fill: SWATCH.GREEN, tcolor: SWATCH.LINKBLUE }, 'Lead Pool lead booked on the rep calendar = assigned');
          }
        } else if (!pairedText) {
          // task written as a range, e.g. "330-430 Mrtinsville SAVE": compare the range with AccuLynx
          const rg = clean(x.t).match(/^(\d{1,4})-(\d{1,4})\s+(.*)$/);
          const rs = rg ? rangeTokToMin(rg[1]) : null;
          if (rg && rs !== null && Math.abs(rs - ev.sMin) >= 15) {
            const newText = `${fmtTask(ev.sMin)}-${fmtTask(ev.eMin)} ${rg[3]}`.trim();
            plan.add(addr, { text: newText, link: x.ln }, `AccuLynx has it ${fmtClock(ev.sMin)}-${fmtClock(ev.eMin)} (sheet said ${rg[1]}-${rg[2]})`);
          }
        }
        return;
      }
      if (office.length) {
        const cx = office.find((e) => isCxlTitle(e.title));
        if (cx) {
          // really cancelled (the title says CXL / cancel)
          yellowWithPool(addr, id, `AccuLynx ${cx.cal}: "${cx.title}"`);
          if (!past && iso !== todayIso()) report.left(`${tag}: cancelled in AccuLynx (${cx.cal}: "${cx.title}") - turned yellow; move it to the CANCELS section if you want the slot reopened.`);
        } else {
          // still parked on an office calendar (waiting to be confirmed / moved to the rep) - not a cancel
          const o = office[0];
          report.left(`${tag}: still on ${o.cal} at ${fmtClock(o.sMin)} ("${o.title}"), not on ${rep ? rep.name + "'s" : 'the rep'} calendar yet.`);
        }
        return;
      }
      // same day, but now on ANOTHER rep's calendar = the lead was reassigned: it moves to that rep's slot
      const other = slotRows.includes(r) ? sameDay.find((e) => e.type === 2 && repByCal[e.calN] && (!rep || e.calN !== rep.calN) && !isCxlTitle(e.title)) : null;
      if (other) {
        const nr = repByCal[other.calN];
        const ls = cellLeadStart(x.t);
        const txt = ls && ls.min !== null && Math.abs(ls.min - other.sMin) >= 15 ? clean(x.t).replace(/^(\d{3,4})(\s*>\s*\d{3,4})?/, `$1 > ${fmtLead(other.sMin)}`) : clean(x.t);
        const placed = placeAppointment(ctx, block, nr, other, { text: txt, link: x.ln });
        if (placed) {
          const isPat = rep && rep.cfg && /patrick murphy/i.test(rep.cfg.cal);
          plan.add(addr, { text: '', link: '', fill: isPat ? 'blue' : 'reset', force: true }, `reassigned in AccuLynx to ${nr.name} ${fmtClock(other.sMin)} - moved to ${placed}`);
          report.left(`${tag}: reassigned in AccuLynx to ${nr.name} at ${fmtClock(other.sMin)} - moved to ${placed}.`);
        } else report.left(`${tag}: reassigned in AccuLynx to ${nr.name} at ${fmtClock(other.sMin)}, but ${nr.name}'s slot is taken - please move it.`);
        return;
      }
      const moved = evsAll.filter((e) => e.date !== iso && repByCal[e.calN]);
      if (moved.length) {
        const m = moved[0];
        yellowWithPool(addr, id, `moved in AccuLynx to ${m.date.slice(5)} ${fmtClock(m.sMin)} (${m.cal})`);
        return;
      }
      if (x.bg === COLORS.GREEN && slotRows.includes(r)) plan.add(addr, { fill: SWATCH.WHITE }, 'pastel green but not assigned on any rep calendar - back to white');
      if (sameDay.length) { report.left(`${tag}: only found on ${sameDay[0].cal} (${sameDay[0].title}).`); return; }
      // a linked lead in a slot that no AccuLynx calendar has at all = stale or never booked: light blue (LOOK AT ME), nothing deleted
      if (slotRows.includes(r) && !pairedText && !/^\d{1,4}-\d{1,4}\s/.test(clean(x.t)) && ![COLORS.CYAN, COLORS.YELLOW].includes(x.bg)) plan.add(addr, { fill: 'cyan', tcolor: SWATCH.LINKBLUE, force: true }, 'lead is not on any AccuLynx calendar this day - light blue (LOOK AT ME)');
      report.left(`${tag}: no appointment for this job on any AccuLynx calendar (deleted, moved off the calendar, or never booked)${pairedText ? '' : ' (job ' + id.slice(0, 8) + ')'}.`);
    }));

    // ---- B. pool copies ----
    Object.entries(poolCopies).forEach(([id, addrs]) => {
      const slots = slotCells[id] || [];
      addrs.forEach((p) => {
        const pc = cell(p);
        if (slots.length) {
          const sCells = slots.map((s) => cell(s));
          const plannedYellow = slots.some((s) => plan.get(s) && plan.get(s).fill === SWATCH.YELLOW);
          if (sCells.some((s) => s.bg === COLORS.YELLOW) || plannedYellow) { if (pc.bg !== COLORS.YELLOW) plan.add(p, { fill: SWATCH.YELLOW }, 'slot cell is yellow'); }
          else if (isWhiteBg(pc.bg)) plan.add(p, { fill: SWATCH.LIME }, `placed in ${slots[0]}`);
          return;
        }
        const ev = dayEvents.find((e) => e.ref.startsWith(id) && e.type === 2 && repByCal[e.calN]);
        if (ev) {
          const rep = repByCal[ev.calN];
          const placed = placeAppointment(ctx, block, rep, ev, { text: clean(pc.t), link: pc.ln || jobUrl(id), green: true });
          if (placed) plan.add(p, { fill: SWATCH.LIME }, `placed in ${placed}`);
        } else if (pc.bg === COLORS.LIME) {
          report.left(`${label} pool ${p} "${pc.t.slice(0, 30)}" is lime but is not in any rep slot and not on a rep calendar.`);
        }
      });
    });

    const cxlNew = [];   // customer cancels written as yellow leads (they also get a yellow Lead Pool copy)
    // ---- C. appointments on rep calendars that are missing from the sheet ----
    reps.forEach((rep) => {
      if (!rep.calN) return;
      const mine = dayEvents.filter((e) => e.calN === rep.calN);
      mine.forEach((ev) => {
        const custCxl = ev.type === 1 && /\b(cust(omer)?|company|co\.?)\s*(cxl|canc)|\bcust(omer)?\s*no[\s-]?show/i.test(ev.title) && !/paired|rep\s*cxl/i.test(ev.title);
        // a cancel only needs its slot cell: a Lead Pool copy of the same job does not count as "already on the table"
        if (!ev.ref || (custCxl ? slotCells[ev.ref] : linkedRefs.has(ev.ref)) || ctx.placedRefs.has(`${iso}|${ev.ref}`)) return;
        if (ev.sMin < 7 * 60 && ev.type === 2) { report.left(`${dayTag(rep)}: "${ev.job || ev.title}" is booked at ${fmtClock(ev.sMin)} - AM/PM mistake in AccuLynx?`); return; }
        // a customer cancel on the rep's own calendar ("CUST CXL" / "Customer CXL") is a real lead that fell through: yellow in the slot AND yellow in the Lead Pool
        if (custCxl && ev.ref && ev.job) {
          const text = `${fmtLead(ev.sMin)} ${placeOf(ev)} ${lastName(ev.job)}`.replace(/\s+/g, ' ').trim();
          const at = placeAppointment(ctx, block, rep, ev, { text, link: jobUrl(ev.ref), yellow: true });
          if (at) cxlNew.push({ addr: at, text, link: jobUrl(ev.ref), si: slotIndexFor(ev.sMin), ref: ev.ref });
          return;
        }
        if (ev.type === 2 && isCxlTitle(ev.title)) return;   // cancelled / no-show: never added
        if (ev.type === 2) {
          const text = leadText(ev);
          placeAppointment(ctx, block, rep, ev, { text, link: jobUrl(ev.ref), green: false });
        } else {
          const dur = ev.eMin - ev.sMin;
          if (dur < 60 || isCxlTitle(ev.title) || CONFIG.TRIVIAL_TASKS.test(ev.title) || ev.eMin <= 9 * 60 || ev.sMin >= 19 * 60) return;
          if (/paired/i.test(ev.title)) return; // handled in D
          const text = `${fmtTask(ev.sMin)}-${fmtTask(ev.eMin)} ${placeOf(ev)} ${shortTaskTitle(ev)}`.replace(/\s+/g, ' ').trim();
          placeAppointment(ctx, block, rep, ev, { text, link: jobUrl(ev.ref), task: true });
        }
      });
    });

    // ---- D. "paired" notes: "Nick paired with Hunter" on Hunter's calendar -> Nick's slot ----
    dayEvents.forEach((ev) => {
      if (!/paired/i.test(ev.title)) return;
      const owner = repByCal[ev.calN]; if (!owner) return;
      const mgr = reps.find((r) => r.manager && new RegExp(`\\b${r.name}\\b`, 'i').test(ev.title) && r.col !== owner.col);
      if (!mgr) return;
      const addr = `${mgr.col}${block.slots[slotIndexFor(ev.sMin)]}`;
      if (clean(cell(addr).t) || plan.get(addr)) return;
      plan.add(addr, { text: `paired w/ ${owner.name}`, link: ev.ref ? jobUrl(ev.ref) : '' }, `AccuLynx: "${ev.title}"`);
    });

    // ---- E. off times / limits -> block slots; meetings -> note row (not for past days) ----
    if (!past || ctx.includePast) {
      const late = ctx.afterTuesday;
      reps.forEach((rep) => {
        if (!rep.calN) return;
        dayEvents.filter((e) => e.calN === rep.calN && e.type === 1 && !e.ref && !isAvailNote(e.title) && !/paired|riding|ride[\s-]?along|shadow/i.test(e.title)).forEach((ev) => {
          const touchesSlots = ev.allDay || CONFIG.SLOTS.some((s) => ev.sMin < s.last + CONFIG.LEAD_MIN && ev.eMin > s.start);
          if (!touchesSlots) return;                            // early meetings etc. never matter
          if (CONFIG.MEETING_TITLES.test(ev.title) || CONFIG.IGNORE_TITLES.test(ev.title)) {
            // the office keeps meetings in the gray note row, not in the slot - and only when a slot it
            // touches is still open or holds a lead (a meeting on a day off needs no note)
            const matters = CONFIG.SLOTS.some((s, i) => { if (!(ev.sMin < s.last + CONFIG.LEAD_MIN && ev.eMin > s.start)) return false; const sc = cell(`${rep.col}${block.slots[i]}`); return !clean(sc.t) || !!sc.ln; });
            if (!matters) return;
            if (ev.allDay) {                                   // an all-day meeting marker ("Nick Lead Sales Meeting") goes in the gray row; the slots follow the day's timed notes
              const na0 = `${rep.col}${block.note}`;
              if (!clean(cell(na0).t) && !plan.get(na0)) plan.add(na0, { text: `ALL DAY ${clean(ev.title)}`.slice(0, 60), tcolor: 'red' }, `AccuLynx all-day meeting "${clean(ev.title)}"`);
              return;
            }
            let wroteSlot = false;
            CONFIG.SLOTS.forEach((s2, i2) => {
              if (wroteSlot) return;                                                  // a meeting is written once, in the first slot it covers
              if (!(ev.sMin <= s2.start + 30 && ev.eMin >= s2.start + 60)) return;     // covers the slot's start
              const sa = `${rep.col}${block.slots[i2]}`; if (clean(cell(sa).t) || plan.get(sa)) return;
              plan.add(sa, { text: `${fmtTask(ev.sMin)}-${fmtTask(ev.eMin)} ${meetingWords(ev.title)}`, fill: SWATCH.RED1, tcolor: SWATCH.WHITE }, `AccuLynx meeting ${fmtClock(ev.sMin)}-${fmtClock(ev.eMin)} covers the slot`);
              wroteSlot = true;
            });
            if (wroteSlot) return;
            if (/sales meeting|office meeting|manager meeting|check-?ins?|weekly|1 ?vs ?1|1:1/i.test(ev.title) && ev.eMin <= 12 * 60) return;   // routine early meetings are not written on the Lead Table
            const na = `${rep.col}${block.note}`;
            const text = `${fmtTask(ev.sMin)}-${fmtTask(ev.eMin)} ${ev.title}`.slice(0, 60);
            const have = clean(cell(na).t);
            if (!have && !plan.get(na)) plan.add(na, { text, tcolor: 'red' }, `AccuLynx meeting ${fmtClock(ev.sMin)}-${fmtClock(ev.eMin)}`);
            else if (have && !have.toLowerCase().includes(ev.title.toLowerCase().slice(0, 12))) report.left(`${dayTag(rep)}: AccuLynx has "${ev.title}" ${fmtClock(ev.sMin)}-${fmtClock(ev.eMin)}; the note row already says "${have.slice(0, 30)}".`);
            return;
          }
          CONFIG.SLOTS.forEach((slot, i) => {
            if (!blocksSlot(ev, slot)) return;
            const addr = `${rep.col}${block.slots[i]}`;
            const x = cell(addr);
            if (plan.get(addr)) return;                         // an appointment already goes here
            if (clean(x.t)) {                                   // someone wrote something
              if (x.ln && x.bg !== COLORS.YELLOW && !/paired|pair w/i.test(x.t)) {
                // only a real clash counts: the lead's own start time (+2 h + drive) must overlap the off time
                const ls = cellLeadStart(x.t);
                const rg = clean(x.t).match(/^(\d{1,4})-(\d{1,4})\s/);
                const st = ls && ls.min !== null ? ls.min : (rg ? rangeTokToMin(rg[1]) : null);
                const en = st === null ? null : (rg && rangeTokToMin(rg[2]) !== null ? rangeTokToMin(rg[2]) : st + CONFIG.LEAD_MIN + CONFIG.DRIVE_MIN);
                const sameItem = rg && st !== null && Math.abs(st - ev.sMin) < 15;   // "1130-1230 Marion a/r" written for the 11:30 "Check pickup" note = the same thing
                const clash = st === null || sameItem ? false : (ev.allDay || (ev.sMin < en && ev.eMin > st));
                if (clash) {
                  const lev = (ctx.byRef[jobIdOf(x.ln)] || []).find((e2) => e2.date === iso && e2.type === 2);
                  const who = lev ? (lev.createdBy ? ` The lead was booked by ${lev.createdBy}${lev.createdBy === 'Mars 2 (Confo)' || /^mars/i.test(lev.createdBy) ? ' (the office)' : ''}.` : '') : ' The lead is not on any AccuLynx calendar (deleted or never booked) - the cell is stale.';
                  report.left(`${dayTag(rep)} ${slot.name}: AccuLynx says "${ev.title}" (${fmtClock(ev.sMin)}-${fmtClock(ev.eMin)}) but the slot holds "${x.t.slice(0, 30)}".${who}`);
                }
              }
              return;
            }
            const sick = /\bsick\b/i.test(ev.title);
            const coversMany = CONFIG.SLOTS.filter((s2) => blocksSlot(ev, s2)).length >= 2;   // a plain note that takes 2+ slots (e.g. "PipelineCleanUp-Home" 9-8) = off for those slots
            const isOff = !sick && (ev.allDay || OFF_WORDS.test(ev.title) || coversMany);
            const plainNote = !sick && !isOff;
            if (coversMany && !OFF_WORDS.test(ev.title) && !ev._noted) {
              ev._noted = true; const na = `${rep.col}${block.note}`;
              if (!clean(cell(na).t) && !plan.get(na)) plan.add(na, { text: `${fmtTask(ev.sMin)}-${fmtTask(ev.eMin)} ${ev.title}`.slice(0, 60), tcolor: 'red' }, `AccuLynx note "${ev.title}" behind the SCHED OFF cells`);
            }
            if (plainNote) { if (ev._wrote) return; ev._wrote = true; }   // a plain note is written once (first slot it covers), as a task range
            const word = sick ? 'SICK' : (isOff ? 'SCHED OFF' : `${fmtTask(ev.sMin)}-${fmtTask(ev.eMin)} ${ev.title}`.slice(0, 40).trim());
            const fill = sick ? SWATCH.RED1 : (isOff ? SWATCH.RED2 : (late ? SWATCH.RED1 : SWATCH.RED2));
            plan.add(addr, { text: word, fill, tcolor: fill === SWATCH.RED1 ? SWATCH.WHITE : SWATCH.BLACK }, `AccuLynx: "${ev.title}" ${fmtClock(ev.sMin)}-${fmtClock(ev.eMin)}`);
          });
        });
      });
    }

    // ---- E2. SCHED OFF on the sheet but AccuLynx shows the rep open -> clear the cell (future days only) ----
    {
      reps.forEach((rep) => {
        if (!rep.calN) return;
        const offEvents = dayEvents.filter((e) => e.calN === rep.calN && e.type === 1 && !e.ref && !isAvailNote(e.title));
        block.slots.forEach((r, i) => {
          const addr = `${rep.col}${r}`; const x = cell(addr);
          if (plan.get(addr) || x.ln) return;
          const isRed2 = x.bg === COLORS.RED2;
          const isSickCell = !x.ln && /^SICK\b/i.test(clean(x.t));
          if (!isOffCell(x) && !isRed2 && !isSickCell) return;
          if (/SELF\s*GEN/i.test(x.t)) return;               // the only exception
          if (past && !ctx.includePast && !(isOffCell(x) || isSickCell)) return;
          const slot = CONFIG.SLOTS[i];
          const leadStart = slot.start, leadEnd = slot.start + CONFIG.LEAD_MIN + CONFIG.DRIVE_MIN;   // same rule the writer uses: the off time must block the slot's FIRST start
          // company-wide meetings (e.g. "NO LEADS! Sales Meeting" on an office calendar) back everyone
          const company = dayEvents.filter((e) => e.type === 1 && isOfficeCal(e.cal) && /meeting|mtg|no leads/i.test(e.title) && (e.allDay || (e.eMin - e.sMin) >= 60));
          // a SCHED OFF this script wrote itself needs a REAL off / sick / meeting note behind it (not customer names, ride-alongs or pairings)
          const realNote = (ev) => !/paired|pair w|riding|ride[\s-]?along|shadow/i.test(ev.title) && (/\bsick\b/i.test(ev.title) || CONFIG.MEETING_TITLES.test(ev.title) || CONFIG.IGNORE_TITLES.test(ev.title) || CONFIG.OFF_TITLES.test(ev.title) || /\bblock|catch ?up|funeral|birthday|unavailable|time off|off day/i.test(ev.title) || ev.allDay);
          const own = ctx.ownCells && ctx.ownCells.has(addr);
          const partial = (ev) => !ev.allDay && ev.sMin <= slot.start && ev.eMin <= slot.last && /\boff\b|unavailable|time off/i.test(ev.title);   // off ends before the slot's last start: slot still partly open
          const backed = [...offEvents.filter((ev) => !/paired|pair w|riding|ride[\s-]?along|shadow|follow ?-?up|appt|appointment|adjuster|inspection|sign ?-?up|walk ?through|photos?|measure/i.test(ev.title) && !partial(ev)), ...company].some((ev) => blocksSlot(ev, slot));   // any rep note without a job link counts (Office Time, Need to be back, Christmas party, HOMEby...)
          if (backed) return;
          // SCHED OFF / SICK the office wrote (GroupMe / paper calendar) that AccuLynx does not show = light blue "LOOK AT ME": nothing is cleared
          if (isOffCell(x) || isSickCell) {
            if (x.bg !== COLORS.CYAN) plan.add(addr, { fill: 'cyan', tcolor: SWATCH.BLACK, force: true }, `sheet says "${clean(x.t)}" for ${rep.name} but AccuLynx has no off time - light blue (LOOK AT ME)`);
            report.left(`${label}: ${rep.name} "${clean(x.t)}" (${addr}) is not on AccuLynx - marked light blue.`);
            return;
          }
          if (past && !ctx.includePast) return;
          const isPatrick = rep.cfg && /patrick murphy/i.test(rep.cfg.cal);
          // never delete words the office wrote: anything AccuLynx does not back is flagged light blue instead
          if (clean(x.t)) {
            if (x.bg !== COLORS.CYAN) plan.add(addr, { fill: 'cyan', tcolor: SWATCH.BLACK, force: true }, `sheet says "${clean(x.t)}" for ${rep.name} but AccuLynx shows nothing there - light blue (LOOK AT ME)`);
            report.left(`${label}: ${rep.name} "${clean(x.t)}" (${addr}) is not on AccuLynx - marked light blue.`);
          } else plan.add(addr, { fill: isPatrick ? 'blue' : 'reset' }, `empty red cell but AccuLynx shows ${rep.name} open - color cleared`);
        });
      });
    }

    // ---- E3. Lead Pool: every customer appointment on the Mars 2 calendar must be in the pool ----
    {
      const isPoolCal = (c) => CONFIG.POOL_CALENDARS.some((n) => normName(c).includes(normName(n)));
      const poolEvents = dayEvents.filter((e) => e.type === 2 && e.ref && isPoolCal(e.cal) && !isCxlTitle(e.title));
      const usedPool = new Set();
      poolEvents.forEach((ev) => {
        if (linkedRefs.has(ev.ref) || ctx.placedRefs.has(`${iso}|${ev.ref}`)) return;
        // Same lead already typed in the pool without a link (same start time + same town or zip)? Link it instead of adding a copy.
        const town = normName(ev.city), zip = String(ev.zip || '');
        const twin = block.pool.flatMap((r) => CONFIG.REP_COLS.map((c) => `${c}${r}`)).find((a) => {
          const pc = cell(a); if (!clean(pc.t) || pc.ln || plan.get(a)) return false;
          const ls = cellLeadStart(pc.t); if (!ls || ls.min === null || Math.abs(ls.min - ev.sMin) >= 15) return false;
          const low = clean(pc.t).toLowerCase();
          return (town && low.includes(town)) || (zip && low.includes(zip));
        });
        if (twin) {
          const pc = cell(twin);
          plan.add(twin, { text: clean(pc.t), link: jobUrl(ev.ref) }, `same lead as ${ev.cal} ${fmtClock(ev.sMin)} ${lastName(ev.job)} - link added`);
          ctx.placedRefs.add(`${iso}|${ev.ref}`);
          return;
        }
        const row = block.pool[slotIndexFor(ev.sMin)];
        const target = CONFIG.REP_COLS.map((c) => `${c}${row}`).find((a) => !usedPool.has(a) && !plan.get(a) && (!clean(cell(a).t) || isDnf(cell(a))));
        if (!target) { report.left(`${label}: no free Lead Pool cell for "${fmtLead(ev.sMin)} ${placeOf(ev)} ${lastName(ev.job)}" (${ev.cal}).`); return; }
        usedPool.add(target); ctx.placedRefs.add(`${iso}|${ev.ref}`);
        const text = leadText(ev);
        plan.add(target, { text, link: jobUrl(ev.ref), fill: SWATCH.WHITE, tcolor: SWATCH.BLACK }, `on ${ev.cal} ${fmtClock(ev.sMin)} but not in the Lead Pool${isDnf(cell(target)) ? ' (took a DO NOT FILL cell)' : ''}`);
      });
    }

    // ---- E3b. Lead wording the office uses: product for retail, 1L/2L, pastel green when we booked it ----
    [...block.pool, ...slotRows].forEach((r) => CONFIG.REP_COLS.forEach((c) => {
      const addr = `${c}${r}`; const x = cell(addr); const p0 = plan.get(addr);
      const t = p0 && p0.text !== undefined ? clean(p0.text) : clean(x.t); const ln = p0 && p0.text !== undefined ? p0.link : x.ln;
      const id = jobIdOf(ln); if (!id || !t) return;
      const ev = (byRef[id] || []).find((e) => e.type === 2 && e.date === iso) || (byRef[id] || [])[0];
      if (!ev) return;
      const colRep = reps.find((p) => p.col === c); const onRep = colRep && colRep.calN ? (byRef[id] || []).find((e) => e.type === 2 && e.date === iso && e.calN === colRep.calN) : null;
      if (slotRows.includes(r) && onRep && isOfficeMade(onRep) && isWhiteBg(x.bg) && !(p0 && p0.fill)) plan.add(addr, { fill: SWATCH.GREEN, tcolor: SWATCH.LINKBLUE }, `booked by ${onRep.createdBy} = assigned by us (pastel green)`);
      if (/^(\d{1,4})-(\d{1,4})\s/.test(t)) return;   // a task, not a lead
      const words = t.split(' '); const why = [];
      const ln0 = lastName(ev.job);
      if (!ev.isIns && ev.product && ln0 && words[words.length - 1].toLowerCase() === ln0.toLowerCase()) { words[words.length - 1] = ev.product; why.push(`product (${ev.product}) instead of the last name`); }
      if (ev.legs && !/\b[12]L\b/i.test(t)) { words.push(ev.legs); why.push(`${ev.legs} from the confirmation note`); }
      if (why.length) plan.add(addr, { text: words.join(' '), link: ln }, why.join('; '));
    }));

    // ---- E3c. Bring cells this script wrote earlier up to the office format (only script-style wording is touched) ----
    if (!past || ctx.includePast) {
      const PROD_WORD = /^(roof|siding|sid|gutters|gut|windows|win|door|doors|s\/f|sf|insulation|insul|skylights|sky|chimney|\d+|,)$/i;
      reps.forEach((rep) => {
        if (!rep.calN) return;
        const repEvents = dayEvents.filter((e) => e.calN === rep.calN);
        // (d) Patrick Murphy's column is blue on the Lead Table
        if (rep.cfg && /patrick murphy/i.test(rep.cfg.cal)) slotRows.forEach((rr) => { const a0 = `${rep.col}${rr}`; const x0 = cell(a0); if (!clean(x0.t) && !plan.get(a0) && x0.bg !== PATRICK_BLUE) plan.add(a0, { fill: 'blue' }, "Patrick Murphy's column is blue"); });
        slotRows.forEach((rr) => {
          const addr = `${rep.col}${rr}`; const x = cell(addr); const p0 = plan.get(addr);
          const t = p0 && p0.text !== undefined ? clean(p0.text) : clean(x.t); if (!t) return;
          const ln = p0 && p0.text !== undefined ? p0.link : x.ln; const id = jobIdOf(ln);
          const rg = t.match(/^(\d{1,4})-(\d{1,4})\s+(.*)$/);
          if (ctx.ownCells && ctx.ownCells.has(addr) && !p0 && id && rg && /\bcxl\b|cancel/i.test(t)) { plan.add(addr, { text: '', link: '', fill: 'reset', force: true }, `cancelled customer written as a task ("${t.slice(0, 24)}") - removed`); return; }
          if (id && rg) {                                           // (b) task wording
            const ev = repEvents.find((e) => e.ref === id && e.type === 1) || (byRef[id] || []).find((e) => e.date === iso && e.type === 1);
            if (!ev) return;
            const want = `${rg[1]}-${rg[2]} ${placeOf(ev)} ${shortTaskTitle(ev)}`.replace(/\s+/g, ' ').trim();
            const rest = rg[3].toLowerCase();
            if (want !== t && (rest.includes('..') || rest.includes(ev.title.toLowerCase().slice(0, 8)) || /followup|follow up/i.test(rest))) plan.add(addr, { text: want, link: ln }, `office task wording (${shortTaskTitle(ev)})`);
            return;
          }
          if (id) {                                                 // (a) lead wording: product / last name + 1L/2L
            const ev = (byRef[id] || []).find((e) => e.type === 2 && e.date === iso); if (!ev) return;
            const tm = t.match(/^(\d{3,4}(?:\s*>\s*\d{3,4})?)\s+(.*)$/); if (!tm) return;
            const places = [placeOf(ev), ev.city, ev.zip].filter(Boolean).sort((p, q) => q.length - p.length);
            const pl = places.find((p) => tm[2].toLowerCase().startsWith(p.toLowerCase() + ' ') || tm[2].toLowerCase() === p.toLowerCase());
            const m = pl ? [t, tm[1], tm[2].slice(0, pl.length), tm[2].slice(pl.length).trim()] : tm[2].match(/^(\S+)\s*(.*)$/) && [t, tm[1], tm[2].split(' ')[0], tm[2].split(' ').slice(1).join(' ')];
            if (!m) return;
            const restWords = m[3].split(/\s+/).filter(Boolean).filter((w) => !/^[12]L$/i.test(w));
            const ln0 = lastName(ev.job).toLowerCase();
            const scriptStyle = !restWords.length || restWords.every((w) => PROD_WORD.test(w.replace(/,$/, '')) || w.toLowerCase() === ln0 || /^[a-z]+\/[a-z/]+$/i.test(w));
            if (!scriptStyle) { if (ev.legs && !/\b[12]L\b/i.test(t)) plan.add(addr, { text: `${t} ${ev.legs}`, link: ln }, `${ev.legs} from the confirmation note`); return; }
            // never lose information: no product in AccuLynx but the cell already names one ("Franklin Siding") -> keep the office's words
            const hasProduct = restWords.some((w) => PROD_WORD.test(w.replace(/,$/, '')) && !/^\d+$/.test(w));
            if ((ev.isIns || !ev.product) && hasProduct) { if (ev.legs && !/\b[12]L\b/i.test(t)) plan.add(addr, { text: `${t} ${ev.legs}`, link: ln }, `${ev.legs} from the confirmation note`); return; }
            const tail = (!ev.isIns && ev.product) ? ev.product : lastName(ev.job);
            const place = PLACE_SHORT[normName(m[2])] || m[2];
            const legs = ev.legs || (t.match(/\b[12]L\b/i) || [''])[0];   // keep a 1L / 2L the office already wrote
            const want = `${m[1]} ${place} ${tail} ${legs}`.replace(/\s+/g, ' ').trim();
            // only rewrite when nothing the office wrote is lost: every product (and any count like "5 windows") must survive; a capital letter alone is not worth a change
            const canon = (w) => { w = w.toLowerCase(); if (/^roof/.test(w)) return 'roof'; if (/^gut/.test(w)) return 'gut'; if (/^sid|^hardie|^vinyl/.test(w)) return 'sid'; if (/^win/.test(w)) return 'win'; if (/^door/.test(w)) return 'door'; if (/^(sf|s\/f|soffit|fascia|sof|fas)$/.test(w)) return 'sf'; if (/^insul/.test(w)) return 'insul'; if (/^sky/.test(w)) return 'sky'; if (/^chim/.test(w)) return 'chim'; if (/^\d+$/.test(w)) return '#' + w; return ''; };
            const prodSet = (str) => new Set(str.split(/[\s,\/]+/).map(canon).filter(Boolean));
            const had = prodSet(m[3]), will = prodSet(String(tail));
            const loses = [...had].some((k) => !will.has(k));
            if (loses) { if (ev.product && !ev.isIns && ![...had].some((k) => will.has(k))) report.left(`${label} ${rep.name} ${addr} "${t}": AccuLynx lists "${ev.product}" - the table names a different product, left as is.`); return; }
            if (want.toLowerCase() === t.toLowerCase()) return;
            if (want !== t) plan.add(addr, { text: want, link: ln }, 'office lead wording (product / 1L-2L)');
            return;
          }
          // (c0) a SCHED OFF this script wrote that is really a meeting (1:1, approvals ...) -> the meeting wording
          const ownCell = !!(ctx.ownCells && ctx.ownCells.has(addr)) && !p0;
          if ((/^SCHED OFF$/i.test(t) || /^\d{1,4}-\d{1,4} (approvals|1:1|clinic|training|meeting)\b/i.test(t)) && ownCell) {
            const si = slotRows.indexOf(rr); const sl = CONFIG.SLOTS[si];
            const mtg = repEvents.find((e) => e.type === 1 && !e.ref && !e.allDay && CONFIG.MEETING_TITLES.test(e.title) && !/paired|riding|ride[\s-]?along|shadow/i.test(e.title) && e.sMin <= sl.start + 30 && e.eMin >= sl.start + 60);
            const mtgText = mtg ? `${fmtTask(mtg.sMin)}-${fmtTask(mtg.eMin)} ${meetingWords(mtg.title)}` : '';
            if (mtg && mtgText === t) return;
            if (mtg) { plan.add(addr, { text: `${fmtTask(mtg.sMin)}-${fmtTask(mtg.eMin)} ${meetingWords(mtg.title)}`, fill: SWATCH.RED1, tcolor: SWATCH.WHITE, force: true }, `was SCHED OFF but AccuLynx says "${mtg.title}" - meeting wording`); return; }
          }
          // (c1) a "paired" this script wrote on a slot that a real off note (block, funeral, off ...) covers -> SCHED OFF
          if (/^paired$/i.test(t) && !p0 && !ln) {
            const sl1 = CONFIG.SLOTS[slotRows.indexOf(rr)];
            const off1 = repEvents.find((e) => e.type === 1 && !e.ref && !/paired|riding|ride[\s-]?along|shadow/i.test(e.title) && /\boff\b|\bblock|unavailable|vacation|pto|day off|funeral|birthday|catch ?up/i.test(e.title) && (e.allDay || (e.sMin <= sl1.start + CONFIG.LEAD_MIN + CONFIG.DRIVE_MIN && e.eMin > sl1.start)));
            if (off1) { plan.add(addr, { text: 'SCHED OFF', fill: SWATCH.RED2, tcolor: SWATCH.BLACK, force: true }, `was paired but AccuLynx says "${off1.title}" - SCHED OFF`); return; }
          }
          // (c0b) a plain AccuLynx note copied word for word into several slots by an earlier run -> written once as a task range
          if (!p0 && !ln) {
            const pn = repEvents.find((e) => e.type === 1 && !e.ref && !e.allDay && e.title === t && !/\bsick\b|paired|riding|ride[\s-]?along|shadow/i.test(e.title) && !CONFIG.MEETING_TITLES.test(e.title) && !CONFIG.OFF_TITLES.test(e.title));
            if (pn) {
              const first = CONFIG.SLOTS.findIndex((sl2) => pn.sMin <= sl2.start + CONFIG.LEAD_MIN + CONFIG.DRIVE_MIN && pn.eMin > sl2.start);
              if (slotRows.indexOf(rr) === first) plan.add(addr, { text: `${fmtTask(pn.sMin)}-${fmtTask(pn.eMin)} ${pn.title}`.slice(0, 40).trim(), fill: SWATCH.RED1, tcolor: SWATCH.WHITE, force: true }, `plain note "${pn.title.slice(0, 24)}" written as a task range`);
              else plan.add(addr, { text: '', fill: 'reset', force: true }, `plain note "${pn.title.slice(0, 24)}" was repeated in this slot - removed`);
              return;
            }
          }
          // (c) off / sick / meeting cells written from an AccuLynx title
          const ev = repEvents.find((e) => e.type === 1 && !e.ref && !/paired|riding|ride[\s-]?along|shadow/i.test(e.title) && (/\bsick\b/i.test(e.title) || CONFIG.MEETING_TITLES.test(e.title) || CONFIG.OFF_TITLES.test(e.title)) && (t === e.title || t.endsWith(' ' + e.title) || t === `${fmtTask(e.sMin)}-${fmtTask(e.eMin)} ${e.title}`.slice(0, 60)));
          if (!ev) return;
          let want, fill;
          if (/\bsick\b/i.test(ev.title)) { want = 'SICK'; fill = SWATCH.RED1; }
          else if (CONFIG.MEETING_TITLES.test(ev.title)) { want = `${fmtTask(ev.sMin)}-${fmtTask(ev.eMin)} ${meetingWords(ev.title)}`; fill = SWATCH.RED1; }
          else { want = 'SCHED OFF'; fill = SWATCH.RED2; }
          if (want !== t || x.bg !== hexOfSwatch(fill)) plan.add(addr, { text: want, fill, tcolor: fill === SWATCH.RED1 ? SWATCH.WHITE : SWATCH.BLACK, force: true }, `office wording for AccuLynx "${ev.title}"`);
        });
        // (e) two leads in the wrong time order -> swap them (earlier lead in the earlier row)
        const leads = slotRows.map((rr) => { const a0 = `${rep.col}${rr}`; const x0 = cell(a0); const p1 = plan.get(a0); const t0 = p1 && p1.text !== undefined ? clean(p1.text) : clean(x0.t); const l0 = p1 && p1.text !== undefined ? p1.link : x0.ln; const ls = cellLeadStart(t0); return { a: a0, t: t0, ln: l0, bg: p1 && p1.fill ? hexOfSwatch(p1.fill) : x0.bg, min: l0 && ls && ls.min !== null && !/^\d{1,4}-\d/.test(t0) ? ls.min : null }; });
        for (let i = 0; i < leads.length; i += 1) for (let j = i + 1; j < leads.length; j += 1) {
          const A = leads[i], B = leads[j];
          if (A.min === null || B.min === null || A.min <= B.min) continue;
          plan.add(A.a, { text: B.t, link: B.ln, fill: B.bg ? (PALETTE[B.bg] || 'reset') : 'reset', force: true }, `time order: ${B.t.split(' ')[0]} belongs before ${A.t.split(' ')[0]}`);
          plan.add(B.a, { text: A.t, link: A.ln, fill: A.bg ? (PALETTE[A.bg] || 'reset') : 'reset', force: true }, `time order: ${A.t.split(' ')[0]} belongs after ${B.t.split(' ')[0]}`);
          const tmp = { ...A }; Object.assign(A, { t: B.t, ln: B.ln, bg: B.bg, min: B.min }); Object.assign(B, { t: tmp.t, ln: tmp.ln, bg: tmp.bg, min: tmp.min });
        }
        // (g) a task parked in the gray note row goes into the next free slot, so nobody is booked over it (stays gray only when every slot is taken)
        {
          const noteA2 = `${rep.col}${block.note}`; const nx = cell(noteA2); const np = plan.get(noteA2);
          const nt2 = clean(nx.t);
          const rgn = nt2.match(/^(\d{1,4})-(\d{1,4})\s/);
          if (!np && nx.ln && rgn) {
            const stMin = rangeTokToMin(rgn[1]); const from = stMin === null ? 0 : slotIndexFor(stMin);
            const order = [from, from + 1, from + 2, from - 1, from - 2].filter((k, ix, arr) => k >= 0 && k < slotRows.length && arr.indexOf(k) === ix);
            const kF = order.find((k) => !leads[k].t && !plan.get(leads[k].a));
            if (kF !== undefined) {
              plan.add(leads[kF].a, { text: nt2, link: nx.ln, fill: SWATCH.RED1, tcolor: SWATCH.WHITE, force: true }, `task "${nt2.slice(0, 24)}" was parked in the gray note row; a slot is free, so it goes on the table`);
              plan.add(noteA2, { text: '', link: '', fill: 'light gray 1', tcolor: 'red', force: true }, 'task moved into a free slot (gray note row stays gray)');
              Object.assign(leads[kF], { t: nt2, ln: nx.ln, bg: COLORS.RED1, min: null });
            }
          }
        }
        // (f) a lead sitting in the wrong time row (a 5:00 lead in the morning row ...) -> move it to its own row; a task in the way goes to the gray note row
        slotRows.forEach((rr, i) => {
          const L = leads[i]; if (!L || L.min === null || !L.t || /^\d{1,4}-\d/.test(L.t)) return;
          const j = slotIndexFor(L.min); if (j === i) return;
          const D = leads[j]; const noteA = `${rep.col}${block.note}`;
          const mv = (to) => { plan.add(to, { text: L.t, link: L.ln, fill: L.bg ? (PALETTE[L.bg] || 'reset') : 'reset', force: true }, `lead ${L.t.split(' ')[0]} belongs in the ${CONFIG.SLOTS[j].name} row (was in ${CONFIG.SLOTS[i].name})`); plan.add(L.a, { text: '', link: '', fill: 'reset', force: true }, `lead moved to its own time row`); };
          if (!D.t && !plan.get(D.a)) { mv(D.a); Object.assign(D, { t: L.t, ln: L.ln, bg: L.bg, min: L.min }); Object.assign(L, { t: '', ln: '', bg: '', min: null }); }
          else if (D.ln && /^\d{1,4}-\d{1,4}\s/.test(D.t) && ((!clean(cell(noteA).t) && !plan.get(noteA)) || leads.some((q, k) => k !== j && k !== i && !q.t && !plan.get(q.a)))) {
            const kFree = [j + 1, j + 2, j - 1, j - 2].find((k) => k >= 0 && k < leads.length && k !== i && !leads[k].t && !plan.get(leads[k].a));
            if (kFree !== undefined) { plan.add(leads[kFree].a, { text: D.t, link: D.ln, fill: SWATCH.RED1, tcolor: SWATCH.WHITE, force: true }, `task "${D.t.slice(0, 24)}" gives its slot to the lead and takes the next free slot (so nobody is scheduled over it)`); Object.assign(leads[kFree], { t: D.t, ln: D.ln, bg: COLORS.RED1, min: null }); }
            else plan.add(noteA, { text: D.t, link: D.ln, tcolor: 'red' }, `task "${D.t.slice(0, 24)}" gives its slot to the lead and moves to the note row (no free slot)`);
            mv(D.a); Object.assign(D, { t: L.t, ln: L.ln, bg: L.bg, min: L.min }); Object.assign(L, { t: '', ln: '', bg: '', min: null });
          }
        });
      });
    }

    // ---- E3d. routine early meetings this script once wrote in the note row are removed (script-written cells only, any day) ----
    reps.forEach((rep) => {
      const na = `${rep.col}${block.note}`; const x = cell(na);
      if (plan.get(na) || x.ln || !clean(x.t)) return;
      const tl = clean(x.t).toLowerCase();
      const fromAcc = dayEvents.some((ev) => ev.calN === rep.calN && ev.type === 1 && !ev.ref && /sales meeting|office meeting|manager meeting|check-?ins?|weekly|1 ?vs ?1|1:1/i.test(ev.title) && tl.startsWith(`${fmtTask(ev.sMin)}-${fmtTask(ev.eMin)} ${ev.title}`.toLowerCase().slice(0, 40).trim()));
      if (fromAcc) plan.add(na, { text: '', fill: 'light gray 1', force: true }, `routine meeting note "${x.t.slice(0, 26)}" is not kept on the Lead Table - removed`);
    });

    // ---- E4. Gray note row: a note with nothing behind it in AccuLynx is removed (future days only) ----
    if (!past) {
      const toks = (str) => new Set(clean(str).toLowerCase().replace(/[^a-z0-9: ]/g, ' ').split(' ').filter((w) => w.length >= 3 || /^\d+$/.test(w)));
      const timeForms = (min) => { const h = (Math.floor(min / 60) % 12) || 12, mm = min % 60; return [`${h}`, `${h}${pad2(mm)}`, `${h}:${pad2(mm)}`, `${h}${mm ? pad2(mm) : ''}pm`, `${h}${mm ? pad2(mm) : ''}am`]; };
      reps.forEach((rep) => {
        if (!rep.calN) return;
        const addr = `${rep.col}${block.note}`; const x = cell(addr);
        if (!clean(x.t) || x.ln || plan.get(addr)) return;
        const mine = dayEvents.filter((e) => e.calN === rep.calN);
        const nt = toks(x.t);
        const squash = (str) => clean(str).toLowerCase().replace(/[^a-z0-9]/g, '');      // "HOME by 5:30P" -> "homeby530p"
        const noteSq = squash(clean(x.t).replace(/^\d{1,4}-\d{1,4}\s+/, ''));
        const backed = mine.some((ev) => {
          const evSq = squash(ev.title);
          if (noteSq.length >= 5 && evSq.length >= 5 && (evSq.includes(noteSq) || noteSq.includes(evSq))) return true;   // same words, different spacing ("MattL-HOMEby5:30P")
          const et = toks(ev.title + ' ' + ev.job + ' ' + ev.city + ' ' + ev.zip);
          for (const w of nt) if (et.has(w)) return true;
          for (const m of [ev.sMin, ev.eMin]) for (const f of timeForms(m)) if (nt.has(f)) return true;
          return false;
        });
        if (!backed && x.bg !== COLORS.CYAN) { plan.add(addr, { fill: 'cyan', force: true }, `note "${x.t.slice(0, 30)}" has nothing behind it on ${rep.name}'s AccuLynx calendar - light blue (LOOK AT ME)`); report.left(`${label}: ${rep.name} gray-row note "${x.t.slice(0, 30)}" is not on AccuLynx - marked light blue.`); }
      });
    }

    // ---- F. managers -> paired, no-calendar reps -> SELF GEN ----
    if (!past || ctx.fillPast) {
      reps.forEach((rep) => {
        if (!rep.manager && !rep.noCal) return;
        block.slots.forEach((r) => {
          const addr = `${rep.col}${r}`;
          if (clean(cell(addr).t) || plan.get(addr)) return;
          if (rep.manager) plan.add(addr, { text: 'paired', tcolor: SWATCH.BLACK }, 'manager open slot');
          else plan.add(addr, { text: 'SELF GEN', tcolor: SWATCH.BLACK }, 'rep has no AccuLynx calendar');
        });
      });
    }

    // ---- H1. wording: Must Hit / Can't Miss / MUST HI ... -> CANT MISS ; "NEEDS CALLED" -> cyan, words removed ----
    [...block.pool, ...allRows].forEach((r) => CONFIG.REP_COLS.forEach((c) => {
      const addr = `${c}${r}`; const x = cell(addr); const p0 = plan.get(addr);
      const t = p0 && p0.text !== undefined ? p0.text : clean(x.t); if (!t) return;
      const link = p0 && p0.text !== undefined ? p0.link : x.ln;
      let nt = t.replace(/\b(must\s*hit|must\s*hi|must\s*run|can'?t\s*miss|cant\s*miss|cannot\s*miss)\b/gi, 'CANT MISS');
      let cyan = false;
      if (/\bneeds?\s*call(ed)?\b/i.test(nt)) { nt = clean(nt.replace(/\bneeds?\s*call(ed)?\b/gi, '')); cyan = true; }
      if (nt !== t) plan.add(addr, { text: nt, link }, 'standard wording (CANT MISS / needs called = cyan)');
      if (cyan && x.bg !== COLORS.CYAN) plan.add(addr, { fill: 'cyan', force: true }, 'needs called = cyan');
    }));

    // ---- H2. same lead (same link) under two reps on one day ----
    {
      const byJob = {};
      slotRows.forEach((r) => CONFIG.REP_COLS.forEach((c) => {
        const addr = `${c}${r}`; const x = cell(addr); const id = jobIdOf(x.ln);
        if (!id || /paired|pair w/i.test(x.t)) return;
        if (x.bg === COLORS.YELLOW || (plan.get(addr) && plan.get(addr).fill === SWATCH.YELLOW)) return;   // cancelled / no-show copy = history
        (byJob[id] = byJob[id] || []).push({ addr, col: c, rep: reps.find((p) => p.col === c) });
      }));
      Object.entries(byJob).forEach(([id, list]) => {
        const cols = [...new Set(list.map((l) => l.col))];
        if (cols.length < 2) return;
        const evs = (byRef[id] || []).filter((e) => e.date === iso);
        const owner = list.find((l) => l.rep && l.rep.calN && evs.some((e) => e.calN === l.rep.calN && e.type === 2)) ||
                      list.find((l) => l.rep && !l.rep.manager) || list[0];
        const mgrs = list.filter((l) => l !== owner && l.rep && l.rep.manager);
        if (mgrs.length && mgrs.length === list.length - 1) {
          mgrs.forEach((m) => plan.add(m.addr, { text: `paired w/ ${owner.rep.name}`, link: cell(m.addr).ln }, `same lead as ${owner.addr} (${owner.rep.name}) - manager's copy written as paired`));
        } else {
          list.forEach((l) => plan.add(l.addr, { fill: 'cyan', force: true }, `same lead is under ${cols.length} reps (${list.map((z) => z.addr).join(', ')}) - cyan for the manager to fix`));
          report.left(`${label}: the same lead is under ${list.map((z) => (z.rep ? z.rep.name : z.col) + ' ' + z.addr).join(' and ')} - marked cyan.`);
        }
      });
    }

    // ---- H2a. "PGT & Call 1st" belongs in the two columns just left of CANCELS. If it was moved to the rep columns, swap it back ----
    const strayPgt = new Set(); const pgtTargets = new Set();
    block.pool.forEach((r) => {
      const isPgt = (a) => /^PGT\s*&\s*Call 1st$/i.test(clean(cell(a).t)) && !cell(a).ln;
      let cIdx = -1;
      for (let k = 2; k <= 31; k += 1) { if (/^CANCELS?$/i.test(clean(cell(`${colLetter(k)}${r}`).t))) { cIdx = k; break; } }
      if (cIdx < 4) return;
      const tg = [colLetter(cIdx - 2), colLetter(cIdx - 1)].map((c) => `${c}${r}`);
      tg.forEach((a) => pgtTargets.add(a));
      if (tg.some(isPgt)) return;                                   // already in place
      const left = CONFIG.REP_COLS.map((c) => `${c}${r}`).filter(isPgt);
      if (left.length !== 2) return;
      left.forEach((src, i) => {
        const c0 = cell(tg[i]); const pq = plan.get(tg[i]);
        const t0 = { t: pq && pq.text !== undefined ? pq.text : c0.t, ln: pq && pq.text !== undefined ? (pq.link || '') : c0.ln, bg: c0.bg };
        strayPgt.add(src);
        plan.add(src, { text: clean(t0.t), link: t0.ln || '', fill: t0.bg && !isWhiteBg(t0.bg) ? (PALETTE[t0.bg] || 'reset') : 'reset', tcolor: t0.ln ? SWATCH.LINKBLUE : (/^DO NOT FILL$/i.test(clean(t0.t)) ? 'dark gray 1' : SWATCH.BLACK), force: true }, `"PGT & Call 1st" was moved out of its place - "${clean(t0.t).slice(0, 20) || 'empty'}" goes back here`);
        plan.add(tg[i], { text: 'PGT & Call 1st', link: '', fill: 'cyan', tcolor: SWATCH.BLACK, force: true }, '"PGT & Call 1st" goes back to the two columns left of CANCELS');
      });
    });

    // ---- H2b. Lead Pool copies: every assigned (pastel green) lead in a rep slot needs a lime copy in the Lead Pool, any day ----
    const poolAdded = new Set(); strayPgt.forEach((a) => poolAdded.add(block.pool.find((r) => a.endsWith(String(r)) && /^[A-Z]+$/.test(a.slice(0, a.length - String(r).length))) ));
    {
      const effNow = (a) => { const x = cell(a); const p0 = plan.get(a); return { t: p0 && p0.text !== undefined ? clean(p0.text) : clean(x.t), ln: p0 && p0.text !== undefined ? (p0.link || '') : x.ln, green: p0 && p0.fill ? p0.fill === SWATCH.GREEN : x.bg === COLORS.GREEN, white: p0 && p0.fill ? p0.fill === SWATCH.WHITE : isWhiteBg(x.bg) }; };
      const inPool = new Set();
      block.pool.forEach((r) => CONFIG.REP_COLS.forEach((c) => { const id = jobIdOf(effNow(`${c}${r}`).ln); if (id) inPool.add(id); }));
      slotRows.forEach((r, si) => CONFIG.REP_COLS.forEach((c) => {
        const a = `${c}${r}`; const e = effNow(a); const id = jobIdOf(e.ln);
        if (!e.green || !id || !e.t || /paired|^\d{1,4}-\d{1,4}\s/i.test(e.t) || inPool.has(id)) return;
        if (!(byRef[id] || []).some((q) => q.type === 2)) return;     // the link must be a customer appointment, not a task
        const ls = cellLeadStart(e.t); const row = block.pool[ls && ls.min !== null ? slotIndexFor(ls.min) : si];
        const target = CONFIG.REP_COLS.map((cc) => `${cc}${row}`).find((q) => { const x0 = cell(q); return (!plan.get(q) || strayPgt.has(q)) && !pgtTargets.has(q) && x0.bg !== PATRICK_BLUE && (!isFixedPool(x0) || strayPgt.has(q)) && (!clean(x0.t) || isDnf(x0) || strayPgt.has(q)); });
        if (!target) { report.left(`${label}: no free Lead Pool cell for the assigned lead "${e.t.slice(0, 30)}" (${a}).`); return; }
        inPool.add(id); poolAdded.add(row);
        plan.add(target, { text: e.t, link: e.ln, fill: SWATCH.LIME, tcolor: SWATCH.LINKBLUE }, `Lead Pool copy of the assigned lead in ${a} (lime = placed below)`);
      }));
    }

    // ---- H2b2. customer cancels already on the table: lead wording (not a task range), yellow, and a yellow Lead Pool copy ----
    reps.forEach((rep) => {
      if (!rep.calN) return;
      slotRows.forEach((rr, si0) => {
        const a = `${rep.col}${rr}`; const x = cell(a); const id = jobIdOf(x.ln); if (!id) return;
        if (cxlNew.some((c) => c.addr === a)) return;
        const cx = dayEvents.find((e) => e.ref === id && e.calN === rep.calN && e.type === 1 && /\b(cust(omer)?|company|co\.?)\s*(cxl|canc)|\bcust(omer)?\s*no[\s-]?show/i.test(e.title));
        if (!cx) return;
        const p0 = plan.get(a); const t0 = p0 && p0.text !== undefined ? clean(p0.text) : clean(x.t);
        if (p0 && p0.text !== undefined && jobIdOf(p0.link || '') !== id) { cxlNew.push({ addr: a, text: clean(x.t), link: x.ln, si: si0, ref: id }); return; }   // a new appointment took this slot: only keep the cancel's yellow pool copy
        const leadWords = `${fmtLead(cx.sMin)} ${placeOf(cx)} ${lastName(cx.job)}`.replace(/\s+/g, ' ').trim();
        if (/^\d{1,4}-\d{1,4}\s/.test(t0)) plan.add(a, { text: leadWords, link: x.ln, fill: SWATCH.YELLOW, tcolor: SWATCH.LINKBLUE, force: true }, `customer cancel ("${cx.title}") is a lead, not a task - lead wording, yellow`);
        else if (x.bg !== COLORS.YELLOW) plan.add(a, { fill: SWATCH.YELLOW }, `AccuLynx: "${cx.title}" - yellow`);
        cxlNew.push({ addr: a, text: /^\d{1,4}-\d{1,4}\s/.test(t0) ? leadWords : t0, link: x.ln, si: si0, ref: id });
      });
    });

    // ---- H2c. yellow Lead Pool copy of each customer cancel placed above ----
    cxlNew.forEach((c) => {
      if (poolCopies[c.ref] || Object.keys(poolCopies).some((k) => c.ref.startsWith(k))) { (poolCopies[c.ref] || []).forEach((p) => makeYellow(p, `pool copy of the cancelled lead in ${c.addr}`)); return; }   // already in the pool: just turn it yellow
      const row = block.pool[c.si];
      const target = CONFIG.REP_COLS.map((cc) => `${cc}${row}`).find((q) => { const x0 = cell(q); return !plan.get(q) && !pgtTargets.has(q) && x0.bg !== PATRICK_BLUE && !isFixedPool(x0) && (!clean(x0.t) || isDnf(x0)); });
      if (!target) { report.left(`${label}: no free Lead Pool cell for the cancelled lead "${c.text}".`); return; }
      poolAdded.add(row);
      plan.add(target, { text: c.text, link: c.link, fill: SWATCH.YELLOW, tcolor: SWATCH.LINKBLUE }, `Lead Pool copy of the cancelled lead in ${c.addr} (yellow = cancelled)`);
    });

    // ---- H3. Lead Pool layout: DO NOT FILL count + retail left-to-right / insurance right-to-left (today and future) ----
    if (!past || poolAdded.size) {
      const effective = (a) => {
        const x = cell(a); const p0 = plan.get(a);
        const t = p0 && p0.text !== undefined ? clean(p0.text) : clean(x.t);
        const ln = p0 && p0.text !== undefined ? (p0.link || '') : x.ln;
        const bg = p0 && p0.fill ? (p0.fill === 'reset' ? '' : hexOfSwatch(p0.fill)) : x.bg;
        return { t, ln, bg };
      };
      // links used in the day's slot / note rows (a pool lead placed below counts once, not twice)
      const placedIds = new Set();
      allRows.forEach((r) => CONFIG.REP_COLS.forEach((c) => { const id = jobIdOf(effective(`${c}${r}`).ln); if (id) placedIds.add(id); }));
      const PRODUCT = /(roof|roofing|sid|siding|gut|gutters?|win|windows?|doors?|soffit|sof|fascia|fas|s\/f|s,f|sf|hardie|insulation|insul|sky|chimney|skylights?|masonry|trim|spd|paint|porch|deck|metal|shingles?|repair|replacement|a\/r)$/i;
      const TAG = /^(\d?l|1lg|so|pc|pl|rh(\/\w+)?|cant|miss|pd|pgt|call|in|!+|\*+|[a-z]{2}|\d{1,3}%?|yo|ins|ins\.)$/i;
      const isInsurance = (t) => {
        const words = clean(t.replace(/[*!]+/g, ' ')).split(' ').slice(1);   // drop the time
        while (words.length && TAG.test(words[words.length - 1])) words.pop();
        const last = words[words.length - 1] || '';
        if (!last || PRODUCT.test(last) || /\d/.test(last)) return false;
        return /^[A-Z][a-z'-]+$/.test(last) && words.length >= 2;            // ends with a last name
      };
      block.slots.forEach((slotRow, i) => {
        const poolRow = block.pool[i];
        if (past && !poolAdded.has(poolRow)) return;
        const cols = CONFIG.REP_COLS.filter((c) => { const x0 = cell(`${c}${poolRow}`); return x0.bg !== PATRICK_BLUE && !pgtTargets.has(`${c}${poolRow}`) && (!isFixedPool(x0) || strayPgt.has(`${c}${poolRow}`)); });
        // open slots this row needs = column B now, adjusted for slot cells this run opens or fills
        let need = past ? 0 : parseInt(clean(cell(`B${slotRow}`).t), 10);
        if (Number.isNaN(need)) return;
        CONFIG.REP_COLS.forEach((c) => {
          const a = `${c}${slotRow}`; const p0 = plan.get(a); if (!p0 || p0.text === undefined) return;
          const was = !!clean(cell(a).t), now = !!clean(p0.text);
          if (was && !now) need += 1; if (!was && now) need -= 1;
        });
        const items = cols.map((c) => ({ c, ...effective(`${c}${poolRow}`) })).filter((it) => it.t && !isDnf({ t: it.t }));
        const unplaced = items.filter((it) => !(jobIdOf(it.ln) && placedIds.has(jobIdOf(it.ln))) && it.bg !== COLORS.YELLOW);
        const keep = Math.max(items.length, items.length - unplaced.length + Math.max(need, 0), unplaced.length);
        if (keep > cols.length) { report.left(`${label} pool row ${poolRow}: ${keep} cells needed but only ${cols.length} columns - DO NOT FILL left as is.`); return; }
        const minOf = (t) => { const ls = cellLeadStart(t); return ls && ls.min !== null ? ls.min : 9999; };
        // same start time: keep the order the cells already have, so repeated runs never shuffle them back and forth
        const pos = (it) => cols.indexOf(it.c);
        const retail = items.filter((it) => !isInsurance(it.t)).sort((a, b) => minOf(a.t) - minOf(b.t) || pos(a) - pos(b));
        const ins = items.filter((it) => isInsurance(it.t)).sort((a, b) => minOf(a.t) - minOf(b.t) || pos(b) - pos(a));
        // Layout, left to right: retail leads | open cells | DO NOT FILL | insurance leads (far right)
        const layout = new Array(cols.length).fill(null);
        retail.forEach((it, k) => { layout[k] = it; });
        ins.forEach((it, k) => { layout[cols.length - 1 - k] = it; });
        const openCells = keep - items.length;                 // empty cells kept for leads still needed
        cols.forEach((c, k) => {
          const a = `${c}${poolRow}`; const cur = effective(a); const want = layout[k];
          if (want) {
            if (cur.t === want.t && cur.ln === want.ln && cur.bg === want.bg) return;
            plan.add(a, { text: want.t, link: want.ln, fill: want.bg ? (PALETTE[want.bg] || 'reset') : 'reset', force: true }, `pool order: ${isInsurance(want.t) ? 'insurance, far right' : 'retail, left to right'}`);
          } else if (k < retail.length + openCells) {
            if (!cur.t && isWhiteBg(cur.bg)) return;
            plan.add(a, { text: '', link: '', fill: 'reset', force: true }, `open pool cell (${need} lead${need === 1 ? '' : 's'} still needed)`);
          } else {
            if (/^DO NOT FILL$/i.test(cur.t) && isWhiteBg(cur.bg)) return;
            plan.add(a, { text: 'DO NOT FILL', link: '', fill: 'reset', tcolor: 'dark gray 1', force: true }, `DO NOT FILL - only ${need} more lead${need === 1 ? '' : 's'} needed in this row`);
          }
        });
      });
    }

    // ---- G1. "paired w/ <rep>" cells take the paired rep's column color (the names-row fill), like the real Lead Table ----
    slotRows.forEach((r) => CONFIG.REP_COLS.forEach((c) => {
      const addr = `${c}${r}`; const x = cell(addr); const p0 = plan.get(addr);
      const t = p0 && p0.text !== undefined ? clean(p0.text) : clean(x.t);
      const m = t.match(/^paired w\/\s*(\S+)/i); if (!m) return;
      const owners = reps.filter((q) => q.name.toLowerCase() === m[1].toLowerCase()); if (owners.length !== 1) return;
      const hdr = cell(`${owners[0].col}${block.names}`).bg;
      if (!hdr || isWhiteBg(hdr)) return;
      const curBg = p0 && p0.fill ? (p0.fill === 'reset' ? '' : hexOfSwatch(p0.fill)) : x.bg;
      if (curBg === hdr || curBg === COLORS.YELLOW) return;
      const linked = p0 && p0.text !== undefined ? !!p0.link : !!x.ln;
      plan.add(addr, { fill: PALETTE[hdr] || hdr, tcolor: textColorFor(hdr, linked), force: true }, `paired w/ ${owners[0].name}: cell takes ${owners[0].name}'s column color`);
    }));

    // ---- G0. wrong text colors: white letters anywhere except dark red or Patrick's blue ----
    [...block.pool, ...slotRows].forEach((r) => CONFIG.REP_COLS.forEach((c) => {
      const addr = `${c}${r}`; const x = cell(addr);
      if (!clean(x.t) || plan.get(addr)) return;
      if (slotRows.includes(r) && reps.some((p) => p.col === c && p.gone)) return;   // Matt O's own slots are not ours to recolor
      if (/^DO NOT FILL$/i.test(clean(x.t)) && !x.ln) { if (x.fg !== GRAY_DNF) plan.add(addr, { tcolor: 'dark gray 1' }, 'DO NOT FILL letters are gray, not black'); return; }
      if (/^TAKEN$/i.test(clean(x.t))) return;               // Lead Slots marks taken pool cells in bright red - keep them
      const want = textColorFor(x.bg, !!x.ln);
      const have = x.fg === '#ffffff' ? SWATCH.WHITE : (x.fg === '#1155cc' ? SWATCH.LINKBLUE : (x.fg === '#000000' || !x.fg ? SWATCH.BLACK : 'other'));
      if (have !== want && !(want === SWATCH.BLACK && x.fg === GRAY_DNF)) plan.add(addr, { tcolor: want }, `letters were ${x.fg || 'default'} on ${x.bg || 'white'} - set to ${want}`);
    }));

    // ---- G2. the gray note row is gray: an empty note cell that turned white (an earlier run cleared it) gets its gray back ----
    reps.forEach((rep) => {
      if (rep.gone) return;
      const na = `${rep.col}${block.note}`; const x = cell(na); const p0 = plan.get(na);
      if (p0 && (p0.fill || (p0.text !== undefined && clean(p0.text)))) return;
      if ((p0 && p0.text !== undefined ? clean(p0.text) : clean(x.t)) || x.ln) return;
      const neighbors = CONFIG.REP_COLS.filter((c) => c !== rep.col).map((c) => cell(`${c}${block.note}`).bg);
      const gray = neighbors.filter((b) => b === '#d9d9d9').length;
      if (gray >= 5 && isWhiteBg(x.bg)) plan.add(na, { fill: 'light gray 1' }, 'gray note row: cell had lost its gray');
    });

    // ---- G. report-only checks ----
    const slotCellsAll = {}; slotRows.forEach((rr) => CONFIG.REP_COLS.forEach((cc) => { const id0 = jobIdOf(cell(`${cc}${rr}`).ln); if (id0) (slotCellsAll[id0] = slotCellsAll[id0] || []).push(`${cc}${rr}`); }));
    [...block.pool, ...allRows].forEach((r) => CONFIG.REP_COLS.forEach((c) => {
      const addr = `${c}${r}`; const x = cell(addr);
      if (x.raw && !x.t && !plan.get(addr)) plan.add(addr, { text: '' }, 'cell held only spaces (it threw off the column B count)');
      const t = clean(x.t);
      if (/\bPGT\b/i.test(t) && !/^PGT\s*&\s*Call 1st$/i.test(t)) report.left(`${label} ${addr} "${t.slice(0, 30)}": PGT tag (process violation).`);
      if (/\bPD\b/.test(t)) report.left(`${label} ${addr} "${t.slice(0, 30)}": PD tag (previous demo, process violation).`);
      if (/\bcall in\b/i.test(t)) report.left(`${label} ${addr} "${t.slice(0, 30)}": call-in tag (process violation).`);
      if (/\b1LG\b/i.test(t) && !plan.get(addr)) plan.add(addr, { text: t.replace(/\b1LG\b/gi, '1L'), link: x.ln }, 'written 1LG - standard is 1L');
      if (x.bg === COLORS.YELLOW && x.ln) {
        const id = jobIdOf(x.ln);
        const still = dayEvents.find((e) => e.ref.startsWith(id) && e.type === 2 && repByCal[e.calN] && !isCxlTitle(e.title));
        if (still) {
          const nr = repByCal[still.calN];
          const rest = t.replace(/^(\d{3,4})(\s*>\s*\d{3,4})?\s*/, '');
          const already = (slotCellsAll[id] || []).some((a) => a !== addr && cell(a).bg !== COLORS.YELLOW);
          if (already) { /* the rebooked appointment is already on the sheet */ }
          else if (slotRows.includes(r)) {
            const oldTok = (t.match(/^(\d{3,4})/) || [])[1];
            let rest2 = rest; const ln0 = lastName(still.job);
            if (!still.isIns && still.product && ln0) { const w = rest2.split(' '); if (w[w.length - 1].toLowerCase() === ln0.toLowerCase()) { w[w.length - 1] = still.product; rest2 = w.join(' '); } }
            const newText = `${oldTok && oldTok !== fmtLead(still.sMin) ? oldTok + ' > ' : ''}${fmtLead(still.sMin)} ${rest2}`.trim();
            const placed = placeAppointment(ctx, block, nr, still, { text: newText, link: x.ln, rebook: addr });
            if (!placed) report.left(`${label} ${addr} "${t.slice(0, 30)}": rebooked in AccuLynx to ${fmtClock(still.sMin)} on ${still.cal}${still.createdBy ? ' (by ' + still.createdBy + ')' : ''}, but that slot is taken - please place it.`);
          } else report.left(`${label} ${addr} "${t.slice(0, 30)}" is yellow on the sheet but AccuLynx still has it ${fmtClock(still.sMin)} on ${still.cal}.`);
        }
      }
    }));
  }

  // Put an appointment into the best cell of the rep's column. Returns the address used or null.
  function placeAppointment(ctx, block, rep, ev, opts) {
    const { cells, plan, report } = ctx;
    const cell = (addr) => cells[addr] || { raw: '', t: '', bg: '', fg: '', ln: '' };
    const key = `${block.iso}|${ev.ref}`;
    if (ctx.placedRefs.has(key)) return null;
    const primary = `${rep.col}${block.slots[slotIndexFor(ev.sMin)]}`;
    const isSat = block.date.getDay() === 6;
    const candidates = [primary];   // never moved into another time row - if it is taken, it is listed for you
    let target = null, replaced = '';
    for (const addr of candidates) {
      const pl0 = plan.get(addr);
      const freedNow = !!(pl0 && pl0.text !== undefined && !clean(pl0.text));   // a cell this run is emptying (lead moved away) is free
      if (pl0 && !freedNow) continue;
      const x = cell(addr);
      if (!clean(x.t) || freedNow) { target = addr; break; }
      if (addr === primary && ev.type === 2 && !opts.yellow && x.bg === COLORS.YELLOW && x.ln) { target = addr; replaced = `${clean(x.t)} (cancelled)`; break; }   // a cancelled lead gives its slot to a real appointment (it stays yellow in the Lead Pool)
      if (addr === primary && (isOffCell(x) || (isSat && isDnf(x)))) { target = addr; replaced = x.t; break; }
      if (addr === primary && !x.ln && /^(paired|SELF\s*GEN)$/i.test(clean(x.t))) { target = addr; break; }   // filler the script writes in open manager / no-calendar slots - a real appointment takes its place
    }
    if (!target) {
      report.left(`${block.label} ${rep.name}: no free cell for "${opts.text}" (${fmtClock(ev.sMin)}-${fmtClock(ev.eMin)}, ${ev.title}).`);
      return null;
    }
    const change = { text: opts.text, link: opts.link };
    if (opts.yellow) { change.fill = SWATCH.YELLOW; change.tcolor = SWATCH.LINKBLUE; }
    else if (opts.green || (ev.type === 2 && isOfficeMade(ev))) { change.fill = SWATCH.GREEN; change.tcolor = opts.link ? SWATCH.LINKBLUE : SWATCH.BLACK; }
    else if (opts.task) { change.fill = SWATCH.RED1; change.tcolor = SWATCH.WHITE; }
    else { change.tcolor = SWATCH.BLACK; if (replaced || !isWhiteBg(cell(target).bg) && [COLORS.RED1, COLORS.RED2].includes(cell(target).bg)) change.fill = SWATCH.WHITE; }
    const why = `${opts.rebook ? 'rebooked from ' + opts.rebook + ': ' : ''}${ev.type === 2 ? 'appointment' : 'job task'} on ${ev.cal}${ev.createdBy ? ' (made by ' + ev.createdBy + ')' : ''} ${fmtClock(ev.sMin)}-${fmtClock(ev.eMin)}${replaced ? ` (replaced "${replaced}")` : ''}${target !== primary ? ' (slot full, used ' + (block.slots.includes(+splitAddr(target).row) ? 'another row' : 'the note/flags row') + ')' : ''}`;
    plan.add(target, change, why);
    if (replaced && ev.type === 2 && !/\(cancelled\)$/.test(replaced)) report.left(`${block.label} ${rep.name}: "${opts.text}" is booked in AccuLynx over the table's "${replaced}" - check which one is right.`);
    ctx.placedRefs.add(key);
    return target;
  }

  // Plan container: one entry per cell, merged
  function makePlan(cells) {
    const items = new Map();
    return {
      add(addr, change, reason) {
        change = Object.assign({}, change);
        const x = cells[addr] || {};
        const protectedBg = [COLORS.YELLOW, COLORS.CYAN].includes(x.bg);
        if (change.fill && protectedBg && !change.force && change.text === undefined && change.fill !== SWATCH.YELLOW) {
          delete change.fill;                                  // someone chose yellow / cyan on purpose - leave it
          if (Object.keys(change).length === 0) return;
        }
        delete change.force;
        const cur = items.get(addr) || { addr, reasons: [] };
        Object.assign(cur, change);
        if (reason) cur.reasons.push(reason);
        items.set(addr, cur);
      },
      get(addr) { return items.get(addr); },
      list() { return Array.from(items.values()).sort((a, b) => { const A = splitAddr(a.addr), B = splitAddr(b.addr); return A.row - B.row || colIndex(A.col) - colIndex(B.col); }); },
      size() { return items.size; }
    };
  }

  // =====================================================================================
  // Run controller
  // =====================================================================================
  async function runCheck(opts, ui) {
    const log = ui.log;
    const report = { changed: [], leftList: [], left(s) { if (!this.leftList.includes(s)) this.leftList.push(s); } };
    const range = parseDateInput(opts.dates);
    log(`Dates: ${isoDate(range.start)} to ${isoDate(range.end)} (${range.note}).`);
    const calendars = await getCalendars(log);
    log(`AccuLynx calendars known: ${calendars.length}.`);

    // weeks to work
    const weeks = []; let m = mondayOf(range.start);
    while (m <= range.end) { weeks.push(m); m = addDays(m, 7); }
    const fetchStart = mondayOf(range.start), fetchEnd = addDays(mondayOf(weeks[weeks.length - 1]), 7);
    log('Reading AccuLynx appointments...');
    const cacheKey = `${isoDate(fetchStart)}|${isoDate(fetchEnd)}|${calendars.length}`;
    const cached = GM_getValue('lcc_evcache', null);
    let events;
    if (cached && cached.key === cacheKey && Date.now() - cached.ts < 10 * 60000) {
      events = cached.events; log(`Using AccuLynx appointments read ${Math.round((Date.now() - cached.ts) / 60000)} min ago (they are kept for 10 min).`);
    } else {
      const raw = await fetchAppointments(calendars.map((c) => c.id), fetchStart, fetchEnd, log);
      events = normalizeEvents(raw, calendars);
      try { GM_setValue('lcc_evcache', { key: cacheKey, ts: Date.now(), events }); } catch (e) { /* too big to keep - fine */ }
    }
    log(`Paired appointments (Attendees) added to ${events.filter((e) => e.attendeeOf).length} extra rep calendar slot(s).`);
    log(`AccuLynx events: ${events.length}.`);
    // Who created each customer appointment, and who else attends it (AccuLynx only shows this on the appointment itself)
    {
      const calById = {}; calendars.forEach((c) => { calById[String(c.id).toLowerCase()] = c; });
      const firstDay = opts.includePast ? isoDate(range.start) : [isoDate(range.start), todayIso()].sort()[1];
      const useful = (e) => CONFIG.REPS.some((r) => r.cal && e.calN.includes(normName(r.cal).split(' ')[0]) && e.calN.includes(normName(r.cal).split(' ').slice(-1)[0])) || CONFIG.POOL_CALENDARS.some((p) => e.calN.includes(normName(p)));
      const want = events.filter((e) => e.id && !e.attendeeOf && e.type === 2 && e.date >= firstDay && e.date <= isoDate(range.end) && useful(e));
      const det = await fetchDetails(want.map((e) => e.id), log);
      let added = 0;
      want.forEach((e) => {
        const d = det[e.id]; if (!d) return;
        const by = calById[String(d.by || '').toLowerCase()];
        e.createdBy = by ? by.name : (d.by ? 'another user' : '');
        (d.at || []).forEach((a) => {
          const aid = String((a && (a.UserID || a.UserId || a.CalendarID || a.CalendarId || a.Id || a.ID)) || '').toLowerCase();
          const c = calById[aid] || calendarForPerson(typeof a === 'string' ? a : (a.Name || a.FullName || a.DisplayName || [a.FirstName, a.LastName].filter(Boolean).join(' ')), calendars);
          if (!c || normName(c.name) === e.calN) return;
          if (events.some((x) => x.calN === normName(c.name) && x.ref === e.ref && x.date === e.date)) return;
          events.push(Object.assign({}, e, { cal: c.name, calN: normName(c.name), attendeeOf: e.cal })); added += 1;
        });
      });
      log(`Checked ${Object.keys(det).length} appointment(s) for creator and attendees; ${added} attendee copy(ies) added.`);
    }
    const byRef = {}; events.forEach((e) => { if (e.ref) (byRef[e.ref] = byRef[e.ref] || []).push(e); });
    // short-id lookup too (links hold the full id; events hold the full id - keep both)
    const byRefFull = byRef;

    const allChanges = [];
    for (const monday of weeks) {
      const tabName = await switchToTab(tabNameFor(monday));
      log(`--- Week tab ${tabName} ---`);
      const gid = currentGid();
      if (!gid) throw new Error('Could not read the tab id (gid) from the address bar.');
      const cells = await readSheet(gid);
      const o1 = clean((cells.O1 || {}).t);
      const o1Date = parseMD(o1.split(' ')[0] || '', monday.getFullYear());
      const weekMonday = monday;
      if (o1Date && isoDate(o1Date) !== isoDate(monday)) {
        const msg = `O1 says ${o1} but the tab is ${tabName}. This tab looks like a copy of another week - fix O1 (or the tab) first.`;
        if (!opts.preview) throw new Error(msg + ' Nothing was changed.');
        log('WARNING: ' + msg);
      }
      let blocks = buildBlocks(cells, weekMonday);
      if (blocks.length < 7) throw new Error(`I only found ${blocks.length} day blocks on ${tabName}; the layout looks different. Nothing was changed.`);
      blocks = blocks.slice(0, 7); // the summary rows under Sunday also list the names - ignore them
      const reps = buildReps(cells, blocks[0], calendars);
      reps.filter((r) => !r.cfg && !r.gone).forEach((r) => report.left(`Column ${r.col} "${r.name}" is not in my rep list (CONFIG.REPS) - I skipped that column.`));
      reps.filter((r) => r.cfg && !r.noCal && !r.cal).forEach((r) => report.left(`No AccuLynx calendar found for ${r.name} (${r.cfg.cal}) - open the AccuLynx calendar page again to refresh the list.`));
      const ownKey = `lcc_own:${SSID}:${gid}`;
      const ownCells = new Set(GM_getValue(ownKey, []));
      const tuesdayBefore = addDays(weekMonday, -6); tuesdayBefore.setHours(23, 59, 59, 999);
      const ctx = { cells, events, reps, byRef: byRefFull, plan: makePlan(cells), report, placedRefs: new Set(), flagsSeen: new Set(), ownCells, afterTuesday: new Date() > tuesdayBefore, fillPast: opts.fillPast, includePast: opts.includePast };
      const firstDay = opts.includePast ? isoDate(range.start) : [isoDate(range.start), todayIso()].sort()[1];
      if (!opts.includePast && firstDay > isoDate(range.start)) log(`Skipping days before ${firstDay} (already worked). Tick "Include past days" to check them too.`);
      blocks.forEach((b) => { if (b.iso >= firstDay && b.iso <= isoDate(range.end)) analyzeBlock(ctx, b); });

      const planned = ctx.plan.list();
      log(`${planned.length} cell change(s) planned on ${tabName}.`);
      planned.forEach((p) => log(`  ${p.addr}: ${describe(p)}  <- ${p.reasons.join('; ')}`));
      if (opts.preview) { allChanges.push(...planned.map((p) => ({ tab: tabName, addr: p.addr, desc: describe(p), reasons: p.reasons, preview: true }))); continue; }

      // ---- apply ----
      const writer = GM_getValue('lcc_writer', null);
      if (writer && writer.url) {
        ui.progress(`Fast writer: sending ${planned.length} change(s) to Google...`);
        const recs = planned.map((p) => {
          const before = cells[p.addr] || { raw: '', t: '', bg: '', fg: '', ln: '' };
          const newBg = p.fill ? (p.fill === 'reset' ? '' : hexOfSwatch(p.fill)) : before.bg;
          const linked = p.text !== undefined ? !!p.link : !!before.ln;
          const fg = p.tcolor ? swatchHex(p.tcolor) : ((p.text !== undefined || p.fill) ? swatchHex(textColorFor(newBg, linked)) : undefined);
          const ch = { a: p.addr };
          if (p.text !== undefined) ch.v = p.link ? `=HYPERLINK("${p.link.replace(/"/g, '')}","${p.text.replace(/"/g, "'")}")` : p.text;
          if (p.fill) ch.bg = p.fill === 'reset' ? null : hexOfSwatch(p.fill);
          if (fg !== undefined) ch.fg = fg;
          const done = []; if ('v' in ch) done.push('text'); if ('bg' in ch) done.push('fill'); if ('fg' in ch) done.push('text color');
          return { ch, rec: { tab: tabName, gid, addr: p.addr, before: { t: before.raw, bg: before.bg, fg: before.fg, ln: before.ln }, desc: describe(p), reasons: p.reasons, done } };
        });
        const res = await fastWrite(writer, tabName, recs.map((r) => r.ch), true);
        if (!res.ok) throw new Error(`Fast writer failed: ${res.error || 'no answer'}. Nothing was written. Fix it in "Fast writer" or clear it to use the slow (clicking) way.`);
        recs.forEach((r) => { allChanges.push(r.rec); ownCells.add(r.rec.addr); });
        GM_setValue(`lcc_lastrun:${SSID}`, { ts: Date.now(), changes: allChanges.filter((c) => !c.preview && !c.error) });
        GM_setValue(ownKey, Array.from(ownCells));
        log(`Fast writer wrote ${res.written} cell(s) in ${res.ms} ms.`);
      } else {
      ui.setBusy(true, 'Writing to the sheet - please do not click or type until this finishes.');
      if (!opts.preview) { ui.progress('Formatting the whole tab: Arial 9, wrap, center, middle'); await applyBaseFormat(`A1:AD${CONFIG.MAX_ROW}`, log); }
      let n = 0;
      for (const p of planned) {
        checkStop();
        n += 1; ui.progress(`Writing ${n}/${planned.length}: ${p.addr}`);
        if (!activeTabName().includes(tabName)) throw new Error(`The sheet tab changed while I was writing (now on "${activeTabName()}"). Stopped after ${n - 1} change(s); use Undo last run if needed.`);
        const before = cells[p.addr] || { raw: '', t: '', bg: '', fg: '', ln: '' };
        const rec = { tab: tabName, gid, addr: p.addr, before: { t: before.raw, bg: before.bg, fg: before.fg, ln: before.ln }, desc: describe(p), reasons: p.reasons, done: [] };
        try {
          if (p.text !== undefined) {
            const value = p.link ? `=HYPERLINK("${p.link.replace(/"/g, '')}","${p.text.replace(/"/g, "'")}")` : p.text;
            await writeText(p.addr, value); rec.done.push('text');
          }
          if (p.fill) { await setColor(p.addr, 'fill', p.fill); rec.done.push('fill'); }
          // text color follows the fill: white only on dark red or Patrick's blue, links blue, everything else black
          const newBg = p.fill ? (p.fill === 'reset' ? '' : hexOfSwatch(p.fill)) : before.bg;
          const linked = p.text !== undefined ? !!p.link : !!before.ln;
          const want = textColorFor(newBg, linked);
          const haveFg = before.fg === '#ffffff' ? SWATCH.WHITE : (before.fg === '#1155cc' ? SWATCH.LINKBLUE : SWATCH.BLACK);
          const tc = p.tcolor ? (p.tcolor === haveFg && !p.fill ? null : p.tcolor) : (p.fill && want !== haveFg ? want : null);
          if (tc) { await setColor(p.addr, 'text', tc); rec.done.push('text color'); }
          ownCells.add(p.addr);
        } catch (e) {
          rec.error = e.message; log(`  !! ${p.addr}: ${e.message}`);
        }
        allChanges.push(rec);
        // save progress after every cell so "Undo last run" works even if the run is stopped or the page reloads
        GM_setValue(`lcc_lastrun:${SSID}`, { ts: Date.now(), changes: allChanges.filter((c) => !c.preview && !c.error) });
        GM_setValue(ownKey, Array.from(ownCells));
      }
      GM_setValue(ownKey, Array.from(ownCells));
      ui.setBusy(false);
      }

      // ---- verify ----
      if (planned.length) {
        log('Verifying...'); await sleep(3500);
        const after = await readSheet(gid);
        planned.forEach((p) => {
          const x = after[p.addr] || { t: '', bg: '', fg: '' };
          const want = p.text !== undefined ? clean(p.text) : null;
          const okText = want === null || clean(x.t) === want;
          const okFill = !p.fill || x.bg === hexOfSwatch(p.fill) || ((p.fill === SWATCH.WHITE || p.fill === 'reset') && isWhiteBg(x.bg));
          if (!okText || !okFill) report.left(`VERIFY: ${p.addr} did not come out as planned (text "${x.t}", fill ${x.bg || 'none'}). Please look at it.`);
        });
      }
    }
    GM_setValue(`lcc_lastrun:${SSID}`, { ts: Date.now(), changes: allChanges.filter((c) => !c.preview && !c.error) });
    return { range, changes: allChanges, left: report.leftList };
  }
  function swatchHex(name) {
    if (!name || name === 'reset') return null;
    if (name === 'black') return '#000000';
    if (name === 'white') return '#ffffff';
    return hexOfSwatch(name) || null;
  }
  // Sends all changes to the Lead Table's "Lead check writer" Apps Script in one request.
  function fastWrite(writer, tab, changes, formatTab) {
    return new Promise((resolve) => {
      GM_xmlhttpRequest({
        method: 'POST', url: writer.url, timeout: 120000,
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        data: JSON.stringify({ key: writer.key, ssid: SSID, tab, format: !!formatTab, changes }),
        onload: (r) => { try { resolve(JSON.parse(r.responseText)); } catch (e) { resolve({ ok: false, error: `bad answer (${r.status})` }); } },
        onerror: () => resolve({ ok: false, error: 'could not reach the writer' }),
        ontimeout: () => resolve({ ok: false, error: 'the writer took too long' })
      });
    });
  }
  function hexOfSwatch(name) { if (/^#[0-9a-f]{6}$/i.test(name || '')) return name.toLowerCase(); const e = Object.entries(PALETTE).find(([, n]) => n === name); return e ? e[0] : ''; }
  function describe(p) {
    const parts = [];
    if (p.text !== undefined) parts.push(`text "${p.text}"${p.link ? ' (linked)' : ''}`);
    if (p.fill) parts.push(p.fill === 'reset' ? 'fill cleared' : `fill ${p.fill}`);
    if (p.tcolor) parts.push(`text color ${p.tcolor}`);
    return parts.join(', ');
  }
  async function undoLastRun(ui) {
    const last = GM_getValue(`lcc_lastrun:${SSID}`, null);
    if (!last || !last.changes.length) { ui.log('Nothing to undo.'); return; }
    const writer = GM_getValue('lcc_writer', null);
    if (writer && writer.url) {
      const byTab = {};
      last.changes.forEach((c) => {
        const b = c.before; const ch = { a: c.addr };
        if (c.done.includes('text')) ch.v = b.ln ? `=HYPERLINK("${b.ln.replace(/"/g, '')}","${clean(b.t).replace(/"/g, "'")}")` : b.t.replace(/\s+$/, '');
        if (c.done.includes('fill')) ch.bg = isWhiteBg(b.bg) ? null : b.bg;
        if (c.done.includes('text color')) ch.fg = b.fg || null;
        (byTab[c.tab] = byTab[c.tab] || []).unshift(ch);
      });
      for (const [tab, chs] of Object.entries(byTab)) {
        const res = await fastWrite(writer, tab, chs, false);
        ui.log(res.ok ? `Undo: put back ${res.written} cell(s) on ${tab}.` : `Undo failed on ${tab}: ${res.error}`);
        if (!res.ok) return;
      }
      GM_setValue(`lcc_lastrun:${SSID}`, { ts: Date.now(), changes: [] });
      ui.log('Undo finished.');
      return;
    }
    ui.setBusy(true, 'Undoing the last run - please do not click or type.');
    const changes = last.changes.slice().reverse();
    let n = 0;
    for (const c of changes) {
      checkStop();
      n += 1; ui.progress(`Undo ${n}/${changes.length}: ${c.addr}`);
      try {
        await switchToTab(c.tab);
        const b = c.before;
        if (c.done.includes('text')) {
          const value = b.ln ? `=HYPERLINK("${b.ln.replace(/"/g, '')}","${clean(b.t).replace(/"/g, "'")}")` : b.t.replace(/\s+$/, '');
          await writeText(c.addr, value);
        }
        if (c.done.includes('fill')) await setColor(c.addr, 'fill', isWhiteBg(b.bg) ? 'reset' : (PALETTE[b.bg] || 'reset'));
        if (c.done.includes('text color')) await setColor(c.addr, 'text', b.fg ? (PALETTE[b.fg] || 'reset') : 'reset');
        ui.log(`  restored ${c.addr}`);
      } catch (e) { ui.log(`  !! could not restore ${c.addr}: ${e.message}`); }
    }
    ui.setBusy(false);
    GM_setValue(`lcc_lastrun:${SSID}`, { ts: Date.now(), changes: [] });
    ui.log('Undo finished.');
  }

  // =====================================================================================
  // UI
  // =====================================================================================
  function buildUI() {
    const btn = document.createElement('button');
    btn.textContent = 'Lead check';
    btn.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:2147483000;background:#1a73e8;color:#fff;border:0;border-radius:20px;padding:10px 16px;font:bold 13px Arial,sans-serif;box-shadow:0 2px 8px rgba(0,0,0,.35);cursor:pointer';
    document.body.appendChild(btn);

    // Built with createElement only (no innerHTML): Google Sheets enforces Trusted Types.
    const el = (tag, style, text, attrs) => {
      const e = document.createElement(tag);
      if (style) e.style.cssText = style;
      if (text !== undefined && text !== null) e.textContent = text;
      Object.entries(attrs || {}).forEach(([k, v]) => { if (k === 'checked') e.checked = !!v; else e.setAttribute(k, v); });
      return e;
    };
    const panel = el('div', 'position:fixed;right:18px;bottom:64px;width:520px;max-height:80vh;z-index:2147483001;background:#fff;border:1px solid #bbb;border-radius:8px;box-shadow:0 4px 18px rgba(0,0,0,.35);font:13px Arial,sans-serif;color:#222;display:none;flex-direction:column');
    const head = el('div', 'padding:10px 12px;border-bottom:1px solid #ddd;display:flex;align-items:center;gap:8px;background:#f1f5fb;border-radius:8px 8px 0 0');
    head.appendChild(el('b', 'flex:1', `Lead calendar check - ${CONFIG.SPREADSHEETS[SSID]}`));
    head.appendChild(el('button', 'border:0;background:none;font-size:18px;cursor:pointer', '\u00d7', { 'data-act': 'close', title: 'Close' }));
    const opts = el('div', 'padding:10px 12px;display:flex;flex-wrap:wrap;gap:8px;align-items:center;border-bottom:1px solid #eee');
    const lDates = el('label', '', 'Dates ');
    lDates.appendChild(el('input', 'width:190px;padding:4px 6px', null, { 'data-f': 'dates', placeholder: '11/9-11/15 (blank = open tab)' }));
    const lPrev = el('label', '', null, { title: 'Shows what it would change without touching the sheet' });
    lPrev.appendChild(el('input', '', null, { type: 'checkbox', 'data-f': 'preview' })); lPrev.appendChild(document.createTextNode(' Preview only'));
    const lPast = el('label', '', null, { title: 'Also write paired / SELF GEN into empty manager cells on days that already passed' });
    lPast.appendChild(el('input', '', null, { type: 'checkbox', 'data-f': 'fillPast', checked: true })); lPast.appendChild(document.createTextNode(" Fill past days' paired/SELF GEN"));
    const lInc = el('label', '', null, { title: 'Also check days that are already over' });
    lInc.appendChild(el('input', '', null, { type: 'checkbox', 'data-f': 'includePast' })); lInc.appendChild(document.createTextNode(' Include past days'));
    opts.appendChild(lDates); opts.appendChild(lPrev); opts.appendChild(lPast); opts.appendChild(lInc);
    const bar = el('div', 'padding:8px 12px;display:flex;gap:8px;border-bottom:1px solid #eee');
    bar.appendChild(el('button', 'background:#1a73e8;color:#fff;border:0;border-radius:4px;padding:7px 14px;font-weight:bold;cursor:pointer', 'RUN', { 'data-act': 'run' }));
    bar.appendChild(el('button', 'background:#000;color:#fff;border:0;border-radius:4px;padding:7px 12px;font-weight:bold;cursor:pointer', 'STOP', { 'data-act': 'stop' }));
    bar.appendChild(el('button', 'border:1px solid #bbb;background:#fff;border-radius:4px;padding:7px 12px;cursor:pointer', 'Undo last run', { 'data-act': 'undo' }));
    bar.appendChild(el('button', 'border:1px solid #bbb;background:#fff;border-radius:4px;padding:7px 12px;cursor:pointer', 'Copy report', { 'data-act': 'copy' }));
    bar.appendChild(el('button', 'border:1px solid #1a73e8;color:#1a73e8;background:#fff;border-radius:4px;padding:7px 12px;cursor:pointer', 'Fast writer', { 'data-act': 'writer', title: 'Set up the one-click Google writer (see the setup guide)' }));
    bar.appendChild(el('span', 'flex:1;align-self:center;color:#555', '', { 'data-f': 'status' }));
    const logPre = el('pre', 'margin:0;padding:10px 12px;overflow:auto;flex:1;white-space:pre-wrap;font:12px/1.4 Consolas,monospace;background:#fafafa;border-radius:0 0 8px 8px;min-height:120px;max-height:55vh', '', { 'data-f': 'log' });
    panel.appendChild(head); panel.appendChild(opts); panel.appendChild(bar); panel.appendChild(logPre);
    document.body.appendChild(panel); panelEl = panel;
    const q = (sel) => panel.querySelector(`[data-f="${sel}"]`);
    const logEl = q('log'); const statusEl = q('status');
    let reportText = '';
    const ui = {
      log(s) { logEl.textContent += `${s}\n`; logEl.scrollTop = logEl.scrollHeight; },
      progress(s) { statusEl.textContent = s; },
      setBusy(on, msg) {
        if (on && !overlayEl) {
          overlayEl = document.createElement('div');
          overlayEl.style.cssText = 'position:fixed;inset:0;z-index:2147482999;background:rgba(255,255,255,.12);cursor:wait';
          const note = document.createElement('div');
          note.textContent = msg || 'Working...';
          note.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);background:#c62828;color:#fff;padding:8px 16px;border-radius:6px;font:bold 13px Arial,sans-serif;box-shadow:0 2px 8px rgba(0,0,0,.4)';
          overlayEl.appendChild(note);
          const stopB = document.createElement('button');
          stopB.textContent = 'STOP';
          stopB.style.cssText = 'position:fixed;top:12px;left:calc(50% + 230px);background:#000;color:#fff;border:2px solid #fff;border-radius:6px;padding:7px 16px;font:bold 13px Arial,sans-serif;cursor:pointer;z-index:2147483002';
          stopB.onclick = (e) => { e.stopPropagation(); stopRequested = true; note.textContent = 'Stopping after the current cell...'; };
          overlayEl.appendChild(stopB);
          document.body.appendChild(overlayEl);
        } else if (!on && overlayEl) { overlayEl.remove(); overlayEl = null; }
        if (!on) statusEl.textContent = '';
      }
    };
    const cal = GM_getValue('lcc_calendars', null);
    ui.log(cal && cal.list ? `Calendar list saved ${Math.round((Date.now() - cal.ts) / 3600000)} h ago (${cal.list.length} calendars). Open the AccuLynx calendar page to refresh it.` : 'No AccuLynx calendar list yet - open https://my.acculynx.com/calendar once, then come back.');
    ui.log(GM_getValue('lcc_writer', null) ? 'Fast writer: ON (all changes are written in one go).' : 'Fast writer: off - set it up with the "Fast writer" button to make runs much faster.');
    ui.log('Script version 1.18.10.');
    ui.log('Enter dates (or leave blank for the tab that is open) and press RUN.');

    let running = false;
    panel.addEventListener('click', async (ev) => {
      const act = ev.target.getAttribute('data-act'); if (!act) return;
      if (act === 'close') { panel.style.display = 'none'; return; }
      if (act === 'copy') { GM_setClipboard(reportText || logEl.textContent); statusEl.textContent = 'Copied.'; setTimeout(() => { statusEl.textContent = ''; }, 1500); return; }
      if (act === 'writer') {
        const cur = GM_getValue('lcc_writer', null) || {};
        const url = prompt('Paste the Lead check writer web app link (ends with /exec). Leave empty to turn the fast writer off.', cur.url || '');
        if (url === null) return;
        if (!clean(url)) { GM_setValue('lcc_writer', null); ui.log('Fast writer turned off - the script will click the sheet instead.'); return; }
        const key = prompt('Paste the secret word you put in the writer script (WRITER_KEY).', cur.key || '');
        if (key === null) return;
        GM_setValue('lcc_writer', { url: clean(url), key: clean(key) });
        const t = await fastWrite({ url: clean(url), key: clean(key) }, '', [], false);
        ui.log(t.ok ? 'Fast writer is connected.' : `Fast writer saved, but the test failed: ${t.error}`);
        return;
      }
      if (act === 'stop') { if (running) { stopRequested = true; statusEl.textContent = 'Stopping after the current cell...'; } return; }
      if (running) return;
      running = true; stopRequested = false;
      try {
        if (act === 'undo') { if (confirm('Put back every cell changed by the last run?')) await undoLastRun(ui); }
        if (act === 'run') {
          logEl.textContent = ''; reportText = '';
          const opts = { dates: q('dates').value, preview: q('preview').checked, fillPast: q('fillPast').checked, includePast: q('includePast').checked };
          const res = await runCheck(opts, ui);
          reportText = formatReport(res, opts);
          ui.log('\n================ REPORT ================\n' + reportText);
        }
      } catch (e) {
        ui.setBusy(false);
        ui.log(`\nSTOPPED: ${e.message}`);
      } finally { running = false; }
    });
    btn.addEventListener('click', () => { panel.style.display = panel.style.display === 'none' ? 'flex' : 'none'; });
  }
  function formatReport(res, opts) {
    const lines = [];
    lines.push(`Lead calendar check - ${CONFIG.SPREADSHEETS[SSID]} - ${isoDate(res.range.start)} to ${isoDate(res.range.end)}${opts.preview ? ' (PREVIEW, nothing changed)' : ''}`);
    const changed = res.changes.filter((c) => !c.error);
    const failed = res.changes.filter((c) => c.error);
    lines.push(`\nCHANGED (${changed.length})`);
    if (!changed.length) lines.push('  nothing');
    changed.forEach((c) => lines.push(`  ${c.tab} ${c.addr}: ${c.desc} - ${c.reasons.join('; ')}`));
    if (failed.length) { lines.push(`\nFAILED (${failed.length})`); failed.forEach((c) => lines.push(`  ${c.tab} ${c.addr}: ${c.desc} - ${c.error}`)); }
    lines.push(`\nLEFT FOR YOU (${res.left.length})`);
    if (!res.left.length) lines.push('  nothing');
    res.left.forEach((s) => lines.push(`  ${s}`));
    return lines.join('\n');
  }

  // wait for the Sheets UI to be ready
  let waited = 0;
  const readyTimer = setInterval(() => {
    waited += 1;
    if (document.querySelector('#t-name-box') && document.querySelector('.docs-sheet-tab')) { clearInterval(readyTimer); buildUI(); }
    else if (waited > 60) clearInterval(readyTimer);
  }, 1000);
})();
