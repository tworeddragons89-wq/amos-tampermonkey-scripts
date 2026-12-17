// ==UserScript==
// @name         MARS GroupMe Activity Tracker
// @namespace    amos-exteriors
// @version      0.1
// @description  Counts MARS team replies and team response time in GroupMe rep threads. Read-only: never posts anything.
// @match        https://web.groupme.com/*
// @updateURL    https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/MARS-GroupMe-Activity-Tracker.user.js
// @downloadURL  https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/MARS-GroupMe-Activity-Tracker.user.js
// @grant        GM_getValue
// @grant        GM_setValue
// @run-at       document-idle
// ==/UserScript==
(function () {
  'use strict';
  const TEAM = ['Andrew Thomas', 'Jeffrey', 'Hannah Beaver', 'Stephanie McNichols', 'Steve Newkirk'];
  const SHORT = { 'Andrew Thomas': 'Andrew', 'Jeffrey': 'Jeffrey LeClaire', 'Hannah Beaver': 'Hannah', 'Stephanie McNichols': 'Stephanie', 'Steve Newkirk': 'Steve' };
  const SKIP_CHATS = /^MARS Team/i;
  const DEF = { replyMin: 2, bhStart: 8, bhEnd: 17, days: [1, 2, 3, 4, 5, 6] };
  const cfg = () => Object.assign({}, DEF, JSON.parse(GM_getValue('cfg', '{}')));
  const load = () => JSON.parse(GM_getValue('msgs', '{}'));
  const save = (m) => GM_setValue('msgs', JSON.stringify(m));

  const teamName = (n) => TEAM.find(t => n.toLowerCase().includes(t.toLowerCase().replace(' thomas', '')) && (t !== 'Jeffrey' || /jeffrey/i.test(n))) || null;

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
      const head = lines[0] || '';
      const sender = head.replace(/\d{1,2}:\d{2}\s?[AP]M.*$/i, '').trim();
      const ts = Date.parse(d.textContent.trim() + ' ' + t.textContent.trim());
      if (!sender || isNaN(ts)) return;
      m[id] = { c: chat, s: sender, t: ts, team: teamName(sender) };
      changed = true;
    });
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

  // ---- UI ----
  let range = 'today';
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;right:14px;bottom:70px;z-index:99999;width:300px;background:#fff;color:#111;border:1px solid #888;border-radius:8px;font:13px Arial;padding:10px;display:none;box-shadow:0 2px 12px #0005';
  const btn = document.createElement('button');
  btn.textContent = 'MARS';
  btn.style.cssText = 'position:fixed;right:14px;bottom:20px;z-index:99999;background:#b22;color:#fff;border:0;border-radius:16px;padding:6px 14px;font:bold 12px Arial;cursor:pointer';
  btn.onclick = () => { box.style.display = box.style.display === 'none' ? 'block' : 'none'; draw(); };
  function draw() {
    const r = report(range), c = cfg();
    box.innerHTML = '<div style="font-weight:bold;margin-bottom:6px">MARS GroupMe — rep threads</div>' +
      ['today', 'week', 'month'].map(k => `<button data-k="${k}" style="margin-right:4px;${k === range ? 'font-weight:bold' : ''}">${k}</button>`).join('') +
      '<table style="width:100%;margin-top:8px">' +
      TEAM.map(n => `<tr><td>${SHORT[n]}</td><td style="text-align:right">${r.per[n]}</td></tr>`).join('') +
      `<tr style="border-top:1px solid #999"><td><b>Team total replies</b></td><td style="text-align:right"><b>${r.total}</b></td></tr></table>` +
      `<div style="margin-top:6px">Team response time (business hrs): avg <b>${fmt(r.avg)}</b>, median ${fmt(r.med)}, slowest ${fmt(r.worst)} (${r.n} answered)</div>` +
      `<div>Est. time on replies: <b>${fmt(r.est)}</b> (${c.replyMin} min each)</div>` +
      '<div style="margin-top:6px;color:#666;font-size:11px">Only counts messages seen while this page was open. Leads entered / AccuLynx: coming next.</div>' +
      '<div style="margin-top:6px"><a href="#" id="mars-set">settings</a></div>';
    box.querySelectorAll('button[data-k]').forEach(b => b.onclick = () => { range = b.dataset.k; draw(); });
    box.querySelector('#mars-set').onclick = (e) => {
      e.preventDefault();
      const v = prompt('Minutes per GroupMe reply, business start hour, end hour (24h), comma separated', [c.replyMin, c.bhStart, c.bhEnd].join(','));
      if (v) { const [a, b, d] = v.split(',').map(Number); if (a > 0 && b >= 0 && d > b) { GM_setValue('cfg', JSON.stringify({ replyMin: a, bhStart: b, bhEnd: d })); draw(); } }
    };
  }
  document.body.appendChild(box); document.body.appendChild(btn);
  setInterval(scan, 5000); scan();
})();
