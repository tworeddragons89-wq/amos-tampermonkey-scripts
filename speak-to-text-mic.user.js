// ==UserScript==
// @name         Speak-to-Text Mic
// @namespace    amos-exteriors
// @version      1.2
// @description  A small draggable mic on every page. Click into a text box, tap the mic, and talk. Your words are typed where your cursor is. Tap the mic again to stop.
// @author       Andrew Thomas
// @match        *://*/*
// @noframes
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_setClipboard
// @run-at       document-idle
// @updateURL    https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/speak-to-text-mic.user.js
// @downloadURL  https://raw.githubusercontent.com/tworeddragons89-wq/amos-tampermonkey-scripts/main/speak-to-text-mic.user.js
// ==/UserScript==

(function () {
  'use strict';

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return;                                   // browser has no speech recognition
  if (document.getElementById('stt-mic-host')) return;

  const SIZE = 46;                                   // mic size in pixels
  const SILENCE_LIMIT_MS = 2 * 60 * 1000;            // auto-stop after 2 minutes of no speech

  let lastField = null;
  let wantListening = false;
  let rec = null;
  let lastSpeech = 0;
  let toastTimer = null;
  let docsTail = '';

  // ---------- which text box gets the words ----------
  function isEditable(el) {
    if (!el || el.disabled || el.readOnly) return false;
    if (el.tagName === 'TEXTAREA') return true;
    if (el.tagName === 'INPUT') {
      return ['text', 'search', 'email', 'url', 'tel'].includes((el.type || 'text').toLowerCase());
    }
    return !!el.isContentEditable;
  }

  // Follows focus into same-site frames and shadow DOM (some editors live there)
  function resolveField(el) {
    for (let i = 0; el && i < 6; i++) {
      if (el.tagName === 'IFRAME') {
        try { el = el.contentDocument && el.contentDocument.activeElement; continue; }
        catch (e) { return null; }
      }
      if (el.shadowRoot && el.shadowRoot.activeElement) { el = el.shadowRoot.activeElement; continue; }
      break;
    }
    return isEditable(el) ? el : null;
  }

  function getField() {
    return resolveField(document.activeElement) ||
           (lastField && lastField.isConnected ? lastField : null);
  }

  document.addEventListener('focusin', (e) => {
    if (e.target === host) return;
    const f = resolveField(e.composedPath ? e.composedPath()[0] : e.target);
    if (f) lastField = f;
  }, true);

  // ---------- cleaning up what was said ----------
  function tidy(t, before) {
    t = t.trim()
      .replace(/\s*\bcomma\b/gi, ',')
      .replace(/\s*\b(period|full stop)\b/gi, '.')
      .replace(/\s*\bquestion mark\b/gi, '?')
      .replace(/\s*\bexclamation (point|mark)\b/gi, '!')
      .replace(/\s*\bnew (line|paragraph)\b\s*/gi, '\n')
      .replace(/([.!?]\s+)([a-z])/g, (m, a, b) => a + b.toUpperCase());
    if (!t) return '';

    const startOfSentence = before.trim() === '' || /[.!?\n]\s*$/.test(before);
    if (startOfSentence) t = t.charAt(0).toUpperCase() + t.slice(1);
    if (before && !/\s$/.test(before) && !/^[,.!?\n]/.test(t)) t = ' ' + t;
    return t;
  }

  function textBeforeCursor(field) {
    try {
      if (field.isContentEditable) {
        const sel = field.ownerDocument.defaultView.getSelection();
        if (!sel || !sel.rangeCount) return '';
        const r = sel.getRangeAt(0).cloneRange();
        r.setStart(field, 0);
        return r.toString();
      }
      const pos = field.selectionStart == null ? field.value.length : field.selectionStart;
      return field.value.slice(0, pos);
    } catch (e) {
      return field.value || field.textContent || '';
    }
  }

  // ---------- typing the words into the box ----------
  function insertText(field, raw) {
    const doc = field.ownerDocument;
    const win = doc.defaultView;
    // Google Docs types through a hidden frame that ignores normal inserts, and its box is always empty,
    // so there we paste the text in and remember what we last typed ourselves.
    const isDocs = location.hostname === 'docs.google.com' && doc !== document;
    const text = tidy(raw, isDocs ? docsTail : textBeforeCursor(field));
    if (!text) return;

    field.focus();
    if (isDocs) {
      try {
        const dt = new win.DataTransfer();
        dt.setData('text/plain', text);
        field.dispatchEvent(new win.ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
        docsTail = (docsTail + text).slice(-20);
        return;
      } catch (e) { /* fall back to the normal method below */ }
    }
    let ok = false;
    try { ok = doc.execCommand('insertText', false, text); } catch (e) { ok = false; }
    if (ok) return;

    // Backup method (for boxes that ignore the normal method)
    if (field.isContentEditable) {
      const sel = win.getSelection();
      if (sel && sel.rangeCount) {
        const r = sel.getRangeAt(0);
        r.deleteContents();
        const node = doc.createTextNode(text);
        r.insertNode(node);
        r.setStartAfter(node);
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
      } else {
        field.appendChild(doc.createTextNode(text));
      }
      field.dispatchEvent(new win.Event('input', { bubbles: true }));
      return;
    }

    let s = null, e = null;
    try { s = field.selectionStart; e = field.selectionEnd; } catch (_) {}
    if (s == null) { s = e = field.value.length; }
    const newValue = field.value.slice(0, s) + text + field.value.slice(e);
    const proto = field.tagName === 'TEXTAREA' ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(field, newValue);
    try { field.setSelectionRange(s + text.length, s + text.length); } catch (_) {}
    field.dispatchEvent(new win.Event('input', { bubbles: true }));
    field.dispatchEvent(new win.Event('change', { bubbles: true }));
  }

  let clipboardBuffer = '';
  function deliver(transcript) {
    lastSpeech = Date.now();
    const field = getField();
    if (field) {
      insertText(field, transcript);
    } else {
      clipboardBuffer = (clipboardBuffer + ' ' + transcript.trim()).trim();
      GM_setClipboard(clipboardBuffer);
      toast('No text box selected, so I copied it instead. Click a box and press Ctrl+V to paste.');
    }
  }

  // ---------- listening ----------
  function start() {
    wantListening = true;
    clipboardBuffer = '';
    docsTail = '';
    lastSpeech = Date.now();

    rec = new SR();
    rec.lang = 'en-US';
    rec.continuous = true;
    rec.interimResults = true;

    rec.onresult = (ev) => {
      let interim = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const r = ev.results[i];
        if (r.isFinal) deliver(r[0].transcript);
        else interim += r[0].transcript;
      }
      if (interim) lastSpeech = Date.now();
      showBubble(interim);
    };

    rec.onerror = (ev) => {
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        wantListening = false;
        toast('The microphone is blocked on this site. Click the icon just left of the web address, set Microphone to Allow, then reload the page.');
      } else if (ev.error === 'audio-capture') {
        wantListening = false;
        toast('No microphone was found. Check that your headset or mic is plugged in.');
      } else if (ev.error === 'network') {
        wantListening = false;
        toast('Speech-to-text needs an internet connection.');
      }
      // "no-speech" and "aborted" are normal; listening restarts on its own
    };

    rec.onend = () => {
      if (wantListening && Date.now() - lastSpeech > SILENCE_LIMIT_MS) {
        toast('Mic turned off after 2 minutes of silence.');
        wantListening = false;
      }
      if (wantListening) {
        try { rec.start(); return; } catch (e) { wantListening = false; }
      }
      setUI(false);
      showBubble('');
    };

    try {
      rec.start();
      setUI(true);
      if (!getField()) toast('Listening. Tip: click into a text box so the words go there.');
    } catch (e) {
      wantListening = false;
      toast('Could not start the microphone.');
    }
  }

  function stop() {
    wantListening = false;
    if (rec) { try { rec.stop(); } catch (e) {} }   // finishes the last words, then ends
    setUI(false);
  }

  function toggle() { wantListening ? stop() : start(); }

  // ---------- the mic button ----------
  const host = document.createElement('div');
  host.id = 'stt-mic-host';
  host.style.cssText = `position:fixed;z-index:2147483647;width:${SIZE}px;height:${SIZE}px;left:0;top:0;`;
  const root = host.attachShadow({ mode: 'open' });
  // Built with DOM calls (not innerHTML) so sites that require Trusted Types, like Google Docs, still work
  const style = document.createElement('style');
  style.textContent = `
      .mic{width:${SIZE}px;height:${SIZE}px;border-radius:50%;background:#2b5aa8;color:#fff;
        display:flex;align-items:center;justify-content:center;cursor:grab;user-select:none;
        touch-action:none;box-shadow:0 2px 8px rgba(0,0,0,.35);opacity:.85;transition:background .15s,opacity .15s}
      .mic:hover{opacity:1}
      .mic.on{background:#d62828;opacity:1;animation:pulse 1.2s infinite}
      .mic:active{cursor:grabbing}
      @keyframes pulse{0%{box-shadow:0 0 0 0 rgba(214,40,40,.6)}70%{box-shadow:0 0 0 14px rgba(214,40,40,0)}100%{box-shadow:0 0 0 0 rgba(214,40,40,0)}}
      .bubble{position:absolute;bottom:${SIZE + 8}px;width:max-content;max-width:320px;
        background:#222;color:#fff;font:14px/1.35 Arial,sans-serif;padding:7px 10px;border-radius:8px;
        box-shadow:0 2px 8px rgba(0,0,0,.35);display:none;white-space:normal;pointer-events:none}
      .bubble.show{display:block}
      .bubble.left{left:0}.bubble.right{right:0}
  `;
  const bubbleEl = document.createElement('div');
  bubbleEl.className = 'bubble right';
  const micEl = document.createElement('div');
  micEl.className = 'mic';
  micEl.title = 'Speak to text: click to start/stop, drag to move';
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('width', '22');
  svg.setAttribute('height', '22');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'currentColor');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', 'M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2z');
  svg.appendChild(path);
  micEl.appendChild(svg);
  root.append(style, bubbleEl, micEl);
  const mic = root.querySelector('.mic');
  const bubble = root.querySelector('.bubble');

  function setUI(on) {
    mic.classList.toggle('on', on);
    mic.title = on ? 'Listening… click to stop' : 'Speak to text: click to start/stop, drag to move';
  }

  function showBubble(text) {
    clearTimeout(toastTimer);
    bubble.textContent = text;
    bubble.classList.toggle('show', !!text);
  }

  function toast(text) {
    showBubble(text);
    toastTimer = setTimeout(() => showBubble(''), 6000);
  }

  // ---------- position & dragging ----------
  let pos = GM_getValue('stt-pos', null) || { x: window.innerWidth - SIZE - 24, y: window.innerHeight - SIZE - 120 };

  function place(x, y) {
    pos = {
      x: Math.max(4, Math.min(window.innerWidth - SIZE - 4, x)),
      y: Math.max(4, Math.min(window.innerHeight - SIZE - 4, y)),
    };
    host.style.left = pos.x + 'px';
    host.style.top = pos.y + 'px';
    const nearLeft = pos.x < 330;
    bubble.classList.toggle('left', nearLeft);
    bubble.classList.toggle('right', !nearLeft);
  }

  // Stops the click from pulling your cursor out of the text box
  mic.addEventListener('mousedown', (e) => e.preventDefault());

  mic.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    mic.setPointerCapture(e.pointerId);
    const sx = e.clientX, sy = e.clientY, ox = pos.x, oy = pos.y;
    let moved = false;

    const move = (ev) => {
      const dx = ev.clientX - sx, dy = ev.clientY - sy;
      if (!moved && Math.hypot(dx, dy) < 5) return;
      moved = true;
      place(ox + dx, oy + dy);
    };
    const up = () => {
      mic.removeEventListener('pointermove', move);
      mic.removeEventListener('pointerup', up);
      mic.removeEventListener('pointercancel', up);
      if (moved) GM_setValue('stt-pos', pos);
      else toggle();
    };
    mic.addEventListener('pointermove', move);
    mic.addEventListener('pointerup', up);
    mic.addEventListener('pointercancel', up);
  });

  // Esc stops listening
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && wantListening) stop();
  }, true);

  window.addEventListener('resize', () => place(pos.x, pos.y));

  document.documentElement.appendChild(host);
  place(pos.x, pos.y);

  // Some pages rebuild themselves; put the mic back if it gets removed
  setInterval(() => {
    if (!host.isConnected) document.documentElement.appendChild(host);
  }, 2000);
})();
