// ==UserScript==
// @name         Mars NAX2 Follow-Up - Hannah Beaver (AccuLynx)
// @namespace    amos-exteriors.hannah
// @version      1.6
// @updateURL    https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/mars-nax2-hannah.user.js
// @downloadURL  https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/mars-nax2-hannah.user.js
// @description  Adds "Mars 3" and "Mars 1" buttons to AccuLynx jobs. One click: reads NAX2 history, moves the Mars 3 or Mars 1 appointment (1 mo / 3 mo / 6 mo / 1 yr), posts the HNB comment, and texts the customer.
// @match        https://my.acculynx.com/jobs/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  // true = one click does everything (no Run box). Change to false to get the review box back.
  const AUTO_RUN = true;
  const KEY = 'marsnax2_hannah_state';
  const STEPS = [
    { label: '1 month', months: 1 },
    { label: '3 months', months: 3 },
    { label: '6 months', months: 6 },
    { label: '1 year', months: 12 },
  ];

  // ---------- helpers ----------
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const visible = (el) => !!(el && el.offsetParent);
  const txt = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');

  async function waitFor(fn, timeout = 15000, every = 250) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      try { const v = fn(); if (v) return v; } catch (e) { /* keep waiting */ }
      await sleep(every);
    }
    throw new Error('Timed out waiting for the page');
  }

  function setVal(el, v) {
    const p = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value');
    p.set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function click(el) {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  }

  const jobId = () => (location.pathname.match(/\/jobs\/([0-9a-f-]{36})/i) || [])[1];
  const getState = () => { try { return JSON.parse(sessionStorage.getItem(KEY)); } catch (e) { return null; } };
  const setState = (s) => sessionStorage.setItem(KEY, JSON.stringify(s));
  let lastState = null;
  const clearState = () => { lastState = getState(); sessionStorage.removeItem(KEY); };

  function go(path) {
    const url = '/jobs/' + getState().job + path;
    if (location.pathname !== url) location.href = url;
    else location.reload();
  }

  function mdy(d) { return (d.getMonth() + 1) + '/' + d.getDate() + '/' + d.getFullYear(); }

  function addMonths(base, n) {
    const d = new Date(base.getFullYear(), base.getMonth() + n, 1);
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(base.getDate(), last));
    if (d.getDay() === 6) d.setDate(d.getDate() + 2); // Saturday -> Monday
    if (d.getDay() === 0) d.setDate(d.getDate() + 1); // Sunday -> Monday
    return d;
  }

  // ---------- run log (kept in this browser so a failed run can be traced) ----------
  const LOGKEY = 'mars_nax2_runlog';
  function logIt(msg) {
    try {
      const L = JSON.parse(localStorage.getItem(LOGKEY) || '[]');
      const st = getState() || lastState || {};
      L.push(new Date().toLocaleString() + ' | ' + (document.title.split('·')[0] || '').trim() + ' | ' + (st.cal || '') + ' | step=' + (st.step || '-') + ' | ' + msg);
      localStorage.setItem(LOGKEY, JSON.stringify(L.slice(-400)));
    } catch (e) { /* ignore */ }
  }
  window.marsNax2Log = () => { try { return JSON.parse(localStorage.getItem(LOGKEY) || '[]').join('\n'); } catch (e) { return ''; } };

  // ---------- status box ----------
  function status(msg, kind) {
    let box = document.getElementById('hnb-status');
    if (!box) {
      box = document.createElement('div');
      box.id = 'hnb-status';
      box.style.cssText = 'position:fixed;right:20px;bottom:195px;z-index:99999;max-width:340px;padding:10px 14px;border-radius:6px;font:13px/1.4 sans-serif;color:#fff;box-shadow:0 2px 8px rgba(0,0,0,.3);white-space:pre-wrap';
      document.body.appendChild(box);
    }
    box.style.background = kind === 'err' ? '#c62828' : kind === 'ok' ? '#2e7d32' : '#1565c0';
    box.textContent = calName(getState() || lastState) + ' NAX2: ' + msg;
    logIt((kind || 'info') + ': ' + msg);
  }

  function fail(msg) {
    clearState();
    status(msg + '\n\nNothing further was done. Finish this lead by hand.', 'err');
  }

  // In-page pop-up (Chrome/AccuLynx can block normal prompt boxes)
  function modal(text, editable) {
    return new Promise((resolve) => {
      const wrap = document.createElement('div');
      wrap.style.cssText = 'position:fixed;inset:0;z-index:100000;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center';
      const box = document.createElement('div');
      box.style.cssText = 'background:#fff;color:#222;width:520px;max-width:92vw;padding:18px 20px;border-radius:8px;font:14px/1.45 sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.4)';
      const h = document.createElement('div');
      h.textContent = 'Mars 3 NAX2';
      h.style.cssText = 'font-weight:bold;font-size:16px;margin-bottom:8px;color:#ef6c00';
      const p = document.createElement('div');
      p.style.whiteSpace = 'pre-wrap';
      p.textContent = text;
      box.append(h, p);
      let ta = null;
      if (editable !== null) {
        ta = document.createElement('textarea');
        ta.value = editable;
        ta.style.cssText = 'width:100%;height:120px;margin-top:10px;padding:8px;font:14px sans-serif;border:1px solid #999;border-radius:4px;box-sizing:border-box';
        box.append(ta);
      }
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;justify-content:flex-end;gap:10px;margin-top:14px';
      const mk = (label, bg, fg) => { const b = document.createElement('button'); b.textContent = label; b.style.cssText = `padding:8px 18px;border:none;border-radius:4px;background:${bg};color:${fg};font:bold 14px sans-serif;cursor:pointer`; return b; };
      const cancel = mk('Cancel', '#ddd', '#222');
      const run = mk('Run', '#ef6c00', '#fff');
      cancel.id = 'hnb-cancel'; run.id = 'hnb-run';
      cancel.onclick = () => { wrap.remove(); resolve(null); };
      run.onclick = () => { const v = ta ? ta.value : ''; wrap.remove(); resolve(v); };
      row.append(cancel, run);
      box.append(row);
      wrap.append(box);
      document.body.append(wrap);
      if (ta) ta.focus();
    });
  }

  // ---------- button ----------
  // Two buttons, same NAX2 rule. Each moves the appointment on its own calendar.
  const BUTTONS = [
    { id: 'hnb-m3-btn', cal: 'Mars 3', bottom: 95, color: '#ef6c00' },
    { id: 'hnb-m1-btn', cal: 'Mars 1', bottom: 140, color: '#1565c0' },
  ];
  function addButton() {
    if (!document.body) return;
    // Show each button only when the job is assigned to that Mars user (the rep shown at the top right of the job)
    const repEl = document.querySelector('.job-rep-wrapper .rep-name');
    const assigned = repEl ? txt(repEl) : '';
    for (const cfg of BUTTONS) {
      const mine = new RegExp('^' + cfg.cal.replace(/\s+/g, '\\s*') + '\\b', 'i').test(assigned);
      const existing = document.getElementById(cfg.id);
      if (!mine) { if (existing) existing.remove(); continue; }
      if (existing) continue;
      const b = document.createElement('button');
      b.id = cfg.id;
      b.textContent = cfg.cal + ' (HNB)';
      b.title = `NAX2 follow-up on the ${cfg.cal} calendar: move appointment, post comment, text customer`;
      b.style.cssText = `position:fixed;right:20px;bottom:${cfg.bottom}px;z-index:99999;padding:10px 18px;background:${cfg.color};color:#fff;border:none;border-radius:22px;font:bold 14px sans-serif;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.35)`;
      b.onclick = () => {
        if (!jobId()) return alert('Open a job first.');
        const s = getState();
        if (s && s.job === jobId() && !confirm('A NAX2 run is already in progress on this job. Start over?')) return;
        setState({ job: jobId(), step: 'overview', cal: cfg.cal });
        go('');
      };
      document.body.appendChild(b);
    }
  }
  const calName = (s) => (s && s.cal) || 'Mars 3';
  const calRe = (s) => new RegExp('^' + calName(s).replace(/\s+/g, '\\s*') + '\\b', 'i');

  // ---------- steps ----------
  function dd(label) {
    const dt = [...document.querySelectorAll('dt')].find((d) => txt(d) === label && visible(d));
    return dt && dt.nextElementSibling ? dt.nextElementSibling : null;
  }

  async function stepOverview(s) {
    status('Reading contact info…');
    // wait until name, address and lead source have actually filled in
    await waitFor(() => txt(dd('Name:')) && txt(dd('Address:')) && txt(dd('Lead Source:')), 20000);
    await sleep(800);
    const nameDd = dd('Name:');
    const addrDd = dd('Address:');
    const phoneDt = [...document.querySelectorAll('dt')].find((d) => /^Phone/.test(txt(d)) && visible(d));
    const phoneDd = phoneDt ? phoneDt.nextElementSibling : null;
    const lead = txt(dd('Lead Source:'));
    const trade = txt(dd('Trade:'));
    const name = txt(nameDd).replace(/\b[A-Z]{2,3}-\d+\b/gi, '').replace(/^[\s:#\-–|]+|[\s:#\-–|]+$/g, '').replace(/\s+/g, ' ').trim();
    const address = addrDd ? addrDd.innerText.split('\n').map((x) => x.trim()).filter(Boolean).join(' ').replace(/\s+,/g, ',') : '';
    const phoneText = phoneDd ? phoneDd.innerText : '';
    const repName = (lead.split(':')[1] || '').trim().split(/\s+/)[0] || '';
    s.first = name.split(/\s+/)[0] || document.title.split(/\s+/)[0] || '';
    s.address = address;
    s.lead = lead;
    s.rep = repName;
    s.met = /event/i.test(lead) ? 'the event' : 'the home';
    s.trade = trade;
    // Phone label is "Phone (1):"; wait up to 6s for the opt-in text to render
    await waitFor(() => /Text opt in:/i.test(document.body.innerText), 15000).catch(() => null);
    await sleep(500);
    s.optIn = /Text opt in:\s*Yes/i.test(phoneText) || /Text opt in:\s*Yes/i.test(document.body.innerText);
    // Remember the opted-in phone number and full name so the Send To search has more than a first name to go on
    const allPhones = [...document.querySelectorAll('dt')].filter((d) => /^Phone/.test(txt(d))).map((d) => d.nextElementSibling ? d.nextElementSibling.innerText : '');
    const optLine = allPhones.find((p) => /Text opt in:\s*Yes/i.test(p)) || phoneText;
    const pm = optLine.match(/\(?\d{3}\)?[\s.-]*\d{3}[\s.-]*\d{4}/);
    s.phone = pm ? pm[0].replace(/\D/g, '') : '';
    s.fullName = name;
    logIt('overview read: name=' + name + ' optIn=' + s.optIn + ' phoneLine=' + (phoneText || '').replace(/\s+/g, ' ').slice(0, 60));
    s.step = 'readComments';
    setState(s);
    go('/comments');
  }

  async function expandAll() {
    for (let i = 0; i < 30; i++) {
      const more = [...document.querySelectorAll('a,button,span,div')].find((e) =>
        visible(e) && e.children.length === 0 && /^(Show More Comments(?! \(-)|View \d+ more repl)/i.test(txt(e)));
      if (!more) return;
      click(more);
      await sleep(1200);
    }
  }

  async function stepReadComments(s) {
    status('Reading comments for earlier NAX2 steps…');
    await waitFor(() => [...document.querySelectorAll('textarea.ax-textarea__input, textarea.accu-textarea__textarea')].some(visible));
    await sleep(1500);
    await expandAll();
    const body = document.body.innerText;
    let found = -1;
    const re = /\b[A-Z]{2,4}\s*-\s*NAX2 moved out (1 month|3 months|6 months|1 year)/gi;
    let m;
    while ((m = re.exec(body))) {
      const idx = STEPS.findIndex((x) => x.label === m[1].toLowerCase());
      if (idx > found) found = idx;
    }
    const next = STEPS[Math.min(found + 1, 3)];
    const newDate = addMonths(new Date(), next.months);

    // product interest: Mars 2 "Product Interest:", then "Interest:", then Trade
    let product = '';
    const pm = body.match(/Product Interest:\s*([^\n]+)/i) || body.match(/\bInterest:\s*([^\n.]+)/i);
    if (pm) product = pm[1].trim();
    if (!product) product = s.trade;
    product = product.replace(/\.$/, '').toLowerCase() || 'project';
    // "siding / soffit / fascia" -> "siding, soffit and fascia"
    const parts = product.split(/\s*(?:\/|,|&|\+|\band\b)\s*/).filter(Boolean);
    if (parts.length > 1) product = parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1];

    const draft = `Hey ${s.first}! This is Hannah with Amos Exteriors. You met with ${s.rep} at ${s.met}. I was calling about the ${product} at ${s.address}. Call me back at (317) 359-3414 when you get a chance. Visit us at www.amosexteriors.com`;

    const summary = `Last NAX2 on this job: ${found < 0 ? 'none' : STEPS[found].label}\n` +
      `Next step: ${next.label}  →  new appointment date ${mdy(newDate)}\n` +
      `Text opt-in: ${s.optIn ? 'YES (text will be sent)' : 'NO (text will be skipped)'}\n\n`;

    const message = AUTO_RUN ? (s.optIn ? draft : '') : await modal(summary + (s.optIn
      ? 'Check the text below, fix anything, then click Run.'
      : 'Click Run to move the appointment and post the comment.'), s.optIn ? draft : null);
    if (message === null) { clearState(); status('Cancelled. Nothing was changed.'); return; }

    s.stepLabel = next.label;
    s.date = { y: newDate.getFullYear(), m: newDate.getMonth(), d: newDate.getDate() };
    s.dateStr = mdy(newDate);
    s.message = message.trim();
    s.step = 'moveAppt';
    setState(s);
    go('/appointments');
  }

  async function stepMoveAppt(s) {
    status('Moving the ' + calName(s) + ' appointment to ' + s.dateStr + '…');
    const rows = await waitFor(() => {
      const r = [...document.querySelectorAll('tr.appointment-table-row')];
      return r.length ? r : null;
    }, 15000).catch(() => null);
    if (!rows) return fail('No appointments found on this job.');
    const mars = rows.filter((r) => calRe(s).test(txt(r.children[0])));
    if (!mars.length) return fail('No ' + calName(s) + ' appointment found on this job.');
    if (mars.length > 1) return fail('This job has more than one ' + calName(s) + ' appointment. Please move the right one by hand.');
    const row = mars[0];
    const editBtn = row.children[7] && row.children[7].querySelector('button');
    if (!editBtn) return fail('Could not find the edit (pencil) button.');
    click(editBtn);

    const startInput = await waitFor(() => {
      const i = document.querySelectorAll('input.flatpickr-input')[0];
      return visible(i) ? i : null;
    });
    await sleep(800);

    // Pick the date on the flatpickr calendar tied to Start Date
    const cal = [...document.querySelectorAll('.flatpickr-calendar')][0];
    const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const aria = `${months[s.date.m]} ${s.date.d}, ${s.date.y}`;
    let day = null;
    for (let i = 0; i < 15; i++) {
      day = [...cal.querySelectorAll('.flatpickr-day')].find((d) => d.getAttribute('aria-label') === aria && !d.classList.contains('prevMonthDay') && !d.classList.contains('nextMonthDay'));
      if (day) break;
      click(cal.querySelector('.flatpickr-next-month'));
      await sleep(300);
    }
    if (!day) return fail('Could not find ' + aria + ' on the calendar.');
    click(day);
    await sleep(700);
    const want = String(s.date.m + 1).padStart(2, '0') + '/' + String(s.date.d).padStart(2, '0') + '/' + s.date.y;
    if (startInput.value !== want) return fail('Start date did not change (shows ' + startInput.value + ').');

    const save1 = [...document.querySelectorAll('button')].find((b) => txt(b) === 'Save' && visible(b));
    click(save1);
    await waitFor(() => /Notify attendees/i.test(document.body.innerText));
    await sleep(1200);

    const shortMonths = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const shown = `${shortMonths[s.date.m]} ${s.date.d}, ${s.date.y}`;
    const moved = () => [...document.querySelectorAll('tr.appointment-table-row')]
      .some((r) => calRe(s).test(txt(r.children[0])) && txt(r.children[4]).startsWith(shown));
    let ok = false;
    // Click the Save inside the "Notify attendees" panel; retry a few times if it doesn't take.
    for (let i = 0; i < 4 && !ok; i++) {
      const note = [...document.querySelectorAll('*')].find((e) => e.children.length === 0 && /Notify attendees/i.test(e.textContent) && visible(e));
      let panel = note;
      while (panel && !(panel.querySelector && [...panel.querySelectorAll('button')].some((b) => txt(b) === 'Save'))) panel = panel.parentElement;
      const save2 = panel ? [...panel.querySelectorAll('button')].find((b) => txt(b) === 'Save' && visible(b)) : null;
      if (save2) { save2.click(); }
      ok = await waitFor(moved, 5000).catch(() => false);
    }
    if (!ok) return fail('Saved, but the appointment does not show ' + shown + '. Please check it.');

    s.step = 'post';
    setState(s);
    go('/comments');
  }

  async function stepPost(s) {
    status('Posting the comment…');
    const ta = await waitFor(() => [...document.querySelectorAll('textarea.ax-textarea__input, textarea.accu-textarea__textarea')].find(visible));
    await sleep(1000);
    ta.focus();
    setVal(ta, `HNB - NAX2 moved out ${s.stepLabel} for a follow up\n${s.dateStr}`);
    await sleep(400);
    const area = ta.closest('.add-comment') || document;
    const portal = [...area.querySelectorAll('input[type=checkbox]')].find((c) => /Customer Portal/i.test(txt(c.closest('label') || c.parentElement)));
    if (portal && portal.checked) click(portal);
    const post = [...document.querySelectorAll('.add-comment__actions button')].find((b) => txt(b) === 'Post' && visible(b));
    if (!post || post.disabled) return fail('Post button not available.');
    click(post);
    const ok = await waitFor(() => /Comment submitted successfully/i.test(document.body.innerText), 15000).catch(() => false);
    if (!ok) return fail('Did not see "Comment submitted successfully". Check whether the comment posted.');
    await sleep(1500);

    if (!s.optIn) {
      clearState();
      return status(`Done: ${s.stepLabel} NAX2, moved to ${s.dateStr}. Customer NOT opted in to texts, so no text was sent.`, 'ok');
    }

    // Reload the Messages page before texting. After a comment posts, AccuLynx redraws the
    // text form, which wiped out the name the script had typed — the cause of the missed texts.
    s.step = 'text';
    setState(s);
    go('/comments');
  }

  // If the text step hits a snag, reload the page and try the text again (up to 2 more times)
  function retryText(s, why) {
    s.textTries = (s.textTries || 0) + 1;
    logIt('text attempt ' + s.textTries + ' failed: ' + why);
    if (s.textTries <= 2) {
      status('Text did not go through (' + why + '). Retrying (' + s.textTries + ' of 2)…');
      setState(s);
      setTimeout(() => location.reload(), 1500);
      return;
    }
    fail(why + ' (tried 3 times). Comment and appointment are done; send the text by hand.');
  }

  async function stepText(s) {
    status('Sending the text…');
    const tabOk = await waitFor(() => [...document.querySelectorAll('.ax-tabs__tab')].some((t) => txt(t) === 'Text Message'), 20000).catch(() => false);
    if (!tabOk) return retryText(s, 'Text Message tab never appeared');
    await sleep(2500); // let the page finish loading
    const tab = [...document.querySelectorAll('.ax-tabs__tab')].find((t) => txt(t) === 'Text Message');
    click(tab);
    const getTo = () => [...document.querySelectorAll('input.ti-new-tag-input')].find(visible);
    if (!(await waitFor(getTo, 15000).catch(() => null))) { click(tab); if (!(await waitFor(getTo, 8000).catch(() => null))) return retryText(s, 'Send To box never appeared'); }
    await sleep(1500);
    let to = getTo();
    // Search Send To by the lead's FULL name (e.g. "Richard and Stephanie Graham") — always finds the right contact
    // Strip job numbers like "IN-37285" so only the person's name is searched
    const full = (s.fullName || document.title.split('·')[0]).replace(/\b[A-Z]{2,3}-\d+\b/gi, '').replace(/[:#\-–|]+\s*$/,'').replace(/\s+/g, ' ').trim();
    const p = s.phone || '';
    to.focus();
    setVal(to, '');
    await sleep(300);
    setVal(to, full);
    to.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: full.slice(-1) }));
    // The list fills in stages (partial matches/coworkers first), so wait for an entry WITH the full name.
    // Re-type the name every 5s in case the search didn't fire. Up to 25s total.
    const norm = (x) => (x || '').toLowerCase().replace(/[\s\u00a0]+/g, ' ').trim();
    const findNamed = () => {
      const li = [...document.querySelectorAll('.ti-autocomplete li.ti-item')].filter(visible)
        .filter((l) => norm(l.innerText).includes(norm(full)));
      return li.length ? li : null;
    };
    // Some contacts are saved with extra spaces (e.g. "Jody  Ivens"), which makes AccuLynx's search for the
    // full name come up empty. So if the full name finds nothing, search by first name, then last name —
    // but still only pick the entry whose name (spaces cleaned up) matches the lead's full name.
    const parts = full.split(' ').filter(Boolean);
    const queries = [full, full, parts[0], parts[parts.length - 1], full].filter(Boolean);
    let named = null;
    for (let i = 0; i < queries.length && !named; i++) {
      const q = queries[i];
      if (i > 0) {
        to = getTo() || to; // grab the box again in case the page redrew it
        to.focus(); setVal(to, ''); await sleep(300); setVal(to, q);
        to.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: q.slice(-1) }));
      }
      named = await waitFor(findNamed, 5000).catch(() => null);
      logIt('Send To search "' + q + '": ' + (named ? 'found ' + named.length : 'no match'));
    }
    named = named || [];
    const item = (p && named.find((li) => li.innerText.replace(/\D/g, '').includes(p))) || named[0] || null;
    if (!item) return retryText(s, 'no contact named "' + full + '" showed in Send To');
    click(item.firstElementChild || item);
    await waitFor(() => document.querySelector('.ti-tags li.ti-tag'), 5000).catch(() => null);
    if (!document.querySelector('.ti-tags li.ti-tag')) { click(item); await sleep(1000); }
    if (!document.querySelector('.ti-tags li.ti-tag')) return retryText(s, 'could not pick the recipient');
    const sms = [...document.querySelectorAll('textarea.ax-textarea__input, textarea.accu-textarea__textarea')].find(visible);
    // Turn off AccuLynx's 'Include signature' (it adds the logged-in user's name/number); the text carries the company number instead
    const sig = [...document.querySelectorAll('input[type=checkbox]')].find((c) => visible(c.closest('label') || c.parentElement) && /Include signature/i.test(txt(c.closest('label') || c.parentElement.parentElement || c.parentElement)));
    if (sig && sig.checked) { click(sig); await sleep(300); if (sig.checked) { sig.checked = false; sig.dispatchEvent(new Event('change', { bubbles: true })); } }
    sms.focus();
    setVal(sms, s.message);
    await sleep(500);
    const send = [...document.querySelectorAll('button')].find((b) => txt(b) === 'Send' && visible(b));
    if (!send || send.disabled) return retryText(s, 'Send button not available (recipient=' + document.querySelectorAll('.ti-tags li.ti-tag').length + ', message length=' + (sms.value || '').length + ')');
    // Count how many times this exact message is already in the feed, so an old identical text can't fool the check
    const countMsg = () => document.body.innerText.split(s.message).length - 1;
    s.countBefore = countMsg();
    logIt('clicking Send to ' + txt(document.querySelector('.ti-tags li.ti-tag')) + ' (copies already in feed: ' + s.countBefore + ')');
    click(send);
    // Success = the green toast OR one more copy of the message in the feed
    const sent = await waitFor(() => /Text message submitted successfully/i.test(document.body.innerText) || countMsg() > s.countBefore, 20000).catch(() => false);
    if (!sent) {
      // Make sure it really didn't send before retrying, so the customer never gets two texts
      s.step = 'verifyText'; setState(s); logIt('no confirmation seen; reloading to check the feed');
      setTimeout(() => location.reload(), 1500);
      return;
    }
    clearState();
    status(`Done: ${s.stepLabel} NAX2, moved to ${s.dateStr}, text sent.`, 'ok');
  }

  async function stepVerifyText(s) {
    status('Checking whether the text went out…');
    await waitFor(() => [...document.querySelectorAll('.ax-tabs__tab')].length, 20000).catch(() => null);
    await sleep(4000);
    if (document.body.innerText.split(s.message).length - 1 > (s.countBefore || 0)) {
      clearState();
      return status(`Done: ${s.stepLabel} NAX2, moved to ${s.dateStr}, text sent.`, 'ok');
    }
    s.step = 'text';
    return retryText(s, 'text not found in the feed after Send');
  }

  // ---------- runner ----------
  async function run() {
    const s = getState();
    if (!s || s.job !== jobId()) return;
    const path = location.pathname.replace(/\/$/, '');
    const base = '/jobs/' + s.job;
    try {
      if (s.step === 'overview' && (path === base || path === base + '/overview')) await stepOverview(s);
      else if (s.step === 'readComments' && path === base + '/comments') await stepReadComments(s);
      else if (s.step === 'moveAppt' && path === base + '/appointments') await stepMoveAppt(s);
      else if (s.step === 'post' && path === base + '/comments') await stepPost(s);
      else if (s.step === 'text' && path === base + '/comments') await stepText(s);
      else if (s.step === 'verifyText' && path === base + '/comments') await stepVerifyText(s);
    } catch (e) {
      logIt('ERROR ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join(' / ') : e));
      if (s.step === 'text') return retryText(s, e.message || String(e));
      fail(e.message || String(e));
    }
  }

  setInterval(addButton, 1000);
  addButton();
  run();
})();
