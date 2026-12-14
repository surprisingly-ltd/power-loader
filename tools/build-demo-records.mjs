// The demo's Tenancy Records viewer (demo/records/): a fictional records system made from the same cases as the
// other systems (tools/build-demo-systems.mjs), whose pages hold a case's values in the places that are hard to
// read. It is there to work Power Loader's reading (lib/extract.js, lib/locators.js) the way real record viewers
// do, each value in one hard place:
//   - Identity tab: the NI number is in a tab panel that is hidden until its tab is clicked (role=tablist)
//   - Contact tab: the email address isn't in the page at all until the tab is clicked (fetched, data/<no>.json)
//   - Age: the date of birth is only in the age's title (a tooltip)
//   - Call button: the phone number is only in the button's aria-label
//   - Linked records: a grid of cards with no labels, an icon and a reference each (the Universal Credit one)
//   - Tenancy: its type is behind a "Show more" button; its reference is inside a web component's open shadow
//     root, and the landlord in a closed one
//   - Tenancy and Notice both have a "Date": the tenancy's start and the notice's served date
//   - Charges: a table with merged cells (a two-row heading, a year over three rows); the monthly rent is in it
//   - Universal Credit: the housing element is written as pounds and pence in two elements, with no point
//   - Income: the employer is drawn 2 seconds after the page loads; the weekly income after 6 seconds, the part
//     marked aria-busy while it loads
//   - Rent account: the arrears are in a same-origin iframe (account-<no>.html)
//   - Letters: a list of letters, 5 a page, newest first; the tenancy agreement's row is on page 1, 2 or 3
// Every value is the case's own (buildData(), buildRecovery()), so a clip can be checked. The only script is
// demo/assets/records.js (tabs, Show more, the late parts). Nothing here is real.
import {
  makeRng, addDays, uk, money, esc, fullName, TODAY, SEED,
} from './build-demo-systems.mjs';

export const RECORDS = { name: 'Northshire Tenancy Records', dir: 'records' };
export const LETTERS_PAGE = 5;
/** Seconds after load the Income part's employer, then weekly income, are drawn. */
export const LATE = { employer: 2, weekly: 6 };

const FILLERS = ['Rent statement', 'Arrears reminder', 'Annual rent review', 'Gas safety visit', 'Repair appointment', 'Tenant newsletter', 'Rent statement', 'Arrears reminder'];

/** The letters a tenancy has, newest first: some newer ones, then the tenancy agreement, then older ones. */
export function lettersOf(c) {
  const rng = makeRng(SEED + 70 + c.no);
  const newer = rng.int(1, 13);
  const out = [];
  let at = TODAY;
  for (let i = 0; i < newer; i++) {
    at = addDays(at, -rng.int(9, 40));
    if (at <= c.tenancy.start) at = addDays(c.tenancy.start, newer - i);
    out.push({ date: at, title: FILLERS[(c.no + i) % FILLERS.length] });
  }
  out.push({ date: c.tenancy.start, title: 'Tenancy agreement signed' });
  out.push({ date: addDays(c.tenancy.start, -rng.int(5, 20)), title: 'Offer of tenancy' });
  return out;
}
/** The page (1-based) of the letters list the tenancy agreement is on. */
export const agreementPage = (c) => Math.floor(lettersOf(c).findIndex((l) => l.title === 'Tenancy agreement signed') / LETTERS_PAGE) + 1;

const age = (dob) => {
  const [y, m, d] = dob.split('-').map(Number);
  const [ty, tm, td] = TODAY.split('-').map(Number);
  return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
};
const pence = (n) => { const [p, q] = n.toFixed(2).split('.'); return [`£${Number(p).toLocaleString('en-GB')}`, q]; };

const STYLE = `<style>
.sys-records .topbar { background: #4b2f5e; }
[role=tablist] { display: flex; gap: 4px; border-bottom: 1px solid #dde1e6; margin-bottom: 10px; }
[role=tab] { background: #fff; color: #24364b; border-radius: 4px 4px 0 0; }
[role=tab][aria-selected=true] { background: #24364b; color: #fff; }
.more.is-collapsed { display: none; }
.cards { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; list-style: none; padding: 0; margin: 0; }
.card { border: 1px solid #dde1e6; border-radius: 6px; padding: 10px; font-size: 1.1rem; }
.card .icon { display: block; font-size: 1.6rem; color: #4b2f5e; }
.pence { font-size: .7em; }
.call { float: right; }
iframe { width: 100%; height: 130px; border: 1px solid #dde1e6; border-radius: 6px; }
</style>`;

function frame({ file, title, body, script = false, bare = false }) {
  const up = '../'.repeat(file.split('/').length - 1);
  if (bare) {
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<link rel="stylesheet" href="${up}assets/systems.css">
</head>
<body style="background:#fff;margin:8px">
<main>
${body}
</main>
</body>
</html>
`;
  }
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} – ${esc(RECORDS.name)}</title>
<link rel="stylesheet" href="${up}assets/systems.css">
${STYLE}
</head>
<body class="sys-records">
<a class="skip-link" href="#main-content">Skip to main content</a>
<header class="topbar"><a class="system" href="index.html">${esc(RECORDS.name)} <small>(fictional)</small></a>
<nav aria-label="Records"><a href="index.html">All records</a></nav>
<span class="user">Logged in as <b>A. Worker (Housing Support Team)</b></span></header>
<span id="main-content"></span>
<main>
${body}
</main>
<footer class="foot">A fictional system for the Power Loader demo. Every person and record here is made up.</footer>
${script ? `<script src="${up}assets/records.js"></script>\n` : ''}</body>
</html>
`;
}

function indexPage(cases) {
  const body = `<section class="panel">
  <h1>Tenancy records</h1>
  <table>
    <thead><tr><th scope="col">Record</th><th scope="col">Tenant</th><th scope="col">Case</th></tr></thead>
    <tbody>
${cases.map((c) => `      <tr><td><a href="record-${c.no}.html">${c.tenancy.ref}</a></td><td>${esc(fullName(c.person))}</td><td>${c.ref}</td></tr>`).join('\n')}
    </tbody>
  </table>
</section>`;
  return frame({ file: 'records/index.html', title: 'Tenancy records', body });
}

function recordPage(c, r) {
  const p = c.person;
  const t = c.tenancy;
  const weeklyRent = Math.round(t.rent * 12 / 52 * 100) / 100;
  const service = 12.5;
  const [hp, hq] = r.uc ? pence(r.uc.housing) : ['', ''];
  const body = `<section class="panel" id="person">
  <button type="button" class="call" aria-label="Call ${esc(p.phone)}">☎ Call</button>
  <h1>${esc(fullName(p))}</h1>
  <div role="tablist" aria-label="Person">
    <button type="button" role="tab" id="tab-summary" aria-controls="panel-summary" aria-selected="true">Summary</button>
    <button type="button" role="tab" id="tab-identity" aria-controls="panel-identity" aria-selected="false" tabindex="-1">Identity</button>
    <button type="button" role="tab" id="tab-contact" aria-controls="panel-contact" aria-selected="false" tabindex="-1">Contact</button>
  </div>
  <div role="tabpanel" id="panel-summary" aria-labelledby="tab-summary">
    <dl>
      <dt>Case</dt><dd>${c.ref}</dd>
      <dt>Age</dt><dd><abbr title="Born ${uk(p.dob)}">${age(p.dob)}</abbr></dd>
      <dt>Household</dt><dd>${c.household}</dd>
    </dl>
  </div>
  <div role="tabpanel" id="panel-identity" aria-labelledby="tab-identity" hidden>
    <dl>
      <dt>Client ID</dt><dd>${c.clientId}</dd>
      <dt>NI number</dt><dd>${p.nino}</dd>
    </dl>
  </div>
  <div role="tabpanel" id="panel-contact" aria-labelledby="tab-contact" data-record="${c.no}" hidden></div>
</section>
<section class="panel" id="linked">
  <h2>Linked records</h2>
  <ul class="cards">
    <li class="card card--council"><span class="icon" aria-hidden="true">⌂</span><span class="ref">${c.clientId}</span></li>
    <li class="card card--landlord"><span class="icon" aria-hidden="true">⚿</span><span class="ref">${t.ref}</span></li>
    <li class="card card--uc"><span class="icon" aria-hidden="true">◈</span><span class="ref">${r.uc ? r.uc.ref : '—'}</span></li>
  </ul>
</section>
<section class="panel" id="tenancy">
  <h2>Tenancy</h2>
  <tenancy-summary><template shadowrootmode="open"><dl><dt>Tenancy reference</dt><dd>${t.ref}</dd><dt>Rent paid to</dt><dd>${r.uc?.paidTo === 'harbour' ? 'Landlord direct' : 'Tenant'}</dd></dl></template></tenancy-summary>
  <landlord-badge><template shadowrootmode="closed"><p>Landlord: Harbour Homes Ltd</p></template></landlord-badge>
  <dl>
    <dt>Date</dt><dd>${uk(t.start)}</dd>
  </dl>
  <div class="more is-collapsed" id="tenancy-more">
    <dl>
      <dt>Tenancy type</dt><dd>${t.type}</dd>
    </dl>
  </div>
  <button type="button" class="secondary" aria-expanded="false" aria-controls="tenancy-more" data-more>Show more</button>
</section>
<section class="panel" id="notice">
  <h2>Notice</h2>
  ${r.notice ? `<dl>
    <dt>Date</dt><dd>${uk(r.notice.served)}</dd>
    <dt>Grounds</dt><dd>${r.notice.grounds}</dd>
  </dl>` : '<p>No notice served</p>'}
</section>
<section class="panel">
  <h2>Charges</h2>
  <table id="charges">
    <thead>
      <tr><th scope="col" rowspan="2">Year</th><th scope="col" rowspan="2">Charge</th><th scope="colgroup" colspan="2">Amount</th></tr>
      <tr><th scope="col" class="num">Weekly</th><th scope="col" class="num">Monthly</th></tr>
    </thead>
    <tbody>
      <tr><td rowspan="2">2026/27</td><td>Rent</td><td class="num">${money(weeklyRent)}</td><td class="num">${money(t.rent)}</td></tr>
      <tr><td>Service charge</td><td class="num">${money(service)}</td><td class="num">${money(Math.round(service * 52 / 12 * 100) / 100)}</td></tr>
      <tr><td colspan="2">Total</td><td class="num">${money(weeklyRent + service)}</td><td class="num">${money(Math.round((t.rent + service * 52 / 12) * 100) / 100)}</td></tr>
    </tbody>
  </table>
</section>
<section class="panel" id="uc">
  <h2>Universal Credit</h2>
  ${r.uc ? `<dl>
    <dt>Housing element</dt><dd><span class="pounds">${hp}</span><sup class="pence">${hq}</sup> a month</dd>
  </dl>` : '<p>Not on Universal Credit</p>'}
</section>
<section class="panel" id="income" data-record="${c.no}">
  <h2>Income</h2>
  <dl>
    <dt>Employer</dt><dd id="employer"></dd>
  </dl>
  <div id="weekly" aria-busy="true"><p>Loading…</p></div>
</section>
<section class="panel" id="account">
  <h2>Rent account</h2>
  <iframe src="account-${c.no}.html" title="Rent account"></iframe>
</section>
<section class="panel">
  <h2>Letters</h2>
  <p><a href="letters-${c.no}.html">Letters sent and received</a></p>
</section>`;
  return frame({ file: `records/record-${c.no}.html`, title: `Record ${t.ref}`, body, script: true });
}

function accountPage(c) {
  const body = `<dl>
  <dt>Statement date</dt><dd>${uk(TODAY)}</dd>
  <dt>Arrears</dt><dd>${money(c.tenancy.arrears)}</dd>
</dl>`;
  return frame({ file: `records/account-${c.no}.html`, title: 'Rent account', body, bare: true });
}

function lettersPages(c) {
  const all = lettersOf(c);
  const pages = Math.ceil(all.length / LETTERS_PAGE);
  const name = (k) => (k === 1 ? `letters-${c.no}.html` : `letters-${c.no}-${k}.html`);
  const out = {};
  for (let n = 1; n <= pages; n++) {
    const rows = all.slice((n - 1) * LETTERS_PAGE, n * LETTERS_PAGE);
    const nav = `<nav class="paging" aria-label="Pages of letters">${Array.from({ length: pages }, (_, i) => (i + 1 === n ? `<span aria-current="page">${i + 1}</span>` : `<a href="${name(i + 1)}">${i + 1}</a>`)).join(' ')}${n < pages ? ` <a href="${name(n + 1)}" rel="next">Next page</a>` : ''}</nav>`;
    const body = `<nav aria-label="Breadcrumb"><p class="breadcrumbs"><a href="record-${c.no}.html">${c.tenancy.ref}</a> › Letters</p></nav>
<section class="panel">
  <h1>Letters</h1>
  <table id="letters">
    <thead><tr><th scope="col">Date</th><th scope="col">Letter</th></tr></thead>
    <tbody>
${rows.map((l) => `      <tr><td>${uk(l.date)}</td><td>${esc(l.title)}</td></tr>`).join('\n')}
    </tbody>
  </table>
  ${nav}
</section>`;
    out[`records/${name(n)}`] = frame({ file: `records/${name(n)}`, title: `Letters ${c.tenancy.ref}`, body });
  }
  return out;
}

/** Every file of the records viewer, paths relative to demo/. */
export function recordsFiles(cases, recovery) {
  const files = { 'records/index.html': indexPage(cases) };
  for (const c of cases) {
    const r = recovery.get(c.no);
    files[`records/record-${c.no}.html`] = recordPage(c, r);
    files[`records/account-${c.no}.html`] = accountPage(c);
    files[`records/data/${c.no}.json`] = `${JSON.stringify({ email: c.person.email, employer: c.income.employer || 'None', weekly: money(c.income.weekly) }, null, 1)}\n`;
    Object.assign(files, lettersPages(c));
  }
  return files;
}
