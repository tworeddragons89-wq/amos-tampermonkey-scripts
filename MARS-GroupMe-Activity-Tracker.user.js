// ==UserScript==
// @name         MARS GroupMe Activity Tracker
// @namespace    amos-exteriors
// @version      0.6
// @description  Counts MARS team replies and team response time in GroupMe rep threads. Read-only: never posts anything.
// @match        https://web.groupme.com/*
// @updateURL    https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/MARS-GroupMe-Activity-Tracker.user.js
// @downloadURL  https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/MARS-GroupMe-Activity-Tracker.user.js
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @connect      script.google.com
// @connect      script.googleusercontent.com
// @run-at       document-idle
// ==/UserScript==
(function () {
  'use strict';
  const TEAM = ['Andrew Thomas', 'Jeffrey', 'Hannah Beaver', 'Stephanie McNichols', 'Steve Newkirk'];
  const SHORT = { 'Andrew Thomas': 'Andrew', 'Jeffrey': 'Jeffrey LeClaire', 'Hannah Beaver': 'Hannah', 'Stephanie McNichols': 'Stephanie', 'Steve Newkirk': 'Steve' };
  const ENDPOINT = 'https://script.google.com/a/macros/amosexteriors.com/s/AKfycbyWqIBNGTTfEFeeDocj3slRgNv6AaeTMT08lf1eJ6c7eHgUKPUM6cc4aNqq4kINHL4X/exec';
  const TOKEN = 'amos-mars-audit-7f3a91c2d5e84b06';
  const SKIP_CHATS = /^MARS Team/i;
  const DEF = { replyMin: 2, bhStart: 8, bhEnd: 17, days: [1, 2, 3, 4, 5, 6] };
  const cfg = () => Object.assign({}, DEF, JSON.parse(GM_getValue('cfg', '{}')));
  const load = () => JSON.parse(GM_getValue('msgs', '{}'));
  const save = (m) => GM_setValue('msgs', JSON.stringify(m));

  const TEAM_RX = { 'Andrew Thomas': /^andrew/i, 'Jeffrey': /jeffrey/i, 'Hannah Beaver': /^hannah beaver/i, 'Stephanie McNichols': /^stephanie mc/i, 'Steve Newkirk': /^steve newkirk/i };
  const teamName = (n) => TEAM.find((t) => TEAM_RX[t].test(n)) || null;

  function chatTitle() {
    const h = document.querySelector('[data-show-members]');
    return h ? h.innerText.split('\n')[0].trim() : '';
  }

  function scan() {
    const chat = chatTitle();
    if (!chat || SKIP_CHATS.test(chat)) return;
    const m = load();
    let changed = false;
    document.querySelectorAll('[data-message]').forEach(el => {
      const id = el.getAttribute('data-message-id');
      if (!id || m[id]) return;
      const row = el.parentElement;
      const t = row.querySelector('[data-message-time]');
      const d = row.querySelector('[data-message-date]');
      if (!t || !d) return;
      const lines = row.innerText.split('\n').map(s => s.trim()).filter(Boolean);
      const head = lines.find((l) => /\d{1,2}:\d{2}\s?[AP]M$/i.test(l)) || lines[0] || '';
      const sender = head.replace(/\d{1,2}:\d{2}\s?[AP]M.*$/i, '').trim();
      const ts = Date.parse(d.textContent.trim() + ' ' + t.textContent.trim());
      if (!sender || isNaN(ts)) return;
      if (ts < Date.now() - 8 * 864e5) return;
      m[id] = { c: chat, s: sender, t: ts, team: teamName(sender), sent: 0 };
      changed = true;
    });
    const rx = JSON.parse(GM_getValue('rx', '{}')); let rch = false;
    document.querySelectorAll('[data-message]').forEach((el) => {
      const id = el.getAttribute('data-message-id'); const mm = m[id]; if (!id || !mm) return;
      el.parentElement.querySelectorAll('button[aria-label^="React with"]').forEach((b) => {
        if (!/\d/.test(b.innerText)) return;
        const emo = b.getAttribute('aria-label').replace('React with ', '').trim();
        const tip = document.getElementById(b.getAttribute('aria-describedby') || '');
        if (!tip) return;
        tip.innerText.split(/,| and /).map((x) => x.trim()).forEach((nm) => {
          const p = teamName(nm); if (!p) return;
          const k = id + '-' + emo + '-' + p;
          if (!rx[k]) { rx[k] = { p: p, e: emo, t: mm.t, c: mm.c, sent: 0 }; rch = true; }
        });
      });
    });
    if (rch) GM_setValue('rx', JSON.stringify(rx));
    if (changed) save(m);
  }

  function inBH(ts, c) {
    const d = new Date(ts);
    return c.days.includes(d.getDay()) && d.getHours() >= c.bhStart && d.getHours() < c.bhEnd;
  }
  // business-hours minutes between a and b
  function bhMinutes(a, b, c) {
    let mins = 0;
    for (let t = a; t < b; t += 60000) if (inBH(t, c)) mins++;
    return mins;
  }

  function report(range) {
    const c = cfg(), m = load(), now = new Date();
    const start = new Date(now); start.setHours(0, 0, 0, 0);
    if (range === 'week') start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    if (range === 'month') start.setDate(1);
    const rows = Object.values(m).filter(x => x.t >= start.getTime()).sort((a, b) => a.t - b.t);
    const per = {}; TEAM.forEach(n => per[n] = 0);
    rows.forEach(x => { if (x.team) per[x.team]++; });
    const total = Object.values(per).reduce((a, b) => a + b, 0);
    // response time per chat
    const byChat = {}; rows.forEach(x => (byChat[x.c] = byChat[x.c] || []).push(x));
    const times = [];
    Object.values(byChat).forEach(list => {
      let pending = null;
      list.forEach(x => {
        if (x.team) { if (pending) { times.push(bhMinutes(pending.t, x.t, c)); pending = null; } }
        else if (!pending) pending = x;
      });
    });
    const avg = times.length ? times.reduce((a, b) => a + b, 0) / times.length : null;
    const med = times.length ? times.slice().sort((a, b) => a - b)[Math.floor(times.length / 2)] : null;
    const worst = times.length ? Math.max(...times) : null;
    return { per, total, avg, med, worst, n: times.length, est: total * c.replyMin, chats: Object.keys(byChat).length };
  }

  const fmt = (x) => x == null ? 'n/a' : (x >= 60 ? Math.floor(x / 60) + 'h ' + Math.round(x % 60) + 'm' : Math.round(x) + ' min');


  // ---- Shared sheet sync ----
  const gm = (opts) => new Promise((res, rej) => GM_xmlhttpRequest(Object.assign({ timeout: 60000,
    onload: (r) => { try { res(JSON.parse(r.responseText)); } catch (e) { rej(new Error('Bad reply from the shared sheet (check the Web App URL / sign-in)')); } },
    onerror: () => rej(new Error('Network error')), ontimeout: () => rej(new Error('Timed out')) }, opts)));
  let syncing = false, syncMsg = '';
  async function sync() {
    if (syncing || false) return; syncing = true;
    try {
      const m = load();
      const todo = Object.keys(m).filter((k) => !m[k].sent).slice(0, 200);
      if (todo.length) {
        const r = await gm({ method: 'POST', url: ENDPOINT, headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          data: JSON.stringify({ token: TOKEN, events: todo.map((k) => ({ id: 'gm-' + k, src: 'GM', ts: m[k].t, person: m[k].team || '', type: 'msg', where: m[k].c })) }) });
        if (!r.ok) throw new Error(r.error || 'rejected');
        const m2 = load(); todo.forEach((k) => { if (m2[k]) m2[k].sent = 1; }); save(m2);
      }
      const rxs = JSON.parse(GM_getValue('rx', '{}'));
      const rk = Object.keys(rxs).filter((k) => !rxs[k].sent).slice(0, 200);
      if (rk.length) {
        const r2 = await gm({ method: 'POST', url: ENDPOINT, headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          data: JSON.stringify({ token: TOKEN, events: rk.map((k) => ({ id: 'gmr-' + k, src: 'GM', ts: rxs[k].t, person: rxs[k].p, type: 'react', where: rxs[k].c + ' ' + rxs[k].e })) }) });
        if (!r2.ok) throw new Error(r2.error || 'rejected');
        const rx2 = JSON.parse(GM_getValue('rx', '{}')); rk.forEach((k) => { if (rx2[k]) rx2[k].sent = 1; }); GM_setValue('rx', JSON.stringify(rx2));
      }
      syncMsg = '';
    } catch (e) { syncMsg = 'Sync problem: ' + e.message; } finally { syncing = false; }
  }
  async function fetchReport(range) {
    if (false) throw new Error('Web App URL not set in the script yet');
    const r = await gm({ method: 'GET', url: ENDPOINT + '?action=report&token=' + TOKEN + '&range=' + range });
    if (!r.ok) throw new Error(r.error || 'rejected');
    return r;
  }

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
    await sync();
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
      (syncMsg ? `<div style="color:#b22;font-size:11px">${syncMsg}</div>` : '') +
      '<div style="margin-top:6px;color:#666;font-size:11px">Shared across everyone who has the script. A message counts once it has been seen in someone\'s open GroupMe tab.</div>' +
      '<div style="margin-top:6px"><a href="#" id="mars-set">settings</a></div>';
    box.querySelector('#mars-refresh').onclick = () => { try { scan(); } catch (e) {} draw(); };
    box.querySelectorAll('button[data-k]').forEach((b) => b.onclick = () => { range = b.dataset.k; draw(); });
    box.querySelector('#mars-set').onclick = (e) => {
      e.preventDefault();
      const v = prompt('Estimated minutes per GroupMe reply', String(c.replyMin));
      if (v && Number(v) > 0) { GM_setValue('cfg', JSON.stringify({ replyMin: Number(v) })); draw(); }
    };
  }
  document.body.appendChild(box); document.body.appendChild(btn);
  setInterval(scan, 5000); setInterval(sync, 30000); setInterval(() => { if (box.style.display !== "none") draw(); }, 20000); scan(); setTimeout(sync, 6000);
})();
