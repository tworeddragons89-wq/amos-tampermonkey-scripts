// ==UserScript==
// @name         Amos Sales Relay (GroupMe -> Google Chat)
// @namespace    amos-exteriors
// @version      1.0.9
// @description  Watches sales reps' personal GroupMe threads and instantly posts every new rep message to a Google Chat space, @mentioning everyone so they get notified.
// @match        https://web.groupme.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @grant        GM_registerMenuCommand
// @connect      api.groupme.com
// @connect      chat.googleapis.com
// @run-at       document-idle
// @updateURL    https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/sales-relay.user.js
// @downloadURL  https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/sales-relay.user.js
// ==/UserScript==

(function () {
  'use strict';

  // ---------- Settings ----------
  const POLL_SECONDS = 30;          // how often to check GroupMe
  const SEND_GAP_MS = 1100;         // Google Chat allows ~1 message/second per space
  const LEADER_TIMEOUT_MS = 45000;  // only one GroupMe tab relays at a time

  const TAB_ID = Math.random().toString(36).slice(2);
  const get = (k, d) => GM_getValue(k, d);
  const set = (k, v) => GM_setValue(k, v);

  // Everyone's messages are relayed. Names typed into "Names to skip" (empty by default) are left out.
  const skipList = () => get('skipNames', '');
  const RELAY_TAG = 'Sales';
  let running = false;
  function log(line) {
    const l = get('log', []);
    l.unshift(new Date().toLocaleTimeString() + '  ' + line);
    set('log', l.slice(0, 40));
    const el = document.getElementById('amos-relay-log');
    if (el) el.textContent = get('log', []).join('\n');
  }
  let lastStatus = 'Starting...';
  let meCache = null;

  // ---------- Network helpers ----------
  function request(method, url, headers, body) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method, url, headers: headers || {}, data: body || null, timeout: 20000, nocache: true,
        onload: resolve,
        onerror: () => reject(new Error('Network error')),
        ontimeout: () => reject(new Error('Timed out')),
      });
    });
  }

  async function groupme(path) {
    const sep = path.includes('?') ? '&' : '?';
    const r = await request('GET', 'https://api.groupme.com/v3' + path + sep + '_=' + Date.now(),
      { 'X-Access-Token': get('token', ''), 'Cache-Control': 'no-cache' });
    if (r.status === 304) return null;
    if (r.status === 401) throw new Error('GroupMe token was rejected - set it again');
    if (r.status < 200 || r.status >= 300) throw new Error('GroupMe error ' + r.status);
    return JSON.parse(r.responseText).response;
  }

  async function getMe() {
    if (!meCache) meCache = await groupme('/users/me');
    return meCache;
  }

  // The 3 relay scripts share one chat-list fetch (cached in the page for 25 s) so GroupMe is not asked 3x as often.
  async function listGroups() {
    try {
      const c = JSON.parse(localStorage.getItem('amosGroupsCache') || 'null');
      if (c && Date.now() - c.t < 25000 && c.data && c.data.length) return c.data;
    } catch (e) {}
    const all = [];
    for (let page = 1; page <= 20; page++) {
      const batch = await groupme('/groups?per_page=100&omit=memberships&page=' + page);
      if (!batch || !batch.length) break;
      all.push(...batch.map(g => ({ id: g.id, name: g.name, messages: { last_message_id: g.messages && g.messages.last_message_id } })));
      if (batch.length < 100) break;
    }
    try { localStorage.setItem('amosGroupsCache', JSON.stringify({ t: Date.now(), data: all })); } catch (e) {}
    return all;
  }

  function idLess(a, b) { // GroupMe ids are large numeric strings
    return a.length !== b.length ? a.length < b.length : a < b;
  }

  async function messagesAfter(groupId, afterId) {
    const out = [];
    let cursor = afterId;
    for (let i = 0; i < 10; i++) {
      const res = await groupme('/groups/' + groupId + '/messages?limit=100&after_id=' + cursor);
      const msgs = (res && res.messages) || [];
      if (!msgs.length) break;
      out.push(...msgs);
      cursor = msgs.reduce((max, m) => (idLess(max, m.id) ? m.id : max), cursor);
      if (msgs.length < 100) break;
    }
    out.sort((a, b) => (a.created_at - b.created_at) || (idLess(a.id, b.id) ? -1 : 1));
    return out;
  }

  // ---------- Which messages get relayed ----------
  function skipReason(m, me) {
    if (m.system || (m.sender_type && m.sender_type !== 'user')) return 'system/bot message';
    const excluded = skipList().split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    const name = (m.name || '').toLowerCase();
    if (excluded.some(x => name.includes(x))) return 'name on skip list';
    const atts = m.attachments || [];
    if (!(m.text || '').trim() && atts.length && atts.every(a => a.type === 'image' || a.type === 'linked_image' || a.type === 'video')) return 'photo only';
    return '';
  }

  function formatMessage(m, groupName, groupId) {
    const who = m.name || 'Someone';
    const lines = ['*' + who + '*' + (groupName && groupName.trim().toLowerCase() !== who.trim().toLowerCase() ? ' · ' + groupName : '')];
    if (m.text) lines.push(m.text);
    (m.attachments || []).forEach(a => {
      if (a.type === 'location') lines.push('https://maps.google.com/?q=' + a.lat + ',' + a.lng);
      else if (a.type === 'file') lines.push('(file in GroupMe)');
    });
    if (groupId) lines.push('https://web.groupme.com/chats/group/' + groupId);
    return lines.join('\n');
  }

  // ---------- Google Chat ----------
  async function postToChat(text, threadKey, overrideUrl) {
    let url = overrideUrl || get('webhook', '');
    const body = { text };
    if (threadKey && !overrideUrl && get('replyThreads', false)) {
      url += '&messageReplyOption=REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD';
      body.thread = { threadKey };
    }
    const r = await request('POST', url, { 'Content-Type': 'application/json; charset=UTF-8' }, JSON.stringify(body));
    if (r.status < 200 || r.status >= 300) throw new Error('Google Chat error ' + r.status + ' ' + (r.responseText || '').slice(0, 150));
  }

  async function flushQueue() {
    let queue = get('queue', []);
    while (queue.length) {
      const item = queue[0];
      try { await postToChat(item.text, item.threadKey, item.master ? get('masterWebhook', '') : ''); } // on failure the item stays queued for next check
      catch (e) { log('Google Chat refused the post: ' + e.message); throw e; }
      queue = get('queue', []);
      queue.shift();
      set('queue', queue);
      set('sentCount', get('sentCount', 0) + 1);
      await new Promise(r => setTimeout(r, SEND_GAP_MS));
    }
  }

  // ---------- Main loop ----------
  function isLeader() {
    const l = get('leader', null);
    const now = Date.now();
    if (!l || l.tab === TAB_ID || now - l.t > LEADER_TIMEOUT_MS) {
      set('leader', { tab: TAB_ID, t: now });
      return true;
    }
    return false;
  }

  async function tick() {
    if (running) return;
    if (!get('on', false)) { setStatus('OFF'); return; }
    if (!get('token', '') || !get('webhook', '')) { setStatus('Setup needed - open the panel'); return; }
    if (Date.now() < (window.__amosPauseUntil || 0)) { setStatus('Problem: GroupMe is rate-limiting - waiting a minute'); return; }
    if (!isLeader()) { setStatus('Another GroupMe tab is relaying'); return; }
    running = true;
    try {
      await flushQueue(); // retry anything that failed before
      const me = await getMe();
      const watchedAtStart = get('watched', {});
      const groups = await listGroups();
      if (!groups.length) throw new Error('GroupMe returned no chats');
      let found = 0;
      for (const g of groups) {
        if (!get('watched', {})[g.id]) continue; // always read fresh so a Save in the panel is never undone
        found++;
        const lastId = g.messages && g.messages.last_message_id;
        if (!lastId) continue;
        const seen = get('seen', {});
        if (!seen[g.id]) { seen[g.id] = lastId; set('seen', seen); log('Started watching ' + g.name); continue; }
        if (seen[g.id] === lastId || !idLess(seen[g.id], lastId)) continue;
        const msgs = await messagesAfter(g.id, seen[g.id]);
        log(g.name + ': ' + msgs.length + ' new message(s)');
        const queue = get('queue', []);
        for (const m of msgs) {
          const why = skipReason(m, me);
          if (why) log('  skipped ' + (m.name || '?') + ' (' + why + ')');
          else {
            const txt = formatMessage(m, g.name, g.id);
            queue.push({ text: txt, threadKey: 'groupme-' + g.id });
            if (get('masterWebhook', '')) queue.push({ text: '[' + RELAY_TAG + '] ' + txt, master: true });
            log('  queued ' + (m.name || '?'));
          }
          if (idLess(seen[g.id], m.id)) seen[g.id] = m.id;
        }
        if (!msgs.length) seen[g.id] = lastId;
        set('queue', queue);
        set('seen', seen);
      }
      if (found < Object.keys(watchedAtStart).length) log('Note: ' + (Object.keys(watchedAtStart).length - found) + ' chosen thread(s) not found in your GroupMe list');
      await flushQueue();
      setStatus('ON · last check ' + new Date().toLocaleTimeString() + ' · relayed ' + get('sentCount', 0));
    } catch (e) {
      if (/429/.test(e.message)) window.__amosPauseUntil = Date.now() + 60000;
      setStatus('Problem: ' + e.message + ' (will retry)');
      log('Problem: ' + e.message);
    } finally {
      running = false;
    }
  }

  // ---------- Panel UI ----------
  const btn = document.createElement('div');
  Object.assign(btn.style, {
    position: 'fixed', left: '12px', bottom: '12px', zIndex: 999999, padding: '8px 12px',
    borderRadius: '18px', font: '600 13px Arial, sans-serif', color: '#fff', cursor: 'pointer',
    boxShadow: '0 2px 6px rgba(0,0,0,.3)',
  });
  btn.title = 'Sales Relay - click for settings';
  btn.onclick = openPanel;
  btn.className = 'amos-relay-btn';
  document.body.appendChild(btn);

  // Hide/show all relay buttons (shared by the 3 relay scripts; remembered per browser)
  const isHidden = () => { try { return localStorage.getItem('amosRelayHidden') === '1'; } catch (e) { return false; } };
  function applyHidden() {
    const h = isHidden();
    document.querySelectorAll('.amos-relay-btn').forEach(b => { b.style.display = h ? 'none' : ''; });
    if (h) ['amos-relay-panel', 'amos-mkt-panel', 'amos-mars-panel'].forEach(id => { const p = document.getElementById(id); if (p) p.style.display = 'none'; });
    const t = document.getElementById('amos-relay-toggle');
    if (t) { t.textContent = h ? '\u25B8' : '\u25C2'; t.title = h ? 'Show relay buttons (Alt+Shift+R)' : 'Hide relay buttons (Alt+Shift+R)'; }
  }
  function toggleHidden() { try { localStorage.setItem('amosRelayHidden', isHidden() ? '0' : '1'); } catch (e) {} applyHidden(); }
  if (!document.getElementById('amos-relay-toggle')) {
    const t = document.createElement('div');
    t.id = 'amos-relay-toggle';
    Object.assign(t.style, {
      position: 'fixed', left: '0', bottom: '12px', zIndex: 1000000, width: '12px', padding: '8px 0',
      background: 'rgba(107,114,128,.55)', color: '#fff', font: '11px Arial, sans-serif', textAlign: 'center',
      borderRadius: '0 8px 8px 0', cursor: 'pointer', userSelect: 'none',
    });
    t.onclick = toggleHidden;
    document.body.appendChild(t);
    document.addEventListener('keydown', e => { if (e.altKey && e.shiftKey && e.code === 'KeyR') toggleHidden(); });
  }
  applyHidden();

  function setStatus(s) {
    lastStatus = s;
    const on = get('on', false);
    btn.textContent = '📣 Relay: ' + (on ? 'ON' : 'OFF');
    btn.style.background = on ? (s.startsWith('Problem') ? '#d97706' : '#16a34a') : '#6b7280';
    const el = document.getElementById('amos-relay-status');
    if (el) el.textContent = s;
  }

  function el(tag, text, style) {
    const e = document.createElement(tag);
    if (text) e.textContent = text;
    if (style) Object.assign(e.style, style);
    return e;
  }

  function button(label, fn) {
    const b = el('button', label, {
      margin: '4px 6px 4px 0', padding: '6px 10px', borderRadius: '6px', border: '1px solid #ccc',
      background: '#f3f4f6', cursor: 'pointer', font: '13px Arial',
    });
    b.onclick = fn;
    return b;
  }

  function openPanel() {
    closePanel();
    const p = el('div', null, {
      position: 'fixed', left: '12px', bottom: '56px', width: '380px', maxHeight: '75vh', overflow: 'auto',
      zIndex: 999999, background: '#fff', color: '#111', border: '1px solid #ccc', borderRadius: '10px',
      padding: '12px', font: '13px Arial, sans-serif', boxShadow: '0 4px 16px rgba(0,0,0,.25)',
    });
    p.id = 'amos-relay-panel';
    p.appendChild(el('div', 'Sales Relay → Google Chat', { fontWeight: 'bold', fontSize: '15px', marginBottom: '6px' }));
    const st = el('div', lastStatus, { marginBottom: '8px', color: '#374151' });
    st.id = 'amos-relay-status';
    p.appendChild(st);

    const checks = [
      ['GroupMe token', !!get('token', '')],
      ['Google Chat webhook', !!get('webhook', '')],
      ['Master COMM\'s webhook (optional)', !!get('masterWebhook', '')],
      ['Rep threads chosen', Object.keys(get('watched', {})).length],
    ];
    checks.forEach(([label, ok]) => p.appendChild(el('div', (ok ? '✅ ' : '⬜ ') + label + (typeof ok === 'number' ? ': ' + ok : ''))));

    p.appendChild(el('hr'));
    p.appendChild(button(get('on', false) ? 'Turn OFF' : 'Turn ON', () => { set('on', !get('on', false)); setStatus(get('on') ? 'ON · starting' : 'OFF'); openPanel(); tick(); }));
    p.appendChild(button('1. Set GroupMe token', setToken));
    p.appendChild(button('2. Set Google Chat webhook', setWebhook));
    p.appendChild(button('3. Choose rep threads', pickThreads));
    p.appendChild(button('4. Set Master COMM\'s webhook', setMaster));
    p.appendChild(button('Send test to Google Chat', sendTest));
    p.appendChild(button('Names to skip', setExcludes));
    const tp = get('replyThreads', false);
    p.appendChild(button((tp ? '☑' : '☐') + ' Separate Chat thread per rep', () => { set('replyThreads', !tp); openPanel(); }));
    p.appendChild(button('Check now', () => tick()));
    p.appendChild(button('Close', closePanel));
    p.appendChild(el('div', 'Activity log', { fontWeight: 'bold', marginTop: '8px' }));
    const lg = el('pre', get('log', []).join('\n') || '(nothing yet)', {
      whiteSpace: 'pre-wrap', fontSize: '11px', background: '#f9fafb', padding: '6px', maxHeight: '180px', overflow: 'auto', margin: '4px 0 0',
    });
    lg.id = 'amos-relay-log';
    p.appendChild(lg);
    document.body.appendChild(p);
  }

  function closePanel() {
    const p = document.getElementById('amos-relay-panel');
    if (p) p.remove();
  }

  function setToken() {
    const t = prompt('Paste your GroupMe Access Token (from dev.groupme.com, top-right "Access Token"):', '');
    if (t === null) return;
    set('token', t.trim());
    meCache = null;
    openPanel();
  }

  function setWebhook() {
    const w = prompt('Paste the Google Chat webhook URL (starts with https://chat.googleapis.com/v1/spaces/):', get('webhook', ''));
    if (w === null) return;
    if (!w.trim().startsWith('https://chat.googleapis.com/v1/spaces/')) { alert('That does not look like a Google Chat webhook URL.'); return; }
    set('webhook', w.trim());
    openPanel();
  }

  function setMaster() {
    const w = prompt('Paste the Master COMM\'s webhook URL (leave empty to stop copying to Master):', get('masterWebhook', ''));
    if (w === null) return;
    if (w.trim() && !w.trim().startsWith('https://chat.googleapis.com/v1/spaces/')) { alert('That does not look like a Google Chat webhook URL.'); return; }
    set('masterWebhook', w.trim());
    openPanel();
  }

  function setExcludes() {
    const v = prompt('Messages from these people will NOT be relayed (comma separated, part of a name is fine). Leave empty to relay everyone.', skipList());
    if (v === null) return;
    set('skipNames', v);
    openPanel();
  }

  async function sendTest() {
    if (!get('webhook', '')) { alert('Set the Google Chat webhook first.'); return; }
    try {
      await postToChat('✅ Sales Relay test - notifications from GroupMe are connected.', null);
      log('Test sent to Google Chat');
      alert('Test sent. Check the Google Chat space.');
    } catch (e) { log('Test failed: ' + e.message); alert('Test failed: ' + e.message); }
  }

  async function pickThreads() {
    if (!get('token', '')) { alert('Set the GroupMe token first.'); return; }
    let groups;
    try { groups = await listGroups(); } catch (e) { alert(e.message); return; }
    groups.sort((a, b) => a.name.localeCompare(b.name));
    const watched = get('watched', {});
    const p = document.getElementById('amos-relay-panel') || (openPanel(), document.getElementById('amos-relay-panel'));
    p.innerHTML = '';
    p.appendChild(el('div', 'Check each rep\'s personal thread', { fontWeight: 'bold', marginBottom: '6px' }));
    const search = el('input');
    Object.assign(search, { placeholder: 'Search threads...' });
    Object.assign(search.style, { width: '100%', padding: '5px', marginBottom: '6px', boxSizing: 'border-box' });
    p.appendChild(search);
    const list = el('div');
    p.appendChild(list);
    const boxes = [];
    groups.forEach(g => {
      const row = el('label', null, { display: 'block', padding: '3px 0', cursor: 'pointer' });
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = !!watched[g.id];
      cb.style.marginRight = '6px';
      row.appendChild(cb);
      row.appendChild(document.createTextNode(g.name));
      list.appendChild(row);
      boxes.push({ g, cb, row });
    });
    search.oninput = () => {
      const q = search.value.toLowerCase();
      boxes.forEach(b => { b.row.style.display = b.g.name.toLowerCase().includes(q) ? 'block' : 'none'; });
    };
    p.appendChild(button('Save', () => {
      const next = {};
      const seen = get('seen', {});
      boxes.forEach(({ g, cb }) => {
        if (cb.checked) next[g.id] = g.name;
        else delete seen[g.id];
      });
      set('watched', next);
      set('seen', seen);
      openPanel();
    }));
    p.appendChild(button('Cancel', openPanel));
  }

  GM_registerMenuCommand('Sales Relay settings', openPanel);

  setStatus(get('on', false) ? 'ON · starting' : 'OFF');
  tick();
  setInterval(tick, POLL_SECONDS * 1000);
})();
