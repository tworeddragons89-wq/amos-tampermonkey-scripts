// ==UserScript==
// @name         MARS AccuLynx Audit
// @namespace    amos-exteriors
// @version      0.8
// @description  Audit button on the AccuLynx dashboard: counts Activity Feed events for Mars 1, Mars 2, Jeffrey LeClaire, Hannah Beaver and Steve Newkirk. Read-only.
// @match        https://my.acculynx.com/dashboard*
// @updateURL    https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/MARS-AccuLynx-Audit.user.js
// @downloadURL  https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/MARS-AccuLynx-Audit.user.js
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @connect      script.google.com
// @connect      script.googleusercontent.com
// @run-at       document-idle
// ==/UserScript==
(function () {
  'use strict';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  // ---- PARSER START (pure DOM reading; no network) ----
  function cyrb53(str, seed) {
    seed = seed || 0;
    let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
    for (let i = 0, ch; i < str.length; i++) {
      ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }

  // Turns the feed's "4 min" / "2 hr" into an approximate age. tol = how far off the guess could be.
  // Anything a day old or older is marked skip (it is not today's activity and its time is too fuzzy).
  function relAge(text) {
    const s = clean(text).toLowerCase();
    let m;
    if (!s) return { ms: 0, p: 'unknown', tol: 0, skip: true };
    if (/few seconds|just now|^now/.test(s)) return { ms: 15e3, p: '~1 min', tol: 150e3 };
    if (/^(a|an) minute/.test(s)) return { ms: 60e3, p: '~1 min', tol: 150e3 };
    if ((m = s.match(/^(\d+)\s*min/))) return { ms: m[1] * 60e3, p: '~1 min', tol: 150e3 };
    if (/^(a|an) hour/.test(s)) return { ms: 3600e3, p: '~30 min', tol: 46 * 60e3 };
    if ((m = s.match(/^(\d+)\s*h/))) return { ms: m[1] * 3600e3, p: '~1 hr', tol: 36 * 60e3 };
    return { ms: 0, p: 'older than a day', tol: 0, skip: true };
  }

  // IMPORTANT: AccuLynx never refreshes the "4 min" / "a few seconds" labels on the page. A label that
  // says "a few seconds" can still be sitting there an hour later. So an event's time must be worked out
  // from when the label first appeared on screen, not from the current time.
  const stamps = new WeakMap();
  function anchorOf(el, label) {
    if (!el) return Date.now();
    const rec = stamps.get(el);
    if (rec && rec.label === label) return rec.t;
    const fresh = { label: label, t: Date.now() };
    stamps.set(el, fresh);
    return fresh.t;
  }
  function stampAll() {
    document.querySelectorAll('#activity-feed .activity-time-stamp, #activity-feed .message-time').forEach((el) => {
      anchorOf(el, clean(el.textContent));
    });
  }
  // Estimated real time of the label on one element.
  function labelTs(el) {
    const label = textOf(el);
    const age = relAge(label);
    return age.skip ? 0 : anchorOf(el, label) - age.ms;
  }

  function sentToOf(node) {
    const strong = Array.from(node.querySelectorAll('strong')).find((e) => /sent to/i.test(e.textContent));
    if (!strong || !strong.parentElement) return '';
    return clean(strong.parentElement.textContent.replace(/sent to:?/i, ''))
      .replace(/\s+,/g, ',').replace(/^,\s*/, '').replace(/,\s*$/, '');
  }

  function splitJob(text) {
    const t = clean(text);
    const m = t.match(/^([A-Z]{1,4}-\d+):\s*(.*)$/);
    return m ? { job: m[1], customer: m[2] } : { job: '', customer: t };
  }

  function textOf(el) { return el ? clean(el.textContent) : ''; }

  // Keeps line breaks so long comments read the way they were written.
  function richText(el) {
    if (!el) return '';
    const raw = typeof el.innerText === 'string' && el.innerText ? el.innerText : el.textContent;
    return (raw || '').replace(/[ \t ]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n')
      .replace(/\s*Read (More|Less)\s*$/i, '').trim();
  }

  // Reads one <li> from the feed and returns its events (the item itself, plus any replies inside it).
  function parseItem(li, now) {
    const events = [];
    const rawType = textOf(li.querySelector('.activity-type'));
    const creator = textOf(li.querySelector('.activity-creator'));
    const jobInfo = splitJob(textOf(li.querySelector('.activity-job-info a')));
    const tsEl = li.querySelector('.activity-time-stamp');
    const tsLabel = textOf(tsEl);
    const age = relAge(tsLabel);
    const message = richText(li.querySelector('.activity-message'));
    const sentTo = sentToOf(li.querySelector('.right') || li);
    const base = { job: jobInfo.job, customer: jobInfo.customer, ts: anchorOf(tsEl, tsLabel) - age.ms, precision: age.p, tol: age.tol, skip: !!age.skip };
    const add = (o) => events.push(Object.assign({}, base, o));

    if (/^Comment by/i.test(rawType) || (!rawType && message)) {
      const dead = message.match(/^Job marked as Dead by (.+?)\.\s*Reason:\s*(.*)$/is);
      if (dead) add({ type: 'Job Marked Dead', person: clean(dead[1]) || creator, detail: 'Reason: ' + clean(dead[2]), sentTo: '' });
      else add({ type: 'Comment', person: creator, detail: message, sentTo: sentTo });
    } else if (/marked as Cancel/i.test(rawType)) {
      add({ type: 'Job Marked Cancelled', person: creator, detail: '', sentTo: '' });
    } else if (/^New Lead/i.test(rawType)) {
      const src = textOf(li.querySelector('.activity-leadsource'));
      const cat = textOf(li.querySelector('.activity-jobcategory'));
      add({ type: 'New Lead', person: creator, detail: [src, cat].filter(Boolean).join(' | '), sentTo: '' });
    } else if (/Approved/i.test(rawType)) {
      add({ type: 'Job Approved', person: creator, detail: message, sentTo: '' });
    } else if (/moved to|milestone|Lead moved/i.test(rawType)) {
      add({ type: 'Milestone Change', person: creator, detail: [rawType.replace(/:$/, ''), message].filter(Boolean).join(' - '), sentTo: '' });
    } else if (rawType) {
      add({ type: 'Other: ' + rawType.replace(/:$/, ''), person: creator, detail: message, sentTo: sentTo });
    }

    // Replies nested in the thread
    Array.from(li.querySelectorAll('.message-by')).forEach((byEl) => {
      let node = byEl;
      while (node && node !== li && (node.querySelectorAll('.message-by').length !== 1 || !node.querySelector('.message-time'))) {
        node = node.parentElement;
      }
      if (!node || node === li) return;
      const rEl = node.querySelector('.message-time');
      const rLabel = textOf(rEl);
      const rAge = relAge(rLabel);
      events.push({
        type: 'Reply', person: textOf(byEl), job: jobInfo.job, customer: jobInfo.customer,
        detail: richText(node.querySelector('.message-body')), sentTo: sentToOf(node),
        ts: anchorOf(rEl, rLabel) - rAge.ms, precision: rAge.p, tol: rAge.tol, skip: !!rAge.skip
      });
    });
    // Texts and emails sent from AccuLynx show up in the feed as comments with "To: (phone)" or "To: address".
    // Count them as their own kind of activity (shown under "Other"), not as a comment.
    events.forEach((e) => {
      if (e.type !== 'Comment' && e.type !== 'Reply') return;
      const d = e.detail || '';
      if (/\d{1,2}\/\d{1,2}\/\d{2,4}\s+\d{1,2}:\d{2}\s*[AP]M\s*To:\s*\(?\d{3}/i.test(d) || /^\s*To:\s*\(?\d{3}\)?[\s-]?\d{3}/i.test(d)) e.type = 'Text sent';
      else if (/\d{1,2}:\d{2}\s*[AP]M\s*To:\s*\S+@\S+/i.test(d)) e.type = 'Email sent';
    });
    return events;
  }

  // Reads the whole feed. Each event gets a "hash" of what it says/who/where (not when).
  function collect() {
    const now = Date.now();
    const lis = Array.from(document.querySelectorAll('#activity-feed li.activity'));
    let all = [];
    lis.forEach((li) => { all = all.concat(parseItem(li, now)); });
    all.forEach((e) => { e.hash = cyrb53([e.type, e.person, e.job, e.customer, e.detail, e.sentTo].join('|')); });
    return all;
  }

  // The same event can show up in several feed rows (threads are re-listed when someone replies),
  // and its "2 hr" label drifts as time passes. Two sightings are the same event when their estimated
  // times overlap. 'known' = { hash: [[ts, tol], ...] }
  function sameEvent(list, ts, tol) {
    return (list || []).some((k) => Math.abs(k[0] - ts) <= k[1] + tol);
  }
  function pickNew(events, known) {
    const fresh = [];
    const pending = {};
    events.forEach((e) => {
      if (e.skip) return;
      if (sameEvent(known[e.hash], e.ts, e.tol) || sameEvent(pending[e.hash], e.ts, e.tol)) return;
      (pending[e.hash] = pending[e.hash] || []).push([e.ts, e.tol]);
      e.key = e.hash + '-' + Math.round(e.ts);
      fresh.push(e);
    });
    return fresh;
  }
  // ---- PARSER END ----

  // ---- Who we audit ----
  const PEOPLE = [
    { name: 'Mars 1', re: /mars\s*1\b/i },
    { name: 'Mars 2', re: /mars\s*2\b/i },
    { name: 'Jeffrey LeClaire', re: /jeffrey|leclair/i },
    { name: 'Hannah Beaver', re: /hannah/i },
    { name: 'Steve Newkirk', re: /steve\s*newkirk|newkirk/i }
  ];
  const who = (p) => { const x = PEOPLE.find((q) => q.re.test(p || '')); return x ? x.name : null; };
  const ENDPOINT = 'https://script.google.com/a/macros/amosexteriors.com/s/AKfycbyWqIBNGTTfEFeeDocj3slRgNv6AaeTMT08lf1eJ6c7eHgUKPUM6cc4aNqq4kINHL4X/exec';
  const TOKEN = 'amos-mars-audit-7f3a91c2d5e84b06';
  const DEF = { commentMin: 3, leadMin: 10, otherMin: 5 };
  const cfg = () => Object.assign({}, DEF, JSON.parse(GM_getValue('cfg', '{}')));
  const KEY = 'events_v1';
  const load = () => { try { return JSON.parse(GM_getValue(KEY, '{}')); } catch (e) { return {}; } };
  const known = {}; // hash -> [[ts,tol]] built from storage

  function clickNewItems() {
    const el = Array.from(document.querySelectorAll('#activity-feed a, #activity-feed button, #activity-feed span, #activity-feed div'))
      .find((e) => e.children.length === 0 && /^View \d+ new items?$/i.test(clean(e.textContent)));
    if (el) { el.click(); return true; }
    return false;
  }
  async function expandAll() {
    let clicked = 0;
    document.querySelectorAll('#activity-feed .collapse-text-toggle').forEach((a) => { if (/^Read More$/i.test(clean(a.textContent))) { a.click(); clicked++; } });
    document.querySelectorAll('#activity-feed button').forEach((b) => {
      const m = clean(b.textContent).match(/^Show More Replies \((\d+)\)/i);
      if (m && Number(m[1]) > 0) { b.click(); clicked++; }
    });
    if (clicked) await sleep(1500);
  }

  // ---- Full-history reader (v0.8) ----
  // The dashboard only shows ~18 recent items, which is why the counts were far too low. AccuLynx's own feed
  // service lets us page backwards through the whole day/month, so we read that instead of the screen.
  const STATE = 'api_state';
  const utc = (d) => { if (!d) return 0; const t = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(d) ? d : d + 'Z'); return isNaN(t) ? 0 : t; };
  let apiMsg = '';
  async function feedPage(beforeMs) {
    const q = beforeMs ? '?startTime=' + encodeURIComponent(new Date(beforeMs).toISOString()) : '';
    const r = await fetch('/api/dashboard/GetActivityFeed' + q, { credentials: 'include' });
    if (!r.ok) throw new Error('AccuLynx feed ' + r.status);
    return (await r.json()).FeedItems || [];
  }
  function takeItem(store, it) {
    let n = 0;
    const add = (id, ts, name, job) => {
      const p = who(name);
      if (!p || !ts || store[id]) return;
      store[id] = { hash: 'api', ts: ts, tol: 0, p: p, type: 'Comment', job: job || '', sent: 0 };
      n++;
    };
    add('alx-' + it.Id, utc(it.Date), it.ActivityCreatorDisplayName, it.JobName);
    const reps = (it.Value && it.Value.JobMessages1) || [];
    reps.forEach((m) => {
      const cu = m.CompanyUser || {};
      add('alx-' + m.JobMessageId, utc(m.CreatedDate), cu.DisplayName || ((cu.FirstName || '') + ' ' + (cu.LastName || '')), it.JobName);
    });
    return n;
  }
  async function apiScan(store) {
    const st = (() => { try { return JSON.parse(GM_getValue(STATE, '{}')); } catch (e) { return {}; } })();
    const d = new Date(); const floor = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
    let added = 0;
    if (st.floor !== floor) { st.floor = floor; st.done = false; st.bf = 0; }
    try {
      let cur = 0, hi = st.hi || 0, newHi = hi;
      for (let i = 0; i < 12; i++) {
        const items = await feedPage(cur);
        if (!items.length) break;
        items.forEach((it) => { added += takeItem(store, it); newHi = Math.max(newHi, utc(it.Date)); });
        const oldest = utc(items[items.length - 1].Date);
        if (oldest <= hi - 120e3 || oldest < floor) break;
        cur = oldest;
      }
      st.hi = newHi;
      if (!st.done) {
        let bf = st.bf || Date.now();
        for (let i = 0; i < 40; i++) {
          const items = await feedPage(bf);
          if (!items.length) { st.done = true; break; }
          items.forEach((it) => { added += takeItem(store, it); });
          const oldest = utc(items[items.length - 1].Date);
          if (oldest >= bf) bf = bf - 1000; else bf = oldest;
          if (bf < floor) { st.done = true; break; }
        }
        st.bf = bf;
        apiMsg = st.done ? '' : 'Catching up on this month: back to ' + new Date(bf).toLocaleDateString() + '...';
      } else apiMsg = '';
    } catch (e) { apiMsg = 'Feed read problem: ' + e.message; }
    GM_setValue(STATE, JSON.stringify(st));
    return added;
  }

  let busy = false;
  async function scan() {
    if (busy) return; busy = true;
    try {
      stampAll();
      if (clickNewItems()) await sleep(1500);
      stampAll(); await expandAll(); stampAll();
      const store = load();
      Object.keys(known).forEach((k) => delete known[k]);
      Object.values(store).forEach((e) => { (known[e.hash] = known[e.hash] || []).push([e.ts, e.tol]); });
      const fresh = [];
      let added = await apiScan(store);
      fresh.forEach((e) => {
        const p = e.type === 'New Lead' ? 'All leads' : who(e.person);
        if (!p) return;
        store[e.key] = { hash: e.hash, ts: Math.round(e.ts), tol: e.tol, p: p, type: e.type, job: e.job, sent: 0 };
        added++;
      });
      const cutoff = Date.now() - 40 * 864e5;
      Object.keys(store).forEach((k) => { if (store[k].ts < cutoff) delete store[k]; });
      if (added) GM_setValue(KEY, JSON.stringify(store));
      await sync();
    } finally { busy = false; }
  }


  const gm = (opts) => new Promise((res, rej) => GM_xmlhttpRequest(Object.assign({ timeout: 60000,
    onload: (r) => { try { res(JSON.parse(r.responseText)); } catch (e) { rej(new Error('Bad reply from the shared sheet (check the Web App URL / sign-in)')); } },
    onerror: () => rej(new Error('Network error')), ontimeout: () => rej(new Error('Timed out')) }, opts)));
  let syncMsg = '';
  async function sync() {
    if (false) return;
    try {
      const st = load();
      const allTodo = Object.keys(st).filter((k) => !st[k].sent && k.indexOf('alx-') === 0);
      for (let off = 0; off < allTodo.length && off < 1200; off += 200) {
        const todo = allTodo.slice(off, off + 200);
        const r = await gm({ method: 'POST', url: ENDPOINT, headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          data: JSON.stringify({ token: TOKEN, events: todo.map((k) => ({ id: (k.indexOf('alx-') === 0 ? k : 'al-' + k), src: 'AL', ts: st[k].ts, person: st[k].p, type: st[k].type, where: st[k].job })) }) });
        if (!r.ok) throw new Error(r.error || 'rejected');
        const s2 = load(); todo.forEach((k) => { if (s2[k]) s2[k].sent = 1; }); GM_setValue(KEY, JSON.stringify(s2));
      }
      syncMsg = '';
    } catch (e) { syncMsg = 'Sync problem: ' + e.message; }
  }
  async function fetchReport(range) {
    if (false) throw new Error('Web App URL not set in the script yet');
    const r = await gm({ method: 'GET', url: ENDPOINT + '?action=report&token=' + TOKEN + '&range=' + range });
    if (!r.ok) throw new Error(r.error || 'rejected');
    return r;
  }

  function report(range) {
    const c = cfg(), store = load();
    const start = new Date(); start.setHours(0, 0, 0, 0);
    if (range === 'week') start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    if (range === 'month') start.setDate(1);
    const per = {};
    PEOPLE.forEach((p) => per[p.name] = { comments: 0, leads: 0, other: 0 });
    Object.values(store).filter((e) => e.ts >= start.getTime()).forEach((e) => {
      const r = per[e.p]; if (!r) return;
      if (e.type === 'Comment' || e.type === 'Reply') r.comments++;
      else if (e.type === 'New Lead') r.leads++;
      else r.other++;
    });
    return per;
  }
  const fmt = (x) => x >= 60 ? Math.floor(x / 60) + 'h ' + (x % 60) + 'm' : x + ' min';

  let range = 'today';
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;right:14px;bottom:60px;z-index:99999;width:340px;background:#fff;color:#111;border:1px solid #888;border-radius:8px;font:13px Arial;padding:10px;display:none;box-shadow:0 2px 12px #0005';
  const btn = document.createElement('button');
  btn.textContent = 'Audit';
  btn.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:99999;background:#b22;color:#fff;border:0;border-radius:16px;padding:6px 14px;font:bold 12px Arial;cursor:pointer';
  btn.onclick = async () => { box.style.display = box.style.display === 'none' ? 'block' : 'none'; if (box.style.display === 'block') { await scan(); draw(); } };
  async function draw() {
    const c = cfg();
    box.innerHTML = 'Loading...';
    await sync();
    let r, err = '';
    try { r = await fetchReport(range); } catch (e) { err = e.message; }
    let body;
    if (err) body = '<div style="color:#b22">' + err + '</div>';
    else {
      let tc = 0;
      const rows = PEOPLE.map((p) => {
        const v = (r.al || {})[p.name] || { comments: 0, leads: 0, other: 0 };
        const n = (v.comments || 0) + (v.leads || 0) + (v.other || 0); // every interaction counts as a comment
        tc += n;
        return `<tr><td>${p.name}</td><td align=right>${n}</td><td align=right>${fmt(n * c.commentMin)}</td></tr>`;
      }).join('');
      body = '<table style="width:100%;margin-top:8px;font-size:12px"><tr style="border-bottom:1px solid #999"><th align=left></th><th>Comments</th><th>Est. time</th></tr>' + rows +
        `<tr style="border-top:1px solid #999"><td><b>Team</b></td><td align=right><b>${tc}</b></td><td align=right><b>${fmt(tc * c.commentMin)}</b></td></tr></table>`;
    }
    box.innerHTML = '<div style="font-weight:bold;margin-bottom:6px">MARS AccuLynx Audit (shared, whole team)</div>' +
      ['hour', 'today', 'week', 'month'].map((k) => `<button data-k="${k}" style="margin-right:4px;${k === range ? 'font-weight:bold' : ''}">${k === 'hour' ? 'last hour' : k}</button>`).join('') + '<button id="mars-refresh" style="margin-left:6px">Refresh now</button>' + body +
      (syncMsg ? `<div style="color:#b22;font-size:11px">${syncMsg}</div>` : '') +
      (apiMsg ? '<div style="color:#555;font-size:11px">' + apiMsg + '</div>' : '') +
      `<div style="margin-top:6px;color:#666;font-size:11px">Every interaction (comments, replies, texts, emails and other activity) counts as a comment. Estimate: ${c.commentMin} min each. Reads AccuLynx's full activity feed for the month, so it no longer depends on what was on screen.</div>` +
      '<div style="margin-top:6px"><a href="#" id="mars-set">settings</a></div>';
    box.querySelector('#mars-refresh').onclick = () => { try { scan(); } catch (e) {} draw(); };
    box.querySelectorAll('button[data-k]').forEach((b) => b.onclick = () => { range = b.dataset.k; draw(); });
    box.querySelector('#mars-set').onclick = (e) => {
      e.preventDefault();
      const v = prompt('Minutes per comment, per new lead, per other event (comma separated)', [c.commentMin, c.leadMin, c.otherMin].join(','));
      if (v) { const [x, y, z] = v.split(',').map(Number); if (x > 0 && y > 0 && z > 0) { GM_setValue('cfg', JSON.stringify({ commentMin: x, leadMin: y, otherMin: z })); draw(); } }
    };
  }
  document.body.appendChild(box); document.body.appendChild(btn);
  new MutationObserver(() => stampAll()).observe(document.body, { childList: true, subtree: true });
  setTimeout(scan, 4000); setInterval(scan, 60000); setInterval(() => { if (box.style.display !== "none") draw(); }, 20000);
})();
