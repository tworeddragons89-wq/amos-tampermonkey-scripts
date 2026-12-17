// ==UserScript==
// @name         MARS Summary (view only)
// @namespace    amos-exteriors
// @version      1.0
// @description  Read-only MARS team activity summary: GroupMe replies, hearts/likes, response time, AccuLynx comments and leads, combined in one movable panel. Does not scan, post or change anything.
// @match        https://web.groupme.com/*
// @match        https://my.acculynx.com/*
// @updateURL    https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/MARS-Summary-View.user.js
// @downloadURL  https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/MARS-Summary-View.user.js
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @connect      script.google.com
// @connect      script.googleusercontent.com
// @run-at       document-idle
// ==/UserScript==
(function () {
  'use strict';
  if (window.top !== window.self) return;
  const ENDPOINT = 'https://script.google.com/a/macros/amosexteriors.com/s/AKfycbyWqIBNGTTfEFeeDocj3slRgNv6AaeTMT08lf1eJ6c7eHgUKPUM6cc4aNqq4kINHL4X/exec';
  const VIEW_TOKEN = 'amos-mars-view-c961b020e6c3ba5b'; // read-only key: can fetch the report, cannot write anything
  const EST = { gm: 2, comment: 3, other: 5, lead: 10 }; // minutes, high-end estimates
  const ROWS = [
    { name: 'Andrew Thomas', gm: 'Andrew Thomas' },
    { name: 'Jeffrey LeClaire', gm: 'Jeffrey', al: 'Jeffrey LeClaire' },
    { name: 'Hannah Beaver', gm: 'Hannah Beaver', al: 'Hannah Beaver' },
    { name: 'Stephanie McNicholas', gm: 'Stephanie McNichols' },
    { name: 'Steve Newkirk', gm: 'Steve Newkirk', al: 'Steve Newkirk' },
    { name: 'Mars 1', al: 'Mars 1' },
    { name: 'Mars 2', al: 'Mars 2' }
  ];
  // The panel is anchored on one 'left/top'; first time it sits at the bottom-left of the window.
  const POS_KEY = 'summary_pos';
  const getPos = () => { try { return JSON.parse(GM_getValue(POS_KEY, 'null')); } catch (e) { return null; } };
  const setPos = (p) => GM_setValue(POS_KEY, JSON.stringify(p));

  const fmt = (x) => x == null ? 'n/a' : (x >= 60 ? Math.floor(x / 60) + 'h ' + Math.round(x % 60) + 'm' : Math.round(x) + ' min');
  const req = (url) => new Promise((res, rej) => GM_xmlhttpRequest({ method: 'GET', url: url, timeout: 60000,
    onload: (r) => { try { res(JSON.parse(r.responseText)); } catch (e) { rej(new Error('Not signed into your Amos Google account in this Chrome')); } },
    onerror: () => rej(new Error('Network error')), ontimeout: () => rej(new Error('Timed out')) }));

  const wrap = document.createElement('div');
  wrap.style.cssText = 'position:fixed;z-index:2147483000;font:13px Arial,sans-serif;color:#111;';
  const panel = document.createElement('div');
  panel.style.cssText = 'display:none;position:absolute;left:0;bottom:34px;width:430px;max-width:94vw;background:#fff;border:1px solid #888;border-radius:8px;padding:0 10px 10px;box-shadow:0 2px 12px #0005;';
  const btn = document.createElement('button');
  btn.textContent = 'MARS Summary';
  btn.style.cssText = 'background:#124;color:#fff;border:0;border-radius:16px;padding:6px 14px;font:bold 12px Arial;cursor:grab;';
  wrap.appendChild(panel); wrap.appendChild(btn);
  document.body.appendChild(wrap);

  function place() {
    const p = getPos();
    if (p && typeof p.left === 'number') {
      wrap.style.left = Math.max(0, Math.min(p.left, innerWidth - 60)) + 'px';
      wrap.style.top = Math.max(0, Math.min(p.top, innerHeight - 34)) + 'px';
      wrap.style.bottom = 'auto';
    } else { wrap.style.left = '14px'; wrap.style.bottom = '20px'; wrap.style.top = 'auto'; }
  }
  place();

  // drag by the button or the panel's title bar; a click without movement toggles the panel
  function makeDrag(handle, isBtn) {
    handle.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      const r = wrap.getBoundingClientRect();
      const sx = e.clientX, sy = e.clientY, ox = r.left, oy = r.top; let moved = false;
      const mv = (ev) => {
        const dx = ev.clientX - sx, dy = ev.clientY - sy;
        if (!moved && Math.abs(dx) + Math.abs(dy) < 4) return;
        moved = true;
        wrap.style.bottom = 'auto'; wrap.style.top = Math.max(0, Math.min(oy + dy, innerHeight - 34)) + 'px';
        wrap.style.left = Math.max(0, Math.min(ox + dx, innerWidth - 60)) + 'px';
      };
      const up = () => {
        document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up);
        if (moved) setPos({ left: parseFloat(wrap.style.left), top: parseFloat(wrap.style.top) });
        else if (isBtn) toggle();
      };
      document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
      e.preventDefault();
    });
  }
  makeDrag(btn, true);

  let range = 'today', open = false, timer = null;
  function toggle() {
    open = !open; panel.style.display = open ? 'block' : 'none';
    if (open) { draw(); timer = setInterval(draw, 60000); } else { clearInterval(timer); }
  }

  async function draw() {
    let gm, al, err = '';
    try { [gm, al] = await Promise.all([req(ENDPOINT + '?action=report&token=' + VIEW_TOKEN + '&range=' + range), Promise.resolve(null)]); } catch (e) { err = e.message; }
    let body = '';
    if (err) body = '<div style="color:#b22;margin-top:8px">' + err + '</div>';
    else if (!gm.ok) body = '<div style="color:#b22;margin-top:8px">' + (gm.error || 'Report not available') + '</div>';
    else {
      const A = gm.al || {}, P = gm.gmPer || {}, R = gm.gmReact || {};
      let tg = 0, tr = 0, tc = 0, to = 0, tm = 0;
      const rows = ROWS.map((r) => {
        const g = r.gm ? (P[r.gm] || 0) : null, h = r.gm ? (R[r.gm] || 0) : null;
        const a = r.al ? (A[r.al] || { comments: 0, other: 0 }) : null;
        const c = a ? a.comments : null, o = a ? a.other : null;
        const mins = (g || 0) * EST.gm + (c || 0) * EST.comment + (o || 0) * EST.other;
        tg += g || 0; tr += h || 0; tc += c || 0; to += o || 0; tm += mins;
        const cell = (v) => '<td align=right>' + (v == null ? '<span style="color:#aaa">-</span>' : v) + '</td>';
        return '<tr><td>' + r.name + '</td>' + cell(g) + cell(h) + cell(c) + cell(o) + '<td align=right>' + fmt(mins) + '</td></tr>';
      }).join('');
      const leads = ((A['All leads'] || {}).leads) || 0;
      const resp = gm.resp || {};
      body = '<table style="width:100%;margin-top:8px;font-size:12px"><tr style="border-bottom:1px solid #999"><th align=left></th><th>GM replies</th><th>Hearts</th><th>AL comments</th><th>AL other</th><th>Est. time</th></tr>' + rows +
        '<tr style="border-top:1px solid #999"><td><b>Team</b></td><td align=right><b>' + tg + '</b></td><td align=right><b>' + tr + '</b></td><td align=right><b>' + tc + '</b></td><td align=right><b>' + to + '</b></td><td align=right><b>' + fmt(tm + leads * EST.lead) + '</b></td></tr></table>' +
        '<div style="margin-top:6px"><b>Team response time</b> (business hours): avg <b>' + fmt(resp.avg) + '</b>, median ' + fmt(resp.med) + ', slowest ' + fmt(resp.worst) + ' (' + (resp.n || 0) + ' answered)</div>' +
        '<div><b>New leads, whole company:</b> ' + leads + ' <span style="color:#666">(AccuLynx does not say who entered a lead)</span></div>' +
        '<div style="margin-top:6px;color:#666;font-size:11px">GM = GroupMe, AL = AccuLynx. Estimates: ' + EST.gm + ' min per GroupMe reply, ' + EST.comment + ' per comment, ' + EST.other + ' per other task, ' + EST.lead + ' per new lead. Counts only what teammates with the tracker scripts have seen. View only.</div>';
    }
    panel.innerHTML = '<div id="mars-sum-title" style="cursor:grab;font-weight:bold;padding:8px 0 4px;border-bottom:1px solid #ddd">MARS Summary - GroupMe + AccuLynx <span style="font-weight:normal;color:#888;font-size:11px">(drag to move)</span></div>' +
      '<div style="margin-top:6px">' + ['hour', 'today', 'week', 'month'].map((k) => '<button data-k="' + k + '" style="margin-right:4px;' + (k === range ? 'font-weight:bold' : '') + '">' + (k === 'hour' ? 'last hour' : k) + '</button>').join('') + '<button id="mars-sum-ref" style="margin-left:6px">Refresh</button></div>' + body;
    panel.querySelectorAll('button[data-k]').forEach((b) => { b.onclick = () => { range = b.dataset.k; draw(); }; });
    panel.querySelector('#mars-sum-ref').onclick = () => draw();
    makeDrag(panel.querySelector('#mars-sum-title'), false);
  }
  addEventListener('resize', place);
})();
