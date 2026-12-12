// The demo's systems whose addresses are awkward: how a flow gets to the right page for a case. Each is keyed by
// something other than Case Manager's case number, made from the same fictional cases (tools/build-demo-systems.mjs
// buildData()) and their own seeded stream (SEED + 3), so every other system keeps its values.
//
//   demo/ledger/    Housing Ledger: a folder per case, at the case reference with its slashes, as Case Manager shows
//                   it: ledger/case/HSG/2026/1042/ (index.html lists every case)
//   demo/claims/    Claims Hub: a one page app with hash routes, app.html#/claims/NC-1234, drawn by
//                   assets/addresses.js from claims/data/NC-1234.json; #/ lists every client
//   demo/plans/     Support Plans: an address with two ids, plans/clients/NC-1234/claims/CL-12345.html, the claim
//                   number found only on Claims Hub
//   demo/credits/   Credits record: one page keyed by its query string, record.html?id=QQ123456C&tab=income (the NI
//                   number without spaces, where Case Manager spaces it); tab=summary doesn't show the amount
//   demo/rents/     Rent statements: keyed by the tenancy number with leading zeros and no HH-:
//                   rents/statement/0037571.html for HH-37571
//   demo/ctax/      Council Tax: reached only by a search, a form that GETs search.html?nino=… (any spacing)
//   demo/verify/    Identity checks: reached only by a search that never changes the address (a POST-style form,
//                   drawn in place by assets/addresses.js): no address gives one person's record
//
// assets/addresses.js (committed, like casework.js) is the only script; it never changes a record and sends nothing.
import { makeRng, SEED, addDays, uk, money, esc, fullName, TODAY } from './build-demo-systems.mjs';

/** The folders this builder owns, under demo/. */
export const ADDRESS_DIRS = ['ledger', 'claims', 'plans', 'credits', 'rents', 'ctax', 'verify'];

const SYSTEMS = {
  ledger: { name: 'Housing Ledger', nav: [['Cases', 'index.html']] },
  claims: { name: 'Claims Hub', nav: [['Clients', 'app.html#/']] },
  plans: { name: 'Support Plans', nav: [['Clients', 'index.html']] },
  credits: { name: 'Credits record', nav: [['Records', 'index.html']] },
  rents: { name: 'Rent statements', nav: [['Statements', 'index.html']] },
  ctax: { name: 'Council Tax', nav: [['Find an account', 'index.html']] },
  verify: { name: 'Identity checks', nav: [['Check a person', 'index.html']] },
};

/** The tenancy number as Rent statements writes it: digits only, seven of them. */
export const statementNo = (tenancyRef) => tenancyRef.replace(/\D/g, '').padStart(7, '0');
const BANDS = ['A', 'B', 'C', 'D', 'E'];
const STATUSES = ['Live', 'Live', 'Live', 'Suspended'];
const WORKERS = ['E. Mentor', 'F. Coach', 'G. Navigator'];

/** Each case's records in these systems: { no → { award, claim, plan, credit, ctax, check } }. */
export function addressData(cases, seed = SEED + 3) {
  const rng = makeRng(seed);
  const used = new Set();
  const out = new Map();
  for (const c of cases) {
    let claimNo;
    do claimNo = `CL-${rng.int(10000, 99999)}`; while (used.has(claimNo));
    used.add(claimNo);
    out.set(c.no, {
      award: { weekly: rng.int(4000, 19000) / 100, from: addDays(TODAY, -rng.int(30, 700)) },
      claim: { no: claimNo, status: rng.pick(STATUSES), start: addDays(TODAY, -rng.int(60, 900)) },
      plan: { review: addDays(TODAY, rng.int(10, 120)), worker: rng.pick(WORKERS) },
      credit: { weekly: rng.int(1000, 9000) / 100 },
      ctax: { band: rng.pick(BANDS), support: rng.int(200, 2400) / 100 },
      check: { on: addDays(TODAY, -rng.int(5, 400)), result: rng.chance(0.85) ? 'Identity confirmed' : 'More evidence needed' },
    });
  }
  return out;
}

function shell({ file, system, title, body, script = false }) {
  const s = SYSTEMS[system];
  const up = '../'.repeat(file.split('/').length - 1);
  const home = '../'.repeat(file.split('/').length - 2);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} – ${esc(s.name)}</title>
<link rel="stylesheet" href="${up}assets/systems.css">
</head>
<body class="sys-${system}" data-app="${system}">
<a class="skip-link" href="#main-content">Skip to main content</a>
<header class="topbar"><a class="system" href="${home}${s.nav[0][1]}">${esc(s.name)} <small>(fictional)</small></a>
<nav aria-label="${esc(s.name)}">${s.nav.map(([label, href]) => `<a href="${home}${href}">${label}</a>`).join('')}</nav>
<span class="user">Logged in as <b>A. Worker</b></span></header>
<span id="main-content"></span>
<main>
${body}
</main>
<footer class="foot">A fictional system for the Power Loader demo. Every person and record here is made up.</footer>
${script ? `<script src="${up}assets/addresses.js"></script>\n` : ''}</body>
</html>
`;
}

const dl = (pairs) => `<dl>\n${pairs.map(([k, v]) => `  <dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('\n')}\n</dl>`;
const list = (rows) => `<table>\n<thead><tr><th scope="col">Name</th><th scope="col">Record</th></tr></thead>\n<tbody>\n${rows.map(([name, href, text]) => `<tr><td>${esc(name)}</td><td><a href="${href}">${esc(text)}</a></td></tr>`).join('\n')}\n</tbody>\n</table>`;
const json = (v) => `${JSON.stringify(v, null, 1)}\n`;

/** Every file: { 'ledger/index.html': text, … }, paths relative to demo/. */
export function addressFiles(cases, data = addressData(cases)) {
  const f = {};
  const people = [...cases].sort((a, b) => a.person.lastName.localeCompare(b.person.lastName, 'en-GB') || a.no - b.no);
  // Housing Ledger: the case reference's slashes are folders.
  f['ledger/index.html'] = shell({ file: 'ledger/index.html', system: 'ledger', title: 'Cases', body: `<section class="panel"><h1>Cases</h1>\n${list(cases.map((c) => [fullName(c.person), `case/${c.ref}/index.html`, c.ref]))}\n</section>` });
  for (const c of cases) {
    const d = data.get(c.no);
    const file = `ledger/case/${c.ref}/index.html`;
    f[file] = shell({ file, system: 'ledger', title: `Ledger ${c.ref}`, body: `<section class="panel" id="award">\n<h1>Housing costs ledger</h1>\n${dl([['Case reference', c.ref], ['Client', fullName(c.person)], ['Weekly housing costs award', money(d.award.weekly)], ['Award from', uk(d.award.from)]])}\n</section>` });
  }
  // Claims Hub: one shell; the hash route says which client, and the script draws their claim from data/.
  f['claims/app.html'] = shell({ file: 'claims/app.html', system: 'claims', title: 'Claims Hub', body: '<section class="panel" id="view" aria-live="polite"><p>Loading…</p></section>', script: true });
  f['claims/data/index.json'] = json(people.map((c) => ({ name: fullName(c.person), clientId: c.clientId })));
  for (const c of cases) {
    const d = data.get(c.no);
    f[`claims/data/${c.clientId}.json`] = json({ clientId: c.clientId, name: fullName(c.person), claim: { number: d.claim.no, status: d.claim.status, start: uk(d.claim.start) } });
  }
  // Support Plans: a client's folder, and a page per claim in it.
  f['plans/index.html'] = shell({ file: 'plans/index.html', system: 'plans', title: 'Clients', body: `<section class="panel"><h1>Clients</h1>\n${list(people.map((c) => [fullName(c.person), `clients/${c.clientId}/index.html`, c.clientId]))}\n</section>` });
  for (const c of cases) {
    const d = data.get(c.no);
    const own = `plans/clients/${c.clientId}/index.html`;
    f[own] = shell({ file: own, system: 'plans', title: `Client ${c.clientId}`, body: `<section class="panel"><h1>${esc(fullName(c.person))}</h1>\n<p>Claims with a support plan:</p>\n<ul><li><a href="claims/${d.claim.no}.html">${d.claim.no}</a></li></ul>\n</section>` });
    const file = `plans/clients/${c.clientId}/claims/${d.claim.no}.html`;
    f[file] = shell({ file, system: 'plans', title: `Support plan ${d.claim.no}`, body: `<section class="panel" id="plan">\n<h1>Support plan</h1>\n${dl([['Client ID', c.clientId], ['Claim number', d.claim.no], ['Support worker', d.plan.worker], ['Plan review date', uk(d.plan.review)]])}\n</section>` });
  }
  // Credits record: one page; its query string says whose record and which tab.
  f['credits/index.html'] = shell({ file: 'credits/index.html', system: 'credits', title: 'Records', body: `<section class="panel"><h1>Records</h1>\n${list(people.map((c) => [fullName(c.person), `record.html?id=${c.person.nino}&amp;tab=summary`, c.person.nino]))}\n</section>` });
  f['credits/record.html'] = shell({ file: 'credits/record.html', system: 'credits', title: 'Record', body: '<section class="panel" id="view" aria-live="polite"><p>Loading…</p></section>', script: true });
  for (const c of cases) f[`credits/data/${c.person.nino}.json`] = json({ nino: c.person.nino, name: fullName(c.person), weeklyCredit: money(data.get(c.no).credit.weekly) });
  // Rent statements: the tenancy number its own way.
  const tenants = cases.filter((c) => c.tenancy?.ref);
  f['rents/index.html'] = shell({ file: 'rents/index.html', system: 'rents', title: 'Statements', body: `<section class="panel"><h1>Statements</h1>\n${list(tenants.map((c) => [fullName(c.person), `statement/${statementNo(c.tenancy.ref)}.html`, statementNo(c.tenancy.ref)]))}\n</section>` });
  for (const c of tenants) {
    const no = statementNo(c.tenancy.ref);
    const file = `rents/statement/${no}.html`;
    f[file] = shell({ file, system: 'rents', title: `Statement ${no}`, body: `<section class="panel" id="statement">\n<h1>Rent statement</h1>\n${dl([['Tenancy number', no], ['Tenant', fullName(c.person)], ['Statement balance', money(c.tenancy.arrears)]])}\n</section>` });
  }
  // Council Tax: a search form; its results page draws the record from data/ by the NI number searched.
  f['ctax/index.html'] = shell({ file: 'ctax/index.html', system: 'ctax', title: 'Search', body: '<section class="panel"><h1>Find a council tax account</h1>\n<form method="get" action="search.html" role="search"><label for="nino">NI number</label> <input id="nino" name="nino" type="text" autocomplete="off"> <button type="submit">Search</button></form>\n</section>' });
  f['ctax/search.html'] = shell({ file: 'ctax/search.html', system: 'ctax', title: 'Search results', body: '<section class="panel" id="view" aria-live="polite"><p>Searching…</p></section>', script: true });
  for (const c of cases) {
    const d = data.get(c.no);
    f[`ctax/data/${c.person.nino}.json`] = json({ name: fullName(c.person), band: d.ctax.band, support: money(d.ctax.support) });
  }
  // Identity checks: the form is answered in place; the address never says whose record is shown.
  f['verify/index.html'] = shell({ file: 'verify/index.html', system: 'verify', title: 'Check a person', body: '<section class="panel"><h1>Check a person</h1>\n<form action="index.html" id="check-form"><label for="nino">NI number</label> <input id="nino" name="nino" type="text" autocomplete="off"> <button type="submit">Check</button></form>\n</section>\n<section class="panel" id="view" aria-live="polite" hidden></section>', script: true });
  for (const c of cases) {
    const d = data.get(c.no);
    f[`verify/data/${c.person.nino}.json`] = json({ name: fullName(c.person), checkedOn: uk(d.check.on), result: d.check.result });
  }
  return f;
}
