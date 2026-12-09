/**
 * MARS COMM's Email Relay (Google Apps Script, runs as mars2@amosexteriors.com)
 *
 * Every minute it looks in the Mars 2 Gmail for new:
 *   - James Hardie leads   ("New Enriched Homeowner Lead from James Hardie", incl. forwards)
 *   - Moneypenny messages  (from moneypenny@amosexteriors.com)
 *   - Website leads        (from no-reply@webforms.io, "New Lead Generated")
 * and posts each one to the MARS COMM's Google Chat space.
 *
 * Setup (one time):
 *   1. Paste this file into a new project at script.google.com (signed in as Mars 2).
 *   2. Project Settings > Script Properties > add WEBHOOK_URL = the MARS COMM's webhook link.
 *   3. Run "setup" once and allow the permissions. It starts the 1-minute timer.
 *   Optional: add MASTER_WEBHOOK_URL to also copy every post to Master COMM's.
 * Nothing secret is stored in this file.
 */

const SOURCES = [
  {
    label: 'James Hardie Lead', icon: '🏠',
    query: 'subject:"New Enriched Homeowner Lead from James Hardie" -from:me',
    clean: cleanHardie,
  },
  {
    label: 'Moneypenny', icon: '📞',
    query: 'from:moneypenny@amosexteriors.com',
    clean: cleanMoneypenny,
  },
  {
    label: 'Website Lead', icon: '🌐',
    query: 'from:no-reply@webforms.io subject:"New Lead Generated"',
    clean: cleanWebform,
  },
];

const MAX_BODY = 1500;

function setup() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('checkEmail').timeBased().everyMinutes(1).create();
  const props = PropertiesService.getScriptProperties();
  props.setProperty('LAST_RUN', String(Math.floor(Date.now() / 1000))); // start from now, no history flood
  props.setProperty('SENT_IDS', '[]');
  Logger.log('Timer started. New matching emails will post to MARS COMM\'s.');
}

function sendTest() {
  post('✅ MARS COMM\'s email relay test - Gmail is connected.');
}

function checkEmail() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    const props = PropertiesService.getScriptProperties();
    const lastRun = Number(props.getProperty('LAST_RUN') || Math.floor(Date.now() / 1000));
    const since = lastRun - 120; // small overlap; duplicates are blocked by SENT_IDS
    const sent = JSON.parse(props.getProperty('SENT_IDS') || '[]');
    const now = Math.floor(Date.now() / 1000);
    const found = [];

    SOURCES.forEach(src => {
      const threads = GmailApp.search(src.query + ' after:' + since, 0, 50);
      threads.forEach(th => {
        th.getMessages().forEach(m => {
          const id = m.getId();
          if (sent.indexOf(id) !== -1) return;
          if (m.getDate().getTime() / 1000 < since) return;
          if (!matches(src, m)) return;
          found.push({ src, m, id });
        });
      });
    });

    found.sort((a, b) => a.m.getDate() - b.m.getDate());
    found.forEach(({ src, m, id }) => {
      const text = format(src, m);
      post(text);
      postMaster('[MARS] ' + text);
      sent.push(id);
      Utilities.sleep(1100); // Google Chat allows about 1 message per second
    });

    props.setProperty('SENT_IDS', JSON.stringify(sent.slice(-500)));
    props.setProperty('LAST_RUN', String(now));
  } finally {
    lock.releaseLock();
  }
}

// Make sure the individual message (not just the thread) is the kind we want.
function matches(src, m) {
  const from = (m.getFrom() || '').toLowerCase();
  const subject = m.getSubject() || '';
  if (src.label === 'Moneypenny') return from.indexOf('moneypenny@amosexteriors.com') !== -1;
  if (src.label === 'Website Lead') return from.indexOf('no-reply@webforms.io') !== -1 && /New Lead Generated/i.test(subject);
  if (src.label === 'James Hardie Lead') return /New Enriched Homeowner Lead from James Hardie/i.test(subject) && !/^Re:/i.test(subject);
  return false;
}

function format(src, m) {
  let body = src.clean(m.getPlainBody() || '');
  if (body.length > MAX_BODY) body = body.slice(0, MAX_BODY) + '…';
  return '*' + src.label + '*\n' + body;
}

function tidy(text) {
  return text.replace(/\r/g, '').split('\n').map(l => l.trim()).filter(Boolean).join('\n');
}

function cleanHardie(t) {
  const start = t.indexOf('location of this homeowner lead.');
  const end = t.indexOf('Enriched leads contain');
  const loc = start !== -1 && end !== -1 ? t.slice(start + 'location of this homeowner lead.'.length, end) : t;
  return 'Location: ' + tidy(loc).replace(/\n/g, ' ') + '\nFull details: hardiealliance.com (Lead menu > Update Needed)';
}

function cleanMoneypenny(t) {
  const cut = t.search(/\n\s*(On .+wrote:|--\s*\n|-----|This message was sent|You received this message because)/);
  return tidy(cut > 0 ? t.slice(0, cut) : t);
}

function cleanWebform(t) {
  const cut = t.indexOf('-------');
  const lines = tidy(cut > 0 ? t.slice(0, cut) : t).split('\n').filter(l =>
    !/: false$/i.test(l) && !/^(Referer|Landing Page URL|Form Page URL|PPC Source|site|Term Condition)/i.test(l) &&
    !/^You just received/i.test(l) && !/: ?$/.test(l));
  return lines.join('\n').replace(/: true$/gim, ' ✔');
}

// Optional copy to the Master COMM's space (Script Property MASTER_WEBHOOK_URL).
function postMaster(text) {
  const url = PropertiesService.getScriptProperties().getProperty('MASTER_WEBHOOK_URL');
  if (url) post(text, url);
}

function post(text, overrideUrl) {
  const url = overrideUrl || PropertiesService.getScriptProperties().getProperty('WEBHOOK_URL');
  if (!url) throw new Error('Add WEBHOOK_URL in Project Settings > Script Properties');
  const res = UrlFetchApp.fetch(url, {
    method: 'post', contentType: 'application/json; charset=UTF-8',
    payload: JSON.stringify({ text }), muteHttpExceptions: true,
  });
  if (res.getResponseCode() >= 300) throw new Error('Google Chat error ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 200));
}
