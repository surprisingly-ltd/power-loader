// The demo's Hardship Fund (demo/hardship/): the council's system for its hardship fund, where each client's household
// is recorded a person at a time, and the fund's application form is. Made from the same fictional world as the
// other systems (tools/build-demo-systems.mjs), with the household's other people from their own seeded stream
// (SEED + 3), so every existing case, record and page keeps its values.
//
// It is there for the Hardship fund award procedure (demo/library/procedures/northshire-handbook/hardship-fund.json),
// whose logic a flow can't express: a decision on an amount, on an age worked out from a date of birth, an
// "either … or", a total of several incomes compared with a limit, a value for each person in the household, a wait,
// and a date worked out from another.
//
//   hardship/index.html                    every household, by client ID (25 a page)
//   hardship/household-NC-xxxx.html        a household: its people, each a link to their record, and Apply
//   hardship/member-NC-xxxx-n.html         one person's record: name, relationship, date of birth, work, weekly income
//                                          (person 1 is the client, with the weekly income the income record shows)
//   hardship/apply-NC-xxxx.html            the application form for that client: boxes for each person's name and
//                                          weekly income, the household's total, the client's age and the review date
//   hardship/submitted.html                what the form shows once sent
//
// No page says the household's total or the client's age: the caseworker works them out. Nothing here is real.
import { PAGE_SIZE, SEED, TODAY, addDays, esc, makeRng, money, page, uk } from './build-demo-systems.mjs';

/** The most people a household has (the case page's People in household is 1 to 5), and so the form's rows. */
export const MAX_PEOPLE = 5;
/** The fund's limit on the household's weekly income, and the arrears it starts at, as the procedure says. */
export const INCOME_LIMIT = 700;
export const ARREARS_FROM = 500;
export const PENSION_AGE = 66;

const FIRST = ['Amelia', 'Noah', 'Isla', 'Leo', 'Freya', 'Theo', 'Ava', 'Oscar', 'Ivy', 'Arthur', 'Rosie', 'Alfie', 'Maya', 'Finley', 'Zara', 'Reuben', 'Nadia', 'Kofi', 'Lena', 'Tariq'];
const WORK = ['Employed (full-time)', 'Employed (part-time)', 'Employed (zero-hours)', 'Not working'];

/** Whole years from an ISO date of birth to an ISO day. */
export const ageOn = (dob, on = TODAY) => {
  const [y, m, d] = dob.split('-').map(Number);
  const [Y, M, D] = on.split('-').map(Number);
  return Y - y - (M < m || (M === m && D < d) ? 1 : 0);
};

/**
 * Each case's household as the Hardship Fund records it: Map case no → [{ n, firstName, lastName, relationship, dob,
 * work, weekly }], the client first (their own income record's weekly income), c.household people in all.
 */
export function buildHouseholds(cases, seed = SEED + 3) {
  const rng = makeRng(seed);
  const out = new Map();
  for (const c of cases) {
    const p = c.person;
    const people = [{ n: 1, firstName: p.firstName, lastName: p.lastName, relationship: 'Client', dob: p.dob, work: c.income.status, weekly: c.income.weekly }];
    for (let n = 2; n <= c.household; n++) {
      const kind = n === 2 && rng.chance(0.6) ? 'Partner' : rng.pick(['Child', 'Child', 'Child', 'Child', 'Parent', 'Lodger']);
      const year = Number(p.dob.slice(0, 4));
      const born = kind === 'Partner' ? year + rng.int(-4, 4) : kind === 'Parent' ? year - rng.int(20, 32) : kind === 'Lodger' ? rng.int(1960, 2004) : Math.min(2024, year + rng.int(18, 38));
      const dob = `${born}-${String(rng.int(1, 12)).padStart(2, '0')}-${String(rng.int(1, 28)).padStart(2, '0')}`;
      const child = ageOn(dob) < 16;
      const work = child ? 'Under 16' : rng.pick(WORK);
      const weekly = work === 'Under 16' || work === 'Not working' ? 0 : Math.round(rng.int(6000, work.includes('full') ? 52000 : 30000)) / 100;
      people.push({ n, firstName: rng.pick(FIRST), lastName: kind === 'Lodger' ? rng.pick(['Morley', 'Ashworth', 'Quinn', 'Darby']) : p.lastName, relationship: kind, dob: dob > TODAY ? addDays(TODAY, -400) : dob, work, weekly });
    }
    out.set(c.no, people);
  }
  return out;
}

/** The household's weekly income, as the procedure has the caseworker add it up. */
export const householdIncome = (people) => Math.round(people.reduce((n, x) => n + x.weekly, 0) * 100) / 100;

const name = (x) => `${x.firstName} ${x.lastName}`;
const dl = (pairs) => `<dl>\n${pairs.map(([k, v]) => `  <dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('\n')}\n</dl>`;

function listPage(cases, homes, n, pages) {
  const list = cases.slice((n - 1) * PAGE_SIZE, n * PAGE_SIZE);
  const file = (k) => (k === 1 ? 'index.html' : `index-${k}.html`);
  const nav = pages > 1 ? `<nav class="paging" aria-label="Households">${Array.from({ length: pages }, (_, i) => (i + 1 === n ? `<span aria-current="page">${i + 1}</span>` : `<a href="${file(i + 1)}">${i + 1}</a>`)).join(' ')}</nav>` : '';
  const body = `<section class="panel" id="households">
  <h1>Households</h1>
  <p>Find the client by their client ID.</p>
  <table>
    <thead><tr><th scope="col">Client ID</th><th scope="col">Client</th><th scope="col" class="num">People</th></tr></thead>
    <tbody>
${list.map((c) => `      <tr><td><a href="household-${c.clientId}.html">${c.clientId}</a></td><td>${esc(name(c.person))}</td><td class="num">${homes.get(c.no).length}</td></tr>`).join('\n')}
    </tbody>
  </table>
  ${nav}
</section>`;
  return page({ file: `hardship/${file(n)}`, system: 'hardship', title: 'Households', body });
}

function householdPage(c, people) {
  const body = `<nav aria-label="Breadcrumb"><p class="breadcrumbs"><a href="index.html">Households</a> › ${c.clientId}</p></nav>
<section class="panel" id="household">
  <h1>Household of ${esc(name(c.person))}</h1>
  ${dl([['Client ID', c.clientId], ['People in household', String(people.length)]])}
  <h2>People</h2>
  <table id="people">
    <thead><tr><th scope="col">Person</th><th scope="col">Name</th><th scope="col">Relationship</th></tr></thead>
    <tbody>
${people.map((x) => `      <tr><td>${x.n}</td><td><a href="member-${c.clientId}-${x.n}.html">${esc(name(x))}</a></td><td>${x.relationship}</td></tr>`).join('\n')}
    </tbody>
  </table>
  <p>Open each person’s record for their work and income.</p>
</section>
<section class="panel" id="apply">
  <h2>Hardship fund</h2>
  <p><a href="apply-${c.clientId}.html">Apply to the hardship fund</a></p>
</section>`;
  return page({ file: `hardship/household-${c.clientId}.html`, system: 'hardship', title: `Household ${c.clientId}`, body });
}

function memberPage(c, x, of) {
  const body = `<nav aria-label="Breadcrumb"><p class="breadcrumbs"><a href="index.html">Households</a> › <a href="household-${c.clientId}.html">${c.clientId}</a> › Person ${x.n} of ${of}</p></nav>
<section class="panel" id="person">
  <h1>${esc(name(x))}</h1>
  ${dl([['Name', name(x)], ['Relationship to the client', x.relationship], ['Date of birth', uk(x.dob)], ['Work', x.work], ['Weekly income', money(x.weekly)]])}
  <p><a href="household-${c.clientId}.html">Back to the household</a></p>
</section>`;
  return page({ file: `hardship/member-${c.clientId}-${x.n}.html`, system: 'hardship', title: `${name(x)} (${c.clientId})`, body });
}

const box = (id, label, type = '') => `<p><label for="${id}">${label}</label><br><input id="${id}" name="${id}"${type ? ` type="${type}"` : ''}></p>`;

function applyPage(c) {
  const rows = Array.from({ length: MAX_PEOPLE }, (_, i) => `    <tr><th scope="row">Person ${i + 1}</th><td><input id="m${i + 1}-name" name="m${i + 1}-name" aria-label="Person ${i + 1}: name"></td><td><input id="m${i + 1}-income" name="m${i + 1}-income" aria-label="Person ${i + 1}: weekly income (£)"></td></tr>`).join('\n');
  const body = `<nav aria-label="Breadcrumb"><p class="breadcrumbs"><a href="index.html">Households</a> › <a href="household-${c.clientId}.html">${c.clientId}</a> › Apply</p></nav>
<form id="hardship-fund" class="panel" action="submitted.html" autocomplete="off">
  <h1>Apply to the hardship fund</h1>
  <fieldset>
    <legend>Client</legend>
    ${box('h-client', 'Client ID')}
    ${box('h-first', 'First name')}
    ${box('h-last', 'Last name')}
    ${box('h-dob', 'Date of birth', 'date')}
    ${box('h-age', 'Age today (years)')}
    ${box('h-tenancy', 'Landlord reference')}
    ${box('h-arrears', 'Arrears (£)')}
  </fieldset>
  <fieldset>
    <legend>Household</legend>
    ${box('h-people', 'People in household')}
    <table id="members">
    <thead><tr><th scope="col">Person</th><th scope="col">Name</th><th scope="col">Weekly income (£)</th></tr></thead>
    <tbody>
${rows}
    </tbody>
    </table>
    ${box('h-total', 'Household weekly income, everyone added up (£)')}
  </fieldset>
  ${box('h-review', 'Review due', 'date')}
  <p><label for="h-reason">Why is help needed?</label><br><textarea id="h-reason" name="h-reason" rows="4"></textarea></p>
  <input type="hidden" name="client" value="${c.clientId}">
  <p><button type="submit">Send application</button></p>
</form>`;
  return page({ file: `hardship/apply-${c.clientId}.html`, system: 'hardship', title: `Apply ${c.clientId}`, body });
}

function submittedPage() {
  const body = `<section class="panel" id="confirmation">
  <h1>Application sent</h1>
  <p>The fund team replies within 5 working days. Check the rent account again in 14 days.</p>
  <p><a href="index.html">Back to households</a></p>
</section>`;
  return page({ file: 'hardship/submitted.html', system: 'hardship', title: 'Application sent', body });
}

/** Every page of the Hardship Fund, { 'hardship/…': html }. */
export function hardshipFiles(cases, homes = buildHouseholds(cases)) {
  const files = { 'hardship/submitted.html': submittedPage() };
  const sorted = [...cases].sort((a, b) => a.clientId.localeCompare(b.clientId));
  const pages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  for (let n = 1; n <= pages; n++) files[`hardship/${n === 1 ? 'index.html' : `index-${n}.html`}`] = listPage(sorted, homes, n, pages);
  for (const c of cases) {
    const people = homes.get(c.no);
    files[`hardship/household-${c.clientId}.html`] = householdPage(c, people);
    files[`hardship/apply-${c.clientId}.html`] = applyPage(c);
    for (const x of people) files[`hardship/member-${c.clientId}-${x.n}.html`] = memberPage(c, x, people.length);
  }
  return files;
}

/**
 * Where a case goes in the Hardship fund award procedure, from its facts as the systems show them:
 *   advice     arrears of £500 or less
 *   pension    the client is 66 or older
 *   notEligible working and not on Universal Credit
 *   overLimit  the household's weekly income is £700 or more (the check fails)
 *   notice / noNotice   an application, its review 28 days after the notice was served, or from today
 */
export function hardshipRoute(c, people, recovery) {
  if (!(c.tenancy.arrears > ARREARS_FROM)) return 'advice';
  if (ageOn(c.person.dob) >= PENSION_AGE) return 'pension';
  if (!(c.income.status === 'Not working' || c.income.ucFrom)) return 'notEligible';
  if (!(householdIncome(people) < INCOME_LIMIT)) return 'overLimit';
  return recovery?.notice ? 'notice' : 'noNotice';
}
