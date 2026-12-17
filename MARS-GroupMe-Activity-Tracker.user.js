// ==UserScript==
// @name         MARS GroupMe Activity Tracker
// @namespace    amos-exteriors
// @version      1.0
// @description  Counts MARS team replies, hearts/likes and response time across ALL GroupMe rep threads (reads your GroupMe account directly, in the background). Read-only: never posts anything.
// @match        https://web.groupme.com/*
// @updateURL    https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/MARS-GroupMe-Activity-Tracker.user.js
// @downloadURL  https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/MARS-GroupMe-Activity-Tracker.user.js
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @connect      script.google.com
// @connect      api.groupme.com
// @connect      script.googleusercontent.com
// @run-at       document-idle
// ==/UserScript==
(function () {
  'use strict';
  const TEAM = ['Andrew Thomas', 'Jeffrey', 'Hannah Beaver', 'Stephanie McNichols', 'Steve Newkirk'];
  const SHORT = { 'Andrew Thomas': 'Andrew', 'Jeffrey': 'Jeffrey LeClaire', 'Hannah Beaver': 'Hannah', 'Stephanie McNichols': 'Stephanie', 'Steve Newkirk': 'Steve' };
  // GroupMe user ids of the team (names differ thread to thread, ids do not)
  const UID = { '83224511': 'Andrew Thomas', '82062983': 'Jeffrey', '72156166': 'Jeffrey', '105365242': 'Hannah Beaver', '104690650': 'Stephanie McNichols', '130233220': 'Steve Newkirk', '30713359': 'Steve Newkirk' };
  const ENDPOINT = 'https://script.google.com/a/macros/amosexteriors.com/s/AKfycbyWqIBNGTTfEFeeDocj3slRgNv6AaeTMT08lf1eJ6c7eHgUKPUM6cc4aNqq4kINHL4X/exec';
  const TOKEN = 'amos-mars-audit-7f3a91c2d5e84b06';
  const SKIP_CHATS = /^MARS Team|Brag Board/i;
  const API = 'https://api.groupme.com/v3';
  const DEF = { replyMin: 2 };
  const cfg = () => Object.assign({}, DEF, JSON.parse(GM_getValue('cfg', '{}')));
  const KEY = 'gx2';
  const state = () => { try { return Object.assign({ last: {}, bf: {}, seen: {}, q: [], rr: 0 }, JSON.parse(GM_getValue(KEY, '{}'))); } catch (e) { return { last: {}, bf: {}, seen: {}, q: [], rr: 0 }; } };
  const saveState = (S) => GM_setValue(KEY, JSON.stringify(S));
  const teamOf = (uid, name) => UID[String(uid)] || ((/jeffrey|leclair/i.test(name || '') && !/tony/i.test(name || '')) ? 'Jeffrey' : null);

  // How far back we read history: the start of this month, but at least 8 days.
  function sinceTs() {
    const now = new Date(); const ms = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    return Math.min(ms, Date.now() - 8 * 864e5) / 1000;
  }
  const bigger = (a, b) => { try { return BigInt(a) > BigInt(b); } catch (e) { return String(a) > String(b); } };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  let status = '';
  async function api(path) {
    const tok = localStorage.getItem('access_token');
    if (!tok) throw new Error('GroupMe sign-in not found - reload GroupMe');
    const r = await fetch(API + path, { headers: { 'X-Access-Token': tok } });
    if (r.status === 304) return { messages: [] };
    if (!r.ok) throw new Error('GroupMe said ' + r.status);
    return (await r.json()).response;
  }
  async function listGroups() {
    let all = [];
    for (let p = 1; p < 8; p++) {
      const j = await api('/groups?per_page=100&omit=memberships&page=' + p);
      all = all.concat(j || []);
      if (!j || j.length < 100) break;
    }
    return all.filter((g) => !SKIP_CHATS.test(g.name || '')).map((g) => ({ id: g.id, name: g.name, lm: g.messages && g.messages.last_message_id, lmt: (g.messages && g.messages.last_message_created_at) || 0 }));
  }

  function take(S, g, m) {
    if (!m || m.system || m.sender_type !== 'user') return;
    const ts = m.created_at * 1000;
    const person = teamOf(m.user_id, m.name);
    const idm = 'gx-' + m.id;
    if (!S.seen[idm]) { S.seen[idm] = ts; S.q.push({ id: idm, src: 'GM', ts: ts, person: person || '', type: 'msg', where: g.name }); }
    let rs = (m.reactions || []).map((r) => ({ code: r.code || '\u{1F44D}', ids: r.user_ids || [] }));
    if (!rs.length && (m.favorited_by || []).length) rs = [{ code: '\u{1F44D}', ids: m.favorited_by }];
    rs.forEach((r) => r.ids.forEach((u) => {
      const p = teamOf(u, ''); if (!p) return;
      const idr = 'gxr-' + m.id + '-' + r.code + '-' + p;
      if (!S.seen[idr]) { S.seen[idr] = ts; S.q.push({ id: idr, src: 'GM', ts: ts, person: p, type: 'react', where: g.name + ' ' + r.code }); }
    }));
  }

  let running = false, progress = '';
  async function cycle() {
    if (running) return; running = true;
    try {
      const S = state(); const since = sinceTs();
      const groups = await listGroups();
      groups.sort((a, b) => b.lmt - a.lmt);
      let budget = 24, doneN = 0;
      const touched = {};
      for (const g of groups) {
        const bf = S.bf[g.id] || (S.bf[g.id] = { before: null, done: false });
        if (!bf.done && g.lmt && g.lmt < since) { bf.done = true; S.last[g.id] = g.lm; }
        if (!bf.done) {
          if (budget <= 0) continue;
          budget--; touched[g.id] = 1;
          const j = await api('/groups/' + g.id + '/messages?limit=100' + (bf.before ? '&before_id=' + bf.before : ''));
          const ms = (j.messages || []);
          ms.forEach((m) => { if (m.created_at >= since) take(S, g, m); if (!S.last[g.id] || bigger(m.id, S.last[g.id])) S.last[g.id] = m.id; });
          if (ms.length < 100 || ms[ms.length - 1].created_at < since) bf.done = true; else bf.before = ms[ms.length - 1].id;
          await sleep(250);
        } else if (g.lm && g.lm !== S.last[g.id]) {
          if (budget <= 0) continue;
          let guard = 0;
          while (g.lm !== S.last[g.id] && guard++ < 5 && budget > 0) {
            budget--; touched[g.id] = 1;
            const j = await api('/groups/' + g.id + '/messages?limit=100&after_id=' + (S.last[g.id] || ''));
            const ms = (j.messages || []).slice().sort((a, b) => a.created_at - b.created_at);
            if (!ms.length) { S.last[g.id] = g.lm; break; }
            ms.forEach((m) => { take(S, g, m); if (bigger(m.id, S.last[g.id] || '0')) S.last[g.id] = m.id; });
            if (ms.length < 100) { S.last[g.id] = bigger(g.lm, S.last[g.id]) ? g.lm : S.last[g.id]; break; }
            await sleep(250);
          }
        }
        if (bf.done) doneN++;
      }
      // Re-read recent threads a few at a time to catch hearts/likes added after the message was posted.
      const recent = groups.filter((g) => g.lmt > Date.now() / 1000 - 3 * 864e5 && !touched[g.id] && S.bf[g.id] && S.bf[g.id].done);
      for (let i = 0; i < 4 && recent.length && budget > 0; i++) {
        const g = recent[(S.rr + i) % recent.length]; budget--;
        const j = await api('/groups/' + g.id + '/messages?limit=100');
        (j.messages || []).forEach((m) => { if (m.created_at >= since) take(S, g, m); });
        await sleep(250);
      }
      S.rr = (S.rr + 4) % Math.max(1, recent.length);
      const cutoff = Date.now() - 40 * 864e5;
      Object.keys(S.seen).forEach((k) => { if (S.seen[k] < cutoff) delete S.seen[k]; });
      saveState(S);
      progress = doneN >= groups.length ? 'Reading all ' + groups.length + ' threads.' : 'Catching up on history: ' + doneN + ' of ' + groups.length + ' threads done.';
      status = '';
      await flush();
    } catch (e) { status = 'Problem: ' + e.message; } finally { running = false; }
  }

  // ---- Shared sheet sync ----
  const gm = (opts) => new Promise((res, rej) => GM_xmlhttpRequest(Object.assign({ timeout: 60000,
    onload: (r) => { try { res(JSON.parse(r.responseText)); } catch (e) { rej(new Error('Bad reply from the shared sheet (check the Web App URL / sign-in)')); } },
    onerror: () => rej(new Error('Network error')), ontimeout: () => rej(new Error('Timed out')) }, opts)));
  let syncMsg = '', flushing = false;
  async function flush() {
    if (flushing) return; flushing = true;
    try {
      for (let i = 0; i < 6; i++) {
        const S = state(); if (!S.q.length) break;
        const chunk = S.q.slice(0, 200);
        const r = await gm({ method: 'POST', url: ENDPOINT, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, data: JSON.stringify({ token: TOKEN, events: chunk }) });
        if (!r.ok) throw new Error(r.error || 'rejected');
        const S2 = state(); S2.q = S2.q.slice(chunk.length); saveState(S2);
      }
      syncMsg = '';
    } catch (e) { syncMsg = 'Sync problem: ' + e.message; } finally { flushing = false; }
  }
  async function fetchReport(range) {
    const r = await gm({ method: 'GET', url: ENDPOINT + '?action=report&token=' + TOKEN + '&range=' + range });
    if (!r.ok) throw new Error(r.error || 'rejected');
    return r;
  }
  const fmt = (x) => x == null ? 'n/a' : (x >= 60 ? Math.floor(x / 60) + 'h ' + Math.round(x % 60) + 'm' : Math.round(x) + ' min');

  // ---- UI ----
  let range = 'today';
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;right:14px;bottom:70px;z-index:99999;width:300px;background:#fff;color:#111;border:1px solid #888;border-radius:8px;font:13px Arial;padding:10px;display:none;box-shadow:0 2px 12px #0005';
  const btn = document.createElement('button');
  btn.textContent = 'MARS';
  btn.style.cssText = 'position:fixed;right:14px;bottom:20px;z-index:99999;background:#b22;color:#fff;border:0;border-radius:16px;padding:6px 14px;font:bold 12px Arial;cursor:pointer';
  btn.onclick = () => { box.style.display = box.style.display === 'none' ? 'block' : 'none'; draw(); };
  async function draw() {
    const c = cfg();
    box.innerHTML = 'Loading...';
    await flush();
    let r, err = '';
    try { r = await fetchReport(range); } catch (e) { err = e.message; }
    let body;
    if (err) body = '<div style="color:#b22">' + err + '</div>';
    else {
      const per = r.gmPer || {}; let total = 0, totalR = 0;
      const rows = TEAM.map((n) => { const v = per[n] || 0; total += v; const rr = (r.gmReact || {})[n] || 0; totalR += rr; return `<tr><td>${SHORT[n]}</td><td style="text-align:right">${v}</td><td style="text-align:right">${rr}</td></tr>`; }).join('');
      body = '<table style="width:100%;margin-top:8px"><tr style="border-bottom:1px solid #999"><th align=left></th><th>Replies</th><th>Hearts/likes</th></tr>' + rows +
        `<tr style="border-top:1px solid #999"><td><b>Team total replies</b></td><td style="text-align:right"><b>${total}</b></td><td style="text-align:right"><b>${totalR}</b></td></tr></table>` +
        `<div style="margin-top:6px">Team response time (business hrs): avg <b>${fmt(r.resp.avg)}</b>, median ${fmt(r.resp.med)}, slowest ${fmt(r.resp.worst)} (${r.resp.n} answered)</div>` +
        `<div>Est. time on replies: <b>${fmt(total * c.replyMin)}</b> (${c.replyMin} min each)</div>`;
    }
    box.innerHTML = '<div style="font-weight:bold;margin-bottom:6px">MARS GroupMe — rep threads (shared, whole team)</div>' +
      ['hour', 'today', 'week', 'month'].map((k) => `<button data-k="${k}" style="margin-right:4px;${k === range ? 'font-weight:bold' : ''}">${k === 'hour' ? 'last hour' : k}</button>`).join('') + '<button id="mars-refresh" style="margin-left:6px">Refresh now</button>' + body +
      (status || syncMsg ? `<div style="color:#b22;font-size:11px">${status || syncMsg}</div>` : '') + (progress ? `<div style="color:#666;font-size:11px">${progress}</div>` : '') +
      '<div style="margin-top:6px;color:#666;font-size:11px">Shared across everyone who has the script. Reads every rep thread in the background - no need to open them. </div>' +
      '<div style="margin-top:6px"><a href="#" id="mars-set">settings</a></div>';
    box.querySelector('#mars-refresh').onclick = () => { cycle().then(draw); };
    box.querySelectorAll('button[data-k]').forEach((b) => b.onclick = () => { range = b.dataset.k; draw(); });
    box.querySelector('#mars-set').onclick = (e) => {
      e.preventDefault();
      const v = prompt('Estimated minutes per GroupMe reply', String(c.replyMin));
      if (v && Number(v) > 0) { GM_setValue('cfg', JSON.stringify({ replyMin: Number(v) })); draw(); }
    };
  }
  document.body.appendChild(box); document.body.appendChild(btn);
  setInterval(cycle, 45000); setInterval(() => { if (box.style.display !== "none") draw(); }, 20000); setTimeout(cycle, 3000);
})();
