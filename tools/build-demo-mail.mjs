// The demo's webmail: the Housing Support Team's shared mailbox in a fictional web email client (demo/mail/), made
// from the same fictional world as the other systems (tools/build-demo-systems.mjs), from its own seeded stream.
//
// It is there to work Power Loader the way a real web email client does, not to look like any one of them. What it
// copies is behaviour that breaks naive automation:
//   - one page app: the list and the reading pane change without a page load, and the address changes by pushState
//   - every class name and most ids are generated (hashed with the release, or counters), and change when the
//     release changes (localStorage 'demo-mail-release', or Simulate an update in the app's footer), which also
//     adds wrappers, so a path by position breaks too; only roles, accessible names and the page's words last
//   - message addresses carry long opaque ids (mail/inbox/id/<id>), so no link can be made from a case's values;
//     a search link can (mail/search?q=<words>)
//   - the message list is virtualised: only the rows in view are in the page; each says its place (aria-setsize)
//   - the list and each message arrive late (fetched, with a delay; aria-busy while they load)
//   - a reply's earlier messages are trimmed behind a button, so a label can be in the page but hidden
//   - attachments open in a preview over the page
//   - the compose window's To, Cc and body are editable regions (contenteditable), not form boxes, and an address
//     typed in To becomes a chip when the box loses focus or on Enter or ;
//   - a compose link: mail/deeplink/compose?to=&cc=&subject=&body=
//
// The pages are shells: every address the app uses has one (an index.html in its folder) so a reload or a link
// works on any static host; assets/mail.js draws everything from mail/data/. Nothing here is real.
import {
  makeRng, pad, addDays, uk, money, esc, fullName, oneLine, TODAY, INBOX_DAYS, HARBOUR_RECOVERY, SEED,
} from './build-demo-systems.mjs';

export const MAILBOX = { name: 'Housing Support Team', address: 'housing.support@example.org' };
export const APP_NAME = 'Northshire Council · Mail';
/** The orgs' referral emails come in three layouts, as real ones do: a table, plain lines, bold labels. */
export const REFERRAL_LAYOUT = {
  'Harbour Homes tenancy team': 'table',
  'Northshire Adult Social Care': 'table',
  'Northtown General Hospital discharge team': 'lines',
  'Northshire Probation Service': 'lines',
  'Southmere Children’s Centre': 'bold',
};
export const REFERRAL_MAIL_SUBJECT = 'Housing referral';
/** How many Harbour Homes rent statements the mailbox has, for cases in arrears. */
export const STATEMENTS = 15;

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
/** A long opaque message id, as a web email client's: no record number in it, nothing a link could be made from. */
function opaqueId(rng, used) {
  for (;;) {
    let s = 'AAQkADk';
    for (let i = 0; i < 89; i++) s += B64[rng.int(0, 63)];
    if (!used.has(s)) { used.add(s); return s; }
  }
}

const person = (name, address) => ({ name, address });
const team = person(MAILBOX.name, MAILBOX.address);
const p = (text) => `<p>${text}</p>`;
const sign = (name, org = '') => `<p>Kind regards,<br>${esc(name)}${org ? `<br>${esc(org)}` : ''}</p>`;
const dateLine = (received) => {
  const d = new Date(`${received}:00Z`);
  return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()]} ${uk(received.slice(0, 10))} ${received.slice(11, 16)}`;
};

/** The referral's details in the layout its organisation uses. */
function referralDetails(r) {
  const f = r.referral;
  const c = r.client;
  const rows = [['Client name', fullName(c.person)], ['Date of birth', uk(c.person.dob)], ['Council reference', c.clientId], ['Address', oneLine(c.person.address)],
    ['Reason', f.reason], ['Urgency', f.urgency], ['Respond by', uk(f.respondBy)], ['Referrer', f.contact.name], ['Phone', f.contact.phone]];
  const layout = REFERRAL_LAYOUT[f.org] || 'table';
  if (layout === 'table') {
    return `<table border="0" cellpadding="4" cellspacing="0" style="border-collapse:collapse">
<tbody>
${rows.map(([k, v]) => `<tr><td style="background:#eef2f6;width:170px"><b>${esc(k)}</b></td><td>${esc(v)}</td></tr>`).join('\n')}
</tbody>
</table>`;
  }
  if (layout === 'lines') return `<div>${rows.map(([k, v]) => `${esc(k)}: ${esc(v)}`).join('<br>\n')}</div>`;
  return rows.map(([k, v]) => `<p><strong>${esc(k)}:</strong> ${esc(v)}</p>`).join('\n');
}

function referralMail(r, ids) {
  const f = r.referral;
  const html = `${p('Good afternoon,')}
${p(esc(r.body))}
${referralDetails(r)}
${sign(f.contact.name, f.org)}`;
  return {
    id: opaqueId(ids.rng, ids.used), kind: 'referral', ref: r.id, from: person(`${f.contact.name} (${f.org})`, f.contact.email), to: [team], cc: [],
    subject: `${REFERRAL_MAIL_SUBJECT}: ${f.urgency === 'Urgent' ? 'urgent' : 'routine'}`, received: r.received, read: r.status === 'Read', html, history: null, attachments: [],
  };
}

/** An enquiry about a referral: a reply, the referral it asks about trimmed below it. */
function enquiryMail(r, about, sent, ids) {
  const f = about.referral;
  const html = `${p('Hello,')}
${p(esc(r.body))}
${sign(f.contact.name, f.org)}`;
  const history = `<hr>
<p><b>From:</b> ${esc(sent.from.name)} &lt;${esc(sent.from.address)}&gt;<br><b>Sent:</b> ${esc(dateLine(about.received))}<br><b>To:</b> ${esc(MAILBOX.name)} &lt;${esc(MAILBOX.address)}&gt;<br><b>Subject:</b> ${esc(sent.subject)}</p>
${sent.html}`;
  return {
    id: opaqueId(ids.rng, ids.used), kind: 'enquiry', ref: r.id, from: sent.from, to: [team], cc: [],
    subject: `RE: ${sent.subject}`, received: r.received, read: r.status === 'Read', html, history, attachments: [],
  };
}

/** A client's email (the Customer Messages' emails, as they reached the team's mailbox). Payslips come attached. */
function clientMail(c, m, ids) {
  const who = person(fullName(c.person), c.person.email);
  const attachments = [];
  if (/payslip/i.test(m.subject) && c.income.employer) {
    const monthly = Math.round(c.income.weekly * 52 / 12 * 100) / 100;
    for (const k of [1, 2]) {
      const paid = addDays(m.received.slice(0, 10), -7 - 30 * (k - 1));
      attachments.push({
        name: `payslip-${paid.slice(0, 7)}.pdf`, size: `${ids.rng.int(40, 180)} KB`,
        html: `<h3>Payslip</h3>
<table><tbody>
<tr><th scope="row">Employer</th><td>${esc(c.income.employer)}</td></tr>
<tr><th scope="row">Employee</th><td>${esc(fullName(c.person))}</td></tr>
<tr><th scope="row">Pay date</th><td>${uk(paid)}</td></tr>
<tr><th scope="row">Gross pay</th><td>${money(Math.round(monthly * 1.18 * 100) / 100)}</td></tr>
<tr><th scope="row">Net pay</th><td>${money(monthly)}</td></tr>
</tbody></table>`,
      });
    }
  }
  return {
    id: opaqueId(ids.rng, ids.used), kind: 'client', ref: `${c.clientId}-${m.n}`, clientId: c.clientId, from: who, to: [team], cc: [],
    subject: m.subject, received: m.received, read: m.status === 'Read', html: `${p('Hello,')}\n${p(esc(m.body))}\n${p(`Thanks,<br>${esc(c.person.firstName)}`)}`, history: null, attachments,
  };
}

/** Harbour Homes' monthly rent statement for a tenancy in arrears: the figures are in the attachment only. */
function statementMail(c, received, ids) {
  const t = c.tenancy;
  return {
    id: opaqueId(ids.rng, ids.used), kind: 'statement', ref: t.ref, clientId: c.clientId, from: person('Harbour Homes Rents Team', HARBOUR_RECOVERY), to: [team], cc: [],
    subject: `Rent statement ${t.ref}`, received, read: ids.rng.chance(0.5),
    html: `${p('Dear colleague,')}\n${p(`Please find attached the current rent statement for our tenant ${esc(fullName(c.person))}, as you asked. Our records show the account in arrears.`)}\n${sign('Rents Team', 'Harbour Homes')}`,
    history: null,
    attachments: [{
      name: `statement-${t.ref}.pdf`, size: `${ids.rng.int(60, 220)} KB`,
      html: `<h3>Rent account statement</h3>
<table><tbody>
<tr><th scope="row">Tenancy reference</th><td>${esc(t.ref)}</td></tr>
<tr><th scope="row">Tenant</th><td>${esc(fullName(c.person))}</td></tr>
<tr><th scope="row">Monthly rent</th><td>${money(t.rent)}</td></tr>
<tr><th scope="row">Arrears</th><td>${money(t.arrears)}</td></tr>
<tr><th scope="row">Statement date</th><td>${uk(received.slice(0, 10))}</td></tr>
</tbody></table>`,
    }],
  };
}

const NOISE = [
  ['Communications Team', 'comms@example.org', 'Staff news: winter opening hours', 'The council offices close at 4pm from 21 December. The contact centre keeps its usual hours.'],
  ['Facilities', 'facilities@example.org', 'Fire alarm test on Thursday', 'The fire alarm will be tested at 10am on Thursday. You don’t need to leave the building.'],
  ['Learning and Development', 'learning@example.org', 'Places left on the tenancy sustainment course', 'There are four places left on next month’s course. Ask your manager if you would like one.'],
  ['Communications Team', 'comms@example.org', 'Staff news: the new duty rota', 'The new duty rota starts on Monday. It is on the intranet under Team pages.'],
];

/**
 * The mailbox: every message received in the last INBOX_DAYS days, newest first. Each is { id, kind, ref, from,
 * to, cc, subject, received, read, html, history, attachments }; ref is the Customer Messages id or the record it
 * is about, so tests can find the message for a case.
 */
export function buildMailbox(cases, referrals, seed = SEED + 3) {
  const ids = { rng: makeRng(seed), used: new Set() };
  const since = addDays(TODAY, -INBOX_DAYS);
  const out = [];
  const sent = new Map();
  for (const r of [...referrals].sort((a, b) => a.received.localeCompare(b.received))) {
    if (r.kind !== 'referral') continue;
    const m = referralMail(r, ids);
    sent.set(r.id, m);
    if (r.received.slice(0, 10) >= since) out.push(m);
  }
  for (const r of referrals) {
    if (r.kind !== 'enquiry' || r.received.slice(0, 10) < since) continue;
    const about = referrals.find((x) => x.id === r.about);
    out.push(enquiryMail(r, about, sent.get(about.id), ids));
  }
  for (const c of cases) for (const m of c.messages) if (m.type === 'Email' && m.received.slice(0, 10) >= since) out.push(clientMail(c, m, ids));
  const owing = cases.filter((c) => c.tenancy.arrears > 0);
  for (let i = 0; i < STATEMENTS && i < owing.length; i++) {
    const c = owing[(i * 7) % owing.length];
    out.push(statementMail(c, `${addDays(TODAY, -ids.rng.int(0, INBOX_DAYS - 1))}T${pad(ids.rng.int(8, 17))}:${pad(ids.rng.int(0, 59))}`, ids));
  }
  for (const [name, address, subject, text] of NOISE) {
    out.push({
      id: opaqueId(ids.rng, ids.used), kind: 'notice', ref: null, from: person(name, address), to: [team], cc: [], subject,
      received: `${addDays(TODAY, -ids.rng.int(0, INBOX_DAYS - 1))}T${pad(ids.rng.int(8, 17))}:${pad(ids.rng.int(0, 59))}`, read: true, html: p(esc(text)), history: null, attachments: [],
    });
  }
  return out.sort((a, b) => b.received.localeCompare(a.received) || a.id.localeCompare(b.id));
}

const ENTITY = { lt: '<', gt: '>', amp: '&', quot: '"' };
const text = (html) => html.replace(/<br>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&(lt|gt|amp|quot);/g, (_, e) => ENTITY[e]).replace(/\s+/g, ' ').trim();

/** A shell: the page every address of the app serves. The app (assets/mail.js) reads the address and draws it. */
export function shell(title = 'Mail') {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} – ${esc(APP_NAME)}</title>
</head>
<body>
<div id="root" aria-busy="true"><p>Loading…</p></div>
<script src="/demo/assets/mail.js"></script>
</body>
</html>
`;
}

/** Every file of the webmail, paths relative to demo/. */
export function mailFiles(cases, referrals) {
  const box = buildMailbox(cases, referrals);
  const files = {};
  for (const path of ['', 'inbox/', 'sentitems/', 'search/', 'compose/', 'deeplink/compose/']) files[`mail/${path}index.html`] = shell();
  for (const m of box) {
    files[`mail/inbox/id/${m.id}/index.html`] = shell();
    files[`mail/data/m/${m.id}.json`] = `${JSON.stringify(m, null, 1)}\n`;
  }
  const list = box.map((m) => ({
    id: m.id, from: m.from, subject: m.subject, received: m.received, read: m.read, attachments: m.attachments.length,
    preview: text(m.html).slice(0, 120),
    // What the search box searches: who it is from, the subject and the whole message, as a mail server would.
    search: `${m.from.name} ${m.from.address} ${m.subject} ${text(m.html)} ${m.attachments.map((a) => a.name).join(' ')}`.toLowerCase(),
  }));
  files['mail/data/inbox.json'] = `${JSON.stringify({ mailbox: MAILBOX, today: TODAY, messages: list }, null, 1)}\n`;
  return files;
}

// What the app shows, as text, for a page of it (mail/inbox, mail/inbox/id/<id>, mail/search?q=…): its bar, the
// folders, the rows of the list in view (as the app draws them, 15 at a time) and the message open in the reading
// pane. For what reads pages as text with no browser (tests/tools/assistant-eval.mjs), as the person's tab would.
const lines = (html) => html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d|td|th|table)>/gi, '\n').replace(/<[^>]+>/g, ' ')
  .replace(/&(lt|gt|amp|quot);/g, (_, e) => ENTITY[e]).split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
export function mailPageText(path, box) {
  const [route, query = ''] = String(path).replace(/^mail\//, '').split('?');
  const id = (/^inbox\/id\/([\w-]+)/.exec(route) || [])[1] || null;
  const q = route.startsWith('search') ? (new URLSearchParams(query).get('q') || '').toLowerCase() : '';
  const rows = q ? box.filter((m) => `${m.from.name} ${m.from.address} ${m.subject} ${text(m.html)}`.toLowerCase().includes(q)) : box;
  const at = id ? Math.max(0, rows.findIndex((m) => m.id === id) - 2) : 0;
  const out = [`${APP_NAME} (fictional)`, 'Search', MAILBOX.name, 'New mail', 'Inbox', 'Sent items', q ? `Results for “${q}” (${rows.length})` : 'Inbox'];
  for (const m of rows.slice(at, at + 15)) out.push(m.from.name, m.subject, m.received.slice(11, 16), text(m.html).slice(0, 120));
  const m = id && box.find((x) => x.id === id);
  if (m) {
    out.push(m.subject, `${m.from.name} <${m.from.address}>`, `To: ${m.to.map((p) => p.name).join('; ')}`, m.received.replace('T', ' '));
    for (const a of m.attachments) out.push(`${a.name} ${a.size}`);
    out.push(...lines(m.html), ...(m.history ? ['…'] : []), 'Reply', 'Forward');
  } else out.push(rows.length ? 'Select an item to read' : 'We didn’t find anything. Check the spelling, or try other words.');
  return out.join('\n');
}

/** The mail id of the message for a Customer Messages id or a record (MSG-…, NC-1234-2, HH-…). */
export const mailFor = (box, ref, kind = null) => box.find((m) => m.ref === ref && (!kind || m.kind === kind)) || null;
