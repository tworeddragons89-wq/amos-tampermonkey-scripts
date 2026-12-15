// ==UserScript==
// @name         Amos Owner & Phone Lookup (AccuLynx)
// @namespace    amos-exteriors
// @version      1.0.11
// @updateURL    https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/owner-phone-lookup.user.js
// @downloadURL  https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/owner-phone-lookup.user.js
// @description  One-click button next to the customer name on an AccuLynx job. Finds the owner on onX Hunt, matching phone numbers on White Pages, and posts the result as a new comment.
// @match        https://my.acculynx.com/*
// @match        https://webmap.onxmaps.com/*
// @match        https://www.whitepages.com/*
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_deleteValue
// @grant        GM_openInTab
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  const JOB_KEY = 'owl_job';
  const POS_KEY = 'owl_pos';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const getJob = () => GM_getValue(JOB_KEY, null);
  const setJob = (patch) => {
    const j = getJob();
    if (!j) return null;
    const n = Object.assign({}, j, patch);
    GM_setValue(JOB_KEY, n);
    return n;
  };
  async function waitFor(fn, timeout = 15000, step = 250) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      let v;
      try { v = fn(); } catch (e) { v = null; }
      if (v) return v;
      await sleep(step);
    }
    return null;
  }

  /* ===================== PURE HELPERS (unit tested) ===================== */
  const SUFFIX = { DRIVE: 'Dr', STREET: 'St', AVENUE: 'Ave', ROAD: 'Rd', LANE: 'Ln', COURT: 'Ct', CIRCLE: 'Cir', BOULEVARD: 'Blvd', PLACE: 'Pl', TERRACE: 'Ter', TRAIL: 'Trl', PARKWAY: 'Pkwy', HIGHWAY: 'Hwy', SQUARE: 'Sq', NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W' };
  const ENTITY_RE = /\b(LLC|L L C|INC|CORP|CORPORATION|LP|LTD|CO|COMPANY|TRUST|TR|TRUSTEE|ESTATE|BANK|CHURCH|HOLDINGS|PROPERTIES|PROPERTY|INVESTMENTS?|REALTY|ASSOC|ASSOCIATION|PARTNERS|PARTNERSHIP|LIVING|HOMES|ENTERPRISES|MANAGEMENT)\b/;
  const NAME_SUFFIX = new Set(['JR', 'SR', 'II', 'III', 'IV']);

  function nameTokens(s) {
    return String(s || '').toUpperCase().replace(/[^A-Z\s]/g, ' ').split(/\s+/).filter((t) => t && !NAME_SUFFIX.has(t));
  }
  // Owner words, plus each pair of neighbours joined ("DE-HHALLENN" -> DE, HHALLENN, DEHHALLENN)
  // so hyphenated or split names still match how White Pages writes them.
  function ownerTokenSet(ownerRaw) {
    const t = nameTokens(ownerRaw);
    const set = new Set(t);
    for (let i = 0; i + 1 < t.length; i++) set.add(t[i] + t[i + 1]);
    return set;
  }
  // True when the onX owner string names one person (no "&", AND, ETUX, ETAL ... co-owner)
  function isSingleOwner(ownerRaw) {
    const o = String(ownerRaw || '').toUpperCase();
    if (!o.trim() || isEntityOwner(o)) return false;
    return !/&|\bAND\b|\bETUX\b|\bETAL\b|\bETVIR\b|;|\//.test(o);
  }
  function isEntityOwner(ownerRaw) {
    return ENTITY_RE.test(String(ownerRaw || '').toUpperCase().replace(/[.,]/g, ' '));
  }
  // A White Pages person matches when both their first and last name appear in the onX owner string.
  function personMatchesOwner(personName, ownerRaw) {
    const set = ownerTokenSet(ownerRaw);
    const t = nameTokens(personName);
    if (t.length < 2) return false;
    return set.has(t[0]) && set.has(t[t.length - 1]);
  }
  function streetSlug(street) {
    return String(street || '').replace(/[.,#]/g, '').trim().split(/\s+/).map((w) => SUFFIX[w.toUpperCase()] || w).join('-');
  }
  function citySlug(city) {
    return String(city || '').trim().replace(/\s+/g, '-');
  }
  function wpAddressUrl(j) {
    return 'https://www.whitepages.com/address/' + streetSlug(j.street) + '/' + citySlug(j.city) + '-' + j.state;
  }
  function normAddr(s) {
    return String(s || '').toUpperCase().replace(/[^A-Z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  // Same house number and same street name, ignoring N/North style directions and suffixes
  // ("324 N MAIN ST" matches "324 North Main Street").
  const DIRS = new Set(['N', 'S', 'E', 'W', 'NE', 'NW', 'SE', 'SW', 'NORTH', 'SOUTH', 'EAST', 'WEST']);
  function streetCore(tokens, numIdx) {
    let j = numIdx + 1;
    while (j < tokens.length - 1 && DIRS.has(tokens[j])) j++;
    return tokens[j];
  }
  function addressMatches(a, jobStreet) {
    const A = normAddr(a).split(' ');
    const B = normAddr(jobStreet).split(' ');
    if (!A.length || !B.length || !B[0]) return false;
    const aIdx = A.indexOf(B[0]);
    if (aIdx < 0) return false;
    const want = streetCore(B, 0);
    const got = streetCore(A, aIdx);
    return !!want && want === got;
  }
  function parseOnxCard(text) {
    const lines = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);
    const o = lines.indexOf('Owner');
    const t = lines.indexOf('Tax Address');
    if (o < 0) return null;
    return {
      owner: lines[o + 1] || '',
      tax: t >= 0 ? lines[t + 1] || '' : '',
      county: (lines.indexOf('County') >= 0 && lines[lines.indexOf('County') + 1]) || '',
    };
  }
  const PHONE_RE = /\(\d{3}\)\s?\d{3}-\d{4}/g;
  const MASKED_RE = /\(\d{3}\)\s?[•*]{3}\s?[•*]{4}/g;
  // Reads "Cell Phone / Landline" blocks from a White Pages address-page card.
  function parseCardPhones(text) {
    const lines = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);
    const out = { phones: [], masked: 0 };
    let label = '';
    for (const l of lines) {
      if (/^cell phones?$/i.test(l)) { label = 'cell'; continue; }
      if (/^landlines?$/i.test(l)) { label = 'landline'; continue; }
      if (/^email address$/i.test(l)) { label = ''; continue; }
      if (!label) continue;
      const m = l.match(PHONE_RE);
      if (m) m.forEach((p) => out.phones.push({ num: p, label }));
      else if (MASKED_RE.test(l)) { out.masked++; MASKED_RE.lastIndex = 0; }
    }
    return out;
  }
  // Reads the Landlines / Cell Phones section of a White Pages person page.
  function parsePersonPhones(text) {
    const t = String(text || '');
    const start = t.search(/Landlines/i);
    if (start < 0) return { phones: [], locked: 0, masked: 0 };
    let end = t.slice(start).search(/\bEmails\b/);
    const seg = t.slice(start, end > 0 ? start + end : start + 700);
    const parts = seg.split(/Cell Phones/i);
    const phones = [];
    (parts[0].match(PHONE_RE) || []).forEach((p) => phones.push({ num: p, label: 'landline' }));
    (parts[1] || '').match(PHONE_RE) && (parts[1].match(PHONE_RE) || []).forEach((p) => phones.push({ num: p, label: 'cell' }));
    let locked = 0;
    (seg.match(/See (\d+) More/gi) || []).forEach((s) => { locked += parseInt(s.replace(/\D/g, ''), 10) || 0; });
    const hasAllPhones = /See All Phones/i.test(seg);
    return { phones, locked, masked: hasAllPhones ? 1 : 0 };
  }
  function dedupePhones(list) {
    const seen = new Set();
    const out = [];
    list.forEach((p) => { if (!seen.has(p.num)) { seen.add(p.num); out.push(p); } });
    return out;
  }
  function buildComment(job, dateStr) {
    const L = [];
    // Banner depends only on onX Hunt listing a single person as owner
    if (job.taxMatch && isSingleOwner(job.owner)) L.push('ONLY ONE OWNER LISTED');
    L.push('OWNER & PHONE LOOKUP - ' + dateStr);
    L.push('Job address: ' + job.addrLine);
    if (job.onxUnverified) {
      L.push('Owner (onX Hunt): NOT CONFIRMED - no parcel near this address on the map has this house as its tax address (closest one: ' + job.nearestTax + '). The owner may live elsewhere (rental) - check the county record.');
    } else {
      L.push('Owner (onX Hunt): ' + (job.owner || 'not found'));
    }
    if (job.tax) {
      L.push('Owner tax address: ' + job.tax + (job.taxMatch ? ' (matches job address)' : ' (DIFFERENT from job address - owner may rent it out or live elsewhere)'));
    }
    if (job.onxNote) L.push(job.onxNote);
    const wp = job.wp || {};
    if (job.stage === 'skip_wp') {
      L.push('White Pages: not searched (' + (job.skipReason || 'no usable owner name') + ').');
    } else if (job.stage === 'wp_blocked') {
      L.push('White Pages: blocked by a human check - phone numbers were NOT pulled. The White Pages tab is left open for you.');
    } else if (job.stage === 'wp_failed') {
      L.push('White Pages: could not read results (' + (wp.reason || 'unknown') + '). The White Pages tab is left open for you.');
    } else {
      const res = wp.results || [];
      if (!res.length) {
        L.push('White Pages: no listing matched the owner name at this address.');
      } else {
        L.push('White Pages (name and address match):');
        res.forEach((r) => {
          const nums = dedupePhones(r.phones || []);
          let line = '- ' + r.name + ': ' + (nums.length ? nums.map((p) => p.num + ' (' + p.label + ')').join(', ') : 'no numbers visible');
          if (!r.addrMatch) line += ' [White Pages current address differs]';
          L.push(line);
        });
      }
    }
    return L.join('\n');
  }
  /* =================== END PURE HELPERS =================== */

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { isSingleOwner, nameTokens, personMatchesOwner, isEntityOwner, streetSlug, wpAddressUrl, addressMatches, parseOnxCard, parseCardPhones, parsePersonPhones, buildComment, dedupePhones };
    return;
  }

  const host = location.hostname;
  if (host === 'my.acculynx.com') acculynxSide();
  else if (host === 'webmap.onxmaps.com') onxSide();
  else if (host === 'www.whitepages.com') wpSide();

  /* ============================ ACCULYNX SIDE ============================ */
  function acculynxSide() {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'OWNER LOOKUP';
    btn.title = 'Click: find owner (onX Hunt) + phones (White Pages) and post a comment. Drag to move.';
    Object.assign(btn.style, {
      position: 'fixed', zIndex: 2147483000, display: 'none', padding: '5px 12px', border: 'none', borderRadius: '14px',
      background: '#f58220', color: '#fff', font: 'bold 12px Arial, sans-serif', cursor: 'grab', boxShadow: '0 2px 6px rgba(0,0,0,.35)',
      userSelect: 'none', whiteSpace: 'nowrap',
    });
    document.body.appendChild(btn);

    let saved = GM_getValue(POS_KEY, null);
    let running = false;

    function nameEl() {
      return document.querySelector('[ax-test-read="job-overview-wrapper__contact-name"]');
    }
    function onJobPage() {
      return /^\/jobs\/[0-9a-f-]{36}/i.test(location.pathname);
    }
    function place() {
      if (!onJobPage()) { btn.style.display = 'none'; return; }
      if (saved) {
        btn.style.display = 'block';
        btn.style.left = Math.min(Math.max(0, saved.x), innerWidth - 60) + 'px';
        btn.style.top = Math.min(Math.max(0, saved.y), innerHeight - 30) + 'px';
        return;
      }
      const n = nameEl();
      if (!n) { btn.style.display = 'none'; return; }
      const r = n.getBoundingClientRect();
      if (!r.width) { btn.style.display = 'none'; return; }
      btn.style.display = 'block';
      btn.style.left = r.right + 14 + 'px';
      btn.style.top = r.top + r.height / 2 - btn.offsetHeight / 2 + 'px';
    }
    setInterval(place, 400);
    addEventListener('resize', place);

    // Drag (a move of more than 4 px counts as a drag, not a click)
    let drag = null;
    btn.addEventListener('mousedown', (e) => {
      const r = btn.getBoundingClientRect();
      drag = { sx: e.clientX, sy: e.clientY, ox: r.left, oy: r.top, moved: false };
      btn.style.cursor = 'grabbing';
      e.preventDefault();
    });
    addEventListener('mousemove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
      if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
      if (drag.moved) {
        saved = { x: drag.ox + dx, y: drag.oy + dy };
        btn.style.left = saved.x + 'px';
        btn.style.top = saved.y + 'px';
      }
    });
    addEventListener('mouseup', () => {
      if (!drag) return;
      const moved = drag.moved;
      drag = null;
      btn.style.cursor = 'grab';
      if (moved) GM_setValue(POS_KEY, saved);
      else start();
    });

    function status(t, color) {
      btn.textContent = t;
      btn.style.background = color || '#f58220';
    }
    function reset(delay) {
      setTimeout(() => { running = false; status('OWNER LOOKUP'); }, delay || 0);
    }

    function readJobFromPage() {
      const n = nameEl();
      if (!n) return null;
      const anchors = [...document.querySelectorAll('.job-address a[href*="maps.google.com"], a[href*="maps.google.com/maps?q="]')];
      for (const a of anchors) {
        const box = a.querySelector('div');
        const streetEl = box && box.querySelector('div');
        const spans = box ? [...box.querySelectorAll(':scope > span')].map((x) => x.textContent.trim().replace(/,$/, '')) : [];
        const st = streetEl ? streetEl.textContent.replace(/\s+/g, ' ').trim() : '';
        if (st && spans.length >= 3 && /^[A-Z]{2}$/.test(spans[1])) {
          const city = spans[0], state = spans[1], zip = (spans[2] || '').slice(0, 5);
          return { street: st, city, state, zip, jobName: n.textContent.trim(), addrLine: st + ', ' + city + ', ' + state + ' ' + zip };
        }
      }
      // Second layout: street is a plain text node inside the link, city is a span, "ST 12345" follows as text.
      for (const a of anchors) {
        const tn = [...a.childNodes].find((c) => c.nodeType === 3 && c.textContent.trim());
        const cityEl = a.querySelector('span[ng-show*="Address.City"]');
        const m = (a.textContent || '').replace(/\s+/g, ' ').match(/\b([A-Z]{2})\s+(\d{5})/);
        if (tn && cityEl && m) {
          const st = tn.textContent.replace(/\s+/g, ' ').trim();
          const city = cityEl.textContent.trim().replace(/,$/, '');
          if (st && city) return { street: st, city, state: m[1], zip: m[2], jobName: n.textContent.trim(), addrLine: st + ', ' + city + ', ' + m[1] + ' ' + m[2] };
        }
      }
      return null;
    }

    async function start() {
      if (running) return;
      if (!onJobPage()) return;
      const info = readJobFromPage();
      if (!info) { status('No address found', '#c0392b'); reset(3000); return; }
      running = true;
      const tabs = {};
      try {
        GM_setValue(JOB_KEY, Object.assign({ stage: 'onx', created: Date.now() }, info));
        status('1/3 Finding owner on onX...');
        tabs.onx = GM_openInTab('https://webmap.onxmaps.com/hunt', { active: true, insert: true, setParent: true });
        let j = await waitFor(() => { const x = getJob(); return x && ['onx_done', 'onx_failed'].includes(x.stage) ? x : null; }, 150000, 1000);
        if (!j || j.stage === 'onx_failed') {
          status('onX failed: ' + ((j && j.onxNote) || 'timed out'), '#c0392b');
          reset(8000);
          return; // onX tab stays open so Andrew can see it
        }
        try { tabs.onx.close(); } catch (e) {}

        if (!j.owner || isEntityOwner(j.owner)) {
          setJob({ stage: 'skip_wp', skipReason: j.onxUnverified ? 'owner not confirmed' : !j.owner ? 'no owner found' : 'owner looks like a company or trust' });
        } else {
          setJob({ stage: 'wp', wp: { phase: 'address', results: [] } });
          status('2/3 Checking White Pages...');
          tabs.wp = GM_openInTab(wpAddressUrl(j), { active: true, insert: true, setParent: true });
          j = await waitFor(() => { const x = getJob(); return x && ['wp_done', 'wp_blocked', 'wp_failed'].includes(x.stage) ? x : null; }, 150000, 1000);
          if (!j) { setJob({ stage: 'wp_failed', wp: { reason: 'timed out' } }); }
          else if (j.stage === 'wp_done') { try { tabs.wp.close(); } catch (e) {} }
        }

        status('3/3 Posting comment...');
        const finalJob = getJob();
        const text = buildComment(finalJob, new Date().toLocaleDateString('en-US'));
        const ok = await postComment(text);
        if (ok) {
          status('Comment posted ✓', '#2e8b57');
          GM_deleteValue(JOB_KEY);
        } else {
          status('Could not post comment', '#c0392b');
          try { await navigator.clipboard.writeText(text); } catch (e) {}
        }
        reset(6000);
      } catch (e) {
        console.error('[Owner Lookup]', e);
        status('Error - see console', '#c0392b');
        reset(6000);
      }
    }

    function visible(e) { return e && e.offsetParent !== null; }

    // The visible new-comment box (AccuLynx's current comment form; the old hidden one is ignored)
    const commentBox = () => [...document.querySelectorAll('textarea')].find((t) => visible(t) && /(ax|accu)-textarea__(input|textarea)/.test(t.className));

    async function postComment(text) {
      if (!commentBox()) {
        const msgs = [...document.querySelectorAll('a')].find((a) => visible(a) && /^\s*Messages\b/.test(a.textContent));
        if (msgs) msgs.click();
        await sleep(1500);
      }
      const tab = await waitFor(() => [...document.querySelectorAll('[class*="ax-tabs__tab"]')].find((d) => visible(d) && d.textContent.trim() === 'Comment'), 10000);
      if (tab) tab.click();
      await sleep(1200);
      const ta = await waitFor(commentBox, 10000);
      if (!ta) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      ta.focus();
      setter.call(ta, text);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      ta.dispatchEvent(new Event('change', { bubbles: true }));
      await sleep(700);
      const findPost = () => {
        let c = ta, b = null;
        for (let i = 0; i < 8 && c && !b; i++) {
          c = c.parentElement;
          if (c) b = [...c.querySelectorAll('button')].find((x) => visible(x) && x.textContent.trim() === 'Post' && !x.disabled);
        }
        return b;
      };
      const postBtn = await waitFor(findPost, 8000);
      if (!postBtn) return false;
      postBtn.click();
      const marker = 'OWNER & PHONE LOOKUP';
      const posted = await waitFor(() => (!document.body.contains(ta) || ta.value === '') && document.body.innerText.includes(marker), 15000, 500);
      return !!posted;
    }
  }

  /* ============================== onX SIDE ============================== */
  async function onxSide() {
    let j = getJob();
    if (!j || j.stage !== 'onx' || j.onxClaimed || Date.now() - j.created > 5 * 60 * 1000) return;
    setJob({ onxClaimed: true });
    const fail = (msg) => setJob({ stage: 'onx_failed', onxNote: msg });
    try {
      const box = await waitFor(() => [...document.querySelectorAll('input')].find((i) => i.offsetParent !== null && /search/i.test(i.placeholder || i.getAttribute('aria-label') || '')), 25000);
      if (!box) return fail('onX search box not found (are you signed in to onX?)');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      box.focus();
      setter.call(box, j.addrLine);
      box.dispatchEvent(new Event('input', { bubbles: true }));
      // onX only runs its address search after key events, so send them too
      ['keydown', 'keypress', 'keyup'].forEach((t) => box.dispatchEvent(new KeyboardEvent(t, { key: '7', code: 'Digit7', bubbles: true })));

      const num = j.street.split(/\s+/)[0];
      const row = await waitFor(() => {
        const els = [...document.querySelectorAll('li, [role="option"], button, a, div')].filter((e) => {
          const t = (e.innerText || '').toLowerCase();
          return t.includes(num) && t.includes('united states') && !t.includes('search map for') && t.length < 160;
        });
        els.sort((a, b) => a.innerText.length - b.innerText.length);
        return els[0];
      }, 15000);
      if (!row) return fail('address result not found in onX search');
      row.click();

      await waitFor(() => /\/query\//.test(location.pathname), 10000);
      await sleep(5000); // let the map finish flying to the pin before clicking

      const cv = document.querySelector('canvas.mapboxgl-canvas');
      if (!cv) return fail('onX map did not load');
      const r = cv.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const click = (x, y) => {
        const o = { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true };
        ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach((t) => cv.dispatchEvent(new (t.startsWith('pointer') ? PointerEvent : MouseEvent)(t, o)));
      };
      // The address pin is often a few houses off, so search outward from it (nearest first)
      // for the parcel whose tax address is the job address. Stop at the first match.
      const pts = [];
      for (let dx = -150; dx <= 150; dx += 24) for (let dy = -150; dy <= 150; dy += 24) if (dx * dx + dy * dy <= 150 * 150) pts.push([dx, dy + 6]);
      pts.sort((p, q) => p[0] * p[0] + p[1] * p[1] - (q[0] * q[0] + q[1] * q[1]));
      const deadline = Date.now() + 75000;
      let first = null, hit = null, lastSig = '';
      for (const [dx, dy] of pts) {
        if (Date.now() > deadline) break;
        click(cx + dx, cy + dy);
        const card = await waitFor(() => {
          const c = parseOnxCard((document.querySelector('main') || document.body).innerText);
          return c && c.owner && c.owner + '|' + c.tax !== lastSig ? c : null;
        }, 650, 100);
        if (!card) continue;
        lastSig = card.owner + '|' + card.tax;
        if (!first) first = card;
        if (addressMatches(card.tax, j.street)) { hit = card; break; }
      }
      if (hit) {
        setJob({ stage: 'onx_done', owner: hit.owner, tax: hit.tax, county: hit.county, taxMatch: true, onxNote: '' });
      } else if (first) {
        // Never name an owner we could not tie to this house (could be the neighbor, or an owner who lives elsewhere)
        setJob({ stage: 'onx_done', owner: '', tax: '', taxMatch: false, onxUnverified: true, nearestTax: first.tax });
      } else {
        return fail('no parcel with an owner found near the address pin');
      }
    } catch (e) {
      console.error('[Owner Lookup onX]', e);
      fail('onX error: ' + e.message);
    }
  }

  /* =========================== WHITE PAGES SIDE =========================== */
  async function wpSide() {
    const j = getJob();
    if (!j || !['wp', 'wp_person'].includes(j.stage) || Date.now() - j.created > 10 * 60 * 1000) return;

    const isBlocked = () => {
      const t = (document.title + ' ' + (document.body ? document.body.innerText.slice(0, 1500) : '')).toLowerCase();
      return /captcha|are you a human|verify you are|press (&|and) hold|access denied|unusual traffic|just a moment|checking your browser/.test(t) ||
        !!document.querySelector('#px-captcha, iframe[src*="captcha"], iframe[src*="recaptcha"], iframe[src*="hcaptcha"]');
    };
    const blocked = () => setJob({ stage: 'wp_blocked' });
    const failWith = (reason) => setJob({ stage: 'wp_failed', wp: Object.assign({}, (getJob() || {}).wp, { reason }) });

    try {
      await sleep(1500);
      if (isBlocked()) {
        // a quick "checking your browser" page clears by itself; only a block that stays counts
        const cleared = await waitFor(() => !isBlocked() || document.querySelector('a[href*="/name/"]'), 30000, 500);
        if (!cleared) return blocked();
      }

      if (j.stage === 'wp' && location.pathname.startsWith('/address/')) {
        const ready = await waitFor(() => (document.querySelector('a[href*="/name/"]') ? 'ok' : null), 30000);
        if (!ready) return isBlocked() ? blocked() : failWith('address page had no residents list');
        const seen = new Set();
        const matches = [];
        // Only the "Owners & Residents" list for this address (not the neighbors further down the page)
        const heading = [...document.querySelectorAll('h1,h2,h3,h4,div,span,p')].find((e) => e.children.length === 0 && /^owners\s*&\s*residents$/i.test(e.textContent.trim()));
        const endEl = [...document.querySelectorAll('a,button,div,span')].find((e) => e.children.length <= 2 && /^view all owner, resident/i.test(e.textContent.trim()));
        const FOLLOW = Node.DOCUMENT_POSITION_FOLLOWING;
        const resLinks = [...document.querySelectorAll('a[href*="/name/"]')].filter((a) => (!heading || (heading.compareDocumentPosition(a) & FOLLOW)) && (!endEl || (a.compareDocumentPosition(endEl) & FOLLOW)));
        const residentCount = heading && endEl ? new Set(resLinks.map((a) => a.href)).size : null;
        resLinks.forEach((a) => {
          const name = a.textContent.trim();
          const href = a.href;
          if (!name || seen.has(href) || !personMatchesOwner(name, j.owner)) return;
          seen.add(href);
          // Find this person's own card (smallest ancestor holding only this person's link)
          let card = a, best = a;
          for (let i = 0; i < 8 && card.parentElement; i++) {
            card = card.parentElement;
            const links = new Set([...card.querySelectorAll('a[href*="/name/"]')].map((x) => x.href));
            if (links.size > 1) break;
            best = card;
          }
          const cp = parseCardPhones(best.innerText);
          matches.push({ name, href, phones: cp.phones, masked: cp.masked, locked: 0, addrMatch: true });
        });
        if (!matches.length) return setJob({ stage: 'wp_done', wp: { phase: 'done', results: [], residentCount } });
        setJob({ stage: 'wp_person', wp: { phase: 'people', results: matches, idx: 0, residentCount } });
        location.href = matches[0].href;
        return;
      }

      if (j.stage === 'wp_person' && location.pathname.startsWith('/name/')) {
        const wp = j.wp;
        const ready = await waitFor(() => (/Landlines|Cell Phones|Contact Info/i.test(document.body.innerText) ? 'ok' : null), 30000);
        if (!ready) return isBlocked() ? blocked() : failWith('person page did not load');
        const text = document.body.innerText;
        const pp = parsePersonPhones(text);
        const cur = wp.results[wp.idx];
        cur.phones = dedupePhones((cur.phones || []).concat(pp.phones));
        cur.locked = pp.locked;
        cur.masked = Math.max(cur.masked || 0, pp.masked);
        cur.addrMatch = addressMatches(text.slice(0, 1500), j.street);
        wp.idx += 1;
        if (wp.idx < wp.results.length) {
          setJob({ wp });
          location.href = wp.results[wp.idx].href;
        } else {
          setJob({ stage: 'wp_done', wp });
        }
      }
    } catch (e) {
      console.error('[Owner Lookup WP]', e);
      failWith('error: ' + e.message);
    }
  }
})();
