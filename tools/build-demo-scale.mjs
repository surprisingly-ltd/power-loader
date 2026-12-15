// The demo at scale (demo/scale/): pages and procedures far bigger than the other systems', to find where size
// breaks Power Loader and the ✦ Assistant. Made from the same fictional world as the other systems
// (tools/build-demo-systems.mjs), from its own seeded stream (SEED + 7), so nothing else changes.
//
//   scale/index.html                     what is here
//   scale/ledger-HH-xxxxx.html           a tenancy's whole rent ledger: about 300 KB of text, a 2,000-row
//                                        transactions table and years of account notes, with the year-end summary
//                                        (the values a flow wants) at the very bottom
//   scale/household-NC-xxxx.html         a household assessment: 300 labelled values in 15 sections, the totals last
//   scale/procedures/*.json              a procedure near every limit of lib/procedures.js LIMITS (1000 steps, just
//                                        under 500 KB, 120-character names, 50 systems, 500 values, 75 decisions),
//                                        and one copy of it just over each limit
//
// Called by tools/build-demo-systems.mjs. Pure: the same seed gives the same files.
import { buildData, esc, makeRng, money, page, pad, addDays, uk, fullName, oneLine, recoveryPlain, SEED, TODAY } from './build-demo-systems.mjs';
import { LIMITS } from '../extension/lib/procedures.js';

/** The cases with a ledger and a household page: the first three plain ones (no quirks). */
export const scaleCases = (cases) => recoveryPlain(cases).slice(0, 3);
export const LEDGER_ROWS = 2000;
export const HOUSEHOLD_VALUES = 300;

// ------------------------------------------------------------------ the rent ledger

const NOTE_WORDS = ['Rent statement sent by post.', 'Tenant called about the balance.', 'Direct debit failed: bank said no funds.', 'Payment card used at the office.',
  'Tenant asked for a breakdown of service charges.', 'Arrears letter 1 sent.', 'Arrears letter 2 sent.', 'Home visit: no answer, card left.', 'Tenant agreed to pay an extra amount each week.',
  'Housing benefit schedule received.', 'Rent increase notice sent for the new year.', 'Repairs credit applied after the boiler was out for three weeks.', 'Tenant moved to fortnightly payments.',
  'Account reviewed at the monthly arrears panel: no action.', 'Tenant was signposted to free debt advice.', 'Universal Credit housing costs started.', 'A payment was moved from the garage account.'];
const PAYMENT_KINDS = [['Payment', 'Direct debit'], ['Payment', 'Card payment'], ['Payment', 'Universal Credit housing costs'], ['Payment', 'Cash at the office'], ['Payment', 'Bank transfer']];

function ledger(c, rng) {
  // Weekly: a rent charge every Monday and most weeks a payment, oldest first, ending at TODAY.
  const weeks = LEDGER_ROWS / 2;
  let date = addDays(TODAY, -7 * weeks);
  let rent = Math.round(((c.tenancy.rent * 12) / 52) * 0.57 * 100) / 100; // weekly, rising 3% a year to about today's
  let balance = 0;
  const rows = [];
  let last = null;
  for (let w = 0; w < weeks; w++) {
    if (w && w % 52 === 0) rent = Math.round(rent * 1.03 * 100) / 100;
    balance = Math.round((balance + rent) * 100) / 100;
    rows.push({ date, type: 'Rent', what: `Weekly rent and service charge, week ${pad((w % 52) + 1)}`, ref: `R${pad(w + 1, 5)}`, debit: rent, credit: 0, balance });
    // Most weeks the rent; some weeks less or nothing; and more when the account is behind, so it never runs far behind.
    const share = balance > 4 * rent ? 1.25 : rng.chance(0.85) ? 1 : rng.chance(0.5) ? rng.int(40, 95) / 100 : 0;
    const pay = Math.round(rent * share * 100) / 100;
    const [type, what] = rng.pick(PAYMENT_KINDS);
    const on = addDays(date, rng.int(1, 5));
    balance = Math.round((balance - pay) * 100) / 100;
    rows.push({ date: on, type, what, ref: `P${pad(w + 1, 5)}`, debit: 0, credit: pay, balance });
    if (pay) last = { date: on, amount: pay };
    date = addDays(date, 7);
  }
  return { rows, balance, last, rent };
}

function notesOf(rng, years) {
  // Years of short account notes, by date: the bulk of the page's words, none of them a value a flow wants.
  const out = [];
  let date = addDays(TODAY, -365 * years);
  while (date < TODAY) {
    const n = rng.int(2, 5);
    out.push({ date, by: rng.pick(['Rents team', 'B. Officer', 'C. Caseworker', 'Income officer']), text: Array.from({ length: n }, () => rng.pick(NOTE_WORDS)).join(' ') });
    date = addDays(date, rng.int(3, 6));
  }
  return out;
}

function ledgerPage(c, rng) {
  const l = ledger(c, rng);
  const notes = notesOf(rng, 19);
  const arrears = Math.max(0, l.balance);
  const weeksBehind = Math.round((arrears / l.rent) * 10) / 10;
  const arrangement = arrears > 0 ? `${money(Math.round(arrears / 40))} a week on top of the rent, from ${uk(addDays(TODAY, -21))}` : 'None';
  const rows = l.rows.map((r) => `<tr><td>${uk(r.date)}</td><td>${r.type}</td><td>${esc(r.what)}</td><td>${r.ref}</td><td class="num">${r.debit ? money(r.debit) : ''}</td><td class="num">${r.credit ? money(r.credit) : ''}</td><td class="num">${money(r.balance)}</td></tr>`).join('\n');
  const body = `<h1>Rent ledger <small>${esc(c.tenancy.ref)}</small></h1>
<p>Every charge and payment on this tenancy since it started, oldest first, then the account notes and the year-end summary.</p>
<h2>Tenancy</h2>
<table class="fields"><tbody>
<tr><th scope="row">Tenancy reference</th><td>${esc(c.tenancy.ref)}</td></tr>
<tr><th scope="row">Property</th><td>${esc(oneLine(c.person.address))}</td></tr>
</tbody></table>
<h2>Transactions</h2>
<table class="ledger"><caption>${LEDGER_ROWS} transactions</caption>
<thead><tr><th scope="col">Date</th><th scope="col">Type</th><th scope="col">Description</th><th scope="col">Reference</th><th scope="col">Debit</th><th scope="col">Credit</th><th scope="col">Balance</th></tr></thead>
<tbody>
${rows}
</tbody></table>
<h2>Account notes</h2>
${notes.map((n) => `<p><b>${uk(n.date)}</b>, ${esc(n.by)}: ${esc(n.text)}</p>`).join('\n')}
<h2>Year-end summary</h2>
<table class="fields"><tbody>
<tr><th scope="row">Account holder</th><td>${esc(fullName(c.person))}</td></tr>
<tr><th scope="row">Weekly rent now</th><td>${money(l.rent)}</td></tr>
<tr><th scope="row">Balance carried forward</th><td>${money(l.balance)}</td></tr>
<tr><th scope="row">Arrears at year end</th><td>${money(arrears)}</td></tr>
<tr><th scope="row">Weeks in arrears</th><td>${weeksBehind}</td></tr>
<tr><th scope="row">Last payment received</th><td>${l.last ? uk(l.last.date) : 'None'}</td></tr>
<tr><th scope="row">Last payment amount</th><td>${l.last ? money(l.last.amount) : 'None'}</td></tr>
<tr><th scope="row">Payment arrangement</th><td>${esc(arrangement)}</td></tr>
</tbody></table>`;
  return {
    html: page({ file: `scale/ledger-${c.tenancy.ref}.html`, system: 'scale', title: `Rent ledger ${c.tenancy.ref}`, body }),
    values: { tenancyRef: c.tenancy.ref, accountHolder: fullName(c.person), weeklyRent: money(l.rent), balance: money(l.balance), arrears: money(arrears), lastPaymentDate: l.last ? uk(l.last.date) : 'None', lastPaymentAmount: l.last ? money(l.last.amount) : 'None' },
  };
}

// ------------------------------------------------------------------ the household assessment

const SECTIONS = ['Applicant', 'Partner', 'Dependant 1', 'Dependant 2', 'Dependant 3', 'Other adults', 'Earned income', 'Benefits', 'Other income', 'Housing costs',
  'Household bills', 'Debts', 'Savings and capital', 'Health and support', 'Housing history'];
const ITEMS = {
  person: ['Title', 'Relationship to applicant', 'Age band', 'Lives here since', 'Working status', 'Hours a week', 'In education', 'Carer', 'Registered disabled', 'Needs ground floor',
    'Shares a bedroom', 'Pays board', 'Board a week', 'Has own income', 'Income a week', 'Benefit claimed', 'Benefit a week', 'Student finance', 'Moving out soon', 'Notes on circumstances'],
  money: ['Item 1 a week', 'Item 2 a week', 'Item 3 a week', 'Item 4 a week', 'Item 5 a week', 'Item 6 a week', 'Item 7 a week', 'Item 8 a week', 'Item 9 a week', 'Item 10 a week',
    'Item 11 a week', 'Item 12 a week', 'Item 13 a week', 'Item 14 a week', 'Item 15 a week', 'Item 16 a week', 'Item 17 a week', 'Item 18 a week', 'Evidence seen', 'Checked by'],
};

function householdPage(c, rng) {
  let income = 0;
  let out = 0;
  const sections = SECTIONS.map((name, si) => {
    const kind = si < 6 || si >= 13 ? 'person' : 'money';
    const pairs = ITEMS[kind].map((item, i) => {
      const label = `${name}: ${item.toLowerCase()}`;
      if (kind === 'money' && i < 18) {
        const v = rng.chance(0.35) ? rng.int(500, 9000) / 100 : 0;
        if (si >= 6 && si <= 8) income += v; else out += v;
        return [label, money(v)];
      }
      if (item === 'Evidence seen') return [label, rng.pick(['Bank statement', 'Payslips', 'Award letter', 'None yet'])];
      if (item === 'Checked by') return [label, rng.pick(['B. Officer', 'C. Caseworker', 'D. Adviser'])];
      if (/a week$/.test(item)) return [label, money(rng.int(0, 12000) / 100)];
      if (item === 'Lives here since') return [label, uk(addDays(TODAY, -rng.int(30, 4000)))];
      if (item === 'Hours a week') return [label, String(rng.int(0, 40))];
      if (item === 'Age band') return [label, rng.pick(['Under 16', '16 to 24', '25 to 59', '60 or over'])];
      if (item === 'Title') return [label, rng.pick(['Mr', 'Ms', 'Mrs', 'Mx', 'None'])];
      if (item === 'Relationship to applicant') return [label, si === 0 ? 'Self' : rng.pick(['Partner', 'Son', 'Daughter', 'Parent', 'Lodger', 'None'])];
      if (item === 'Working status') return [label, rng.pick(['Employed', 'Self-employed', 'Not working', 'Retired', 'Student'])];
      if (item === 'Benefit claimed') return [label, rng.pick(['Universal Credit', 'Pension Credit', 'Child Benefit', 'None'])];
      if (item === 'Notes on circumstances') return [label, rng.pick(['Nothing to add.', 'Circumstances checked at the home visit.', 'Awaiting a letter from the school.'])];
      return [label, rng.pick(['Yes', 'No'])];
    });
    return { name, pairs };
  });
  const totals = [['Household size', String(c.household)], ['Total weekly income', money(Math.round(income * 100) / 100)], ['Total weekly outgoings', money(Math.round(out * 100) / 100)],
    ['Assessment outcome', income > out ? 'Can afford the rent' : 'Needs support with the rent']];
  const body = `<h1>Household assessment <small>${esc(c.clientId)}</small></h1>
<p>Client ${esc(c.clientId)}, ${esc(fullName(c.person))}. Assessed ${uk(addDays(TODAY, -3))}.</p>
${sections.map((s) => `<section><h2>${esc(s.name)}</h2>\n<dl>\n${s.pairs.map(([k, v]) => `  <dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('\n')}\n</dl></section>`).join('\n')}
<section><h2>Totals</h2>
<dl>
${totals.map(([k, v]) => `  <dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('\n')}
</dl></section>`;
  return {
    html: page({ file: `scale/household-${c.clientId}.html`, system: 'scale', title: `Household assessment ${c.clientId}`, body }),
    values: Object.fromEntries(totals),
    count: sections.reduce((n, s) => n + s.pairs.length, 0),
  };
}

// ------------------------------------------------------------------ the procedure near every limit

/** The procedure near the limits: its id, and the ids of the copies just over each one. */
export const NEAR_LIMITS = 'scale-review';
export const OVER = ['steps', 'bytes', 'name', 'systems', 'values', 'answers', 'text', 'uses', 'intro'];

// Text of exactly n characters, from a sentence repeated (plain words; nothing a privacy check would find).
const SAY = 'Follow the team’s guidance for this part of the review, and write down anything unusual in the case notes before moving on. ';
const words = (start, n) => { let s = start; while (s.length < n) s += ` ${SAY}`; return s.slice(0, n).trimEnd().padEnd(n, '.'); };
const SECTION_COUNT = 25;
const STEPS_PER_SECTION = 40;

/**
 * The near-limits procedure, as a document. pad: how long each step's text is (characters), which sets the file's
 * size. 25 sections of 40 steps each (1000 counting nested ones), each on two of the 50 systems, reading 20 of the
 * 500 values, with three decisions (one nested) and an answer that goes back.
 */
export function nearLimits(pad = 200) {
  const systems = Array.from({ length: LIMITS.systems }, (_, i) => ({ id: `sys${pad2(i + 1)}`, name: words(`Records system ${i + 1}, where the team keeps one part of a household’s housing register record`, LIMITS.name), hint: `Open it from the staff intranet’s list of systems (number ${i + 1}).` }));
  const TYPES = ['money', 'date', 'text', 'number', 'text'];
  const values = Array.from({ length: LIMITS.values }, (_, i) => ({ id: `item${pad3(i + 1)}`, name: words(`Item ${i + 1} of the household’s review record, as the system shows it under its own heading`, LIMITS.name), type: TYPES[i % TYPES.length] }));
  let n = 0;
  const id = () => `s${++n}`;
  const text = (what) => words(what, pad);
  const sections = [];
  for (let k = 0; k < SECTION_COUNT; k++) {
    const sys = systems[(2 * k) % systems.length].id;
    const sys2 = systems[(2 * k + 1) % systems.length].id;
    const mine = values.slice(20 * k, 20 * k + 20).map((v) => v.id);
    const amount = mine.find((v, i) => TYPES[(20 * k + i) % TYPES.length] === 'money');
    const read = { id: id(), kind: 'read', system: sys, reads: mine, text: text(`Section ${k + 1}: read the household’s record.`) };
    const steps = [
      { id: id(), kind: 'visit', system: sys, text: text(`Section ${k + 1}: open the household’s record.`) },
      read,
      { id: id(), kind: 'check', check: { value: amount, above: 0 }, text: text(`Section ${k + 1}: check the amount is above nothing.`) },
    ];
    const answer1 = [
      { id: id(), kind: 'note', notes: mine[1], text: text(`Section ${k + 1}: write down why.`) },
      { id: id(), kind: 'fill', system: sys2, fills: mine.slice(0, 10), text: text(`Section ${k + 1}: fill in the review form.`) },
      { id: id(), kind: 'email', email: { to: 'the tenant', subject: `Your review, part ${k + 1}`, body: `We have reviewed part ${k + 1} of your record, {${mine[0]}}.` }, text: text(`Section ${k + 1}: email the tenant.`) },
    ];
    const d1 = { id: id(), kind: 'decide', text: text(`Section ${k + 1}: what does the record show?`), answers: [] };
    const nested = { id: id(), kind: 'decide', text: text(`Section ${k + 1}: is the second record the same?`), answers: [] };
    nested.answers = [
      { answer: 'The same', steps: [{ id: id(), kind: 'other', text: text(`Section ${k + 1}: no change needed.`) }, { id: id(), kind: 'check', check: { value: mine[3], equals: 'Yes' }, text: text(`Section ${k + 1}: check it says yes.`) }] },
      { answer: 'Different', steps: [{ id: id(), kind: 'visit', system: sys2, text: text(`Section ${k + 1}: open the second system.`) }, { id: id(), kind: 'fill', system: sys2, fills: mine.slice(10, 20), text: text(`Section ${k + 1}: correct the second record.`) }] },
    ];
    d1.answers = [
      { answer: 'Everything is up to date', steps: answer1 },
      { answer: 'Something is missing', steps: [{ id: id(), kind: 'read', system: sys2, reads: mine.slice(5, 15), text: text(`Section ${k + 1}: read the second system.`) }, nested] },
      { answer: 'The record is locked', steps: [{ id: id(), kind: 'other', text: text(`Section ${k + 1}: wait for the lock to clear.`) }], back: read.id },
    ];
    steps.push(d1);
    const d2 = { id: id(), kind: 'decide', text: text(`Section ${k + 1}: which team deals with it?`), answers: [] };
    for (const team of ['Rents', 'Lettings', 'Benefits', 'Tenancy support']) {
      d2.answers.push({ answer: team, steps: [
        { id: id(), kind: 'note', notes: mine[2], text: text(`Section ${k + 1}: note what ${team} said.`) },
        { id: id(), kind: 'other', text: text(`Section ${k + 1}: pass it to ${team}.`) },
        { id: id(), kind: 'email', email: { to: `the ${team.toLowerCase()} team`, subject: `Review part ${k + 1}`, body: 'Please see the case.' }, text: text(`Section ${k + 1}: email ${team}.`) },
        { id: id(), kind: 'check', check: { value: amount, below: 100000 }, text: text(`Section ${k + 1}: check it is below the limit.`) },
      ] });
    }
    // The last section's second decision has every answer a decision may have.
    if (k === SECTION_COUNT - 1) for (let a = d2.answers.length; a < LIMITS.answers[1]; a++) d2.answers.push({ answer: a === LIMITS.answers[1] - 1 ? words('Another team, which the person names in the case notes', LIMITS.name) : `Another team (${a + 1})` });
    steps.push(d2);
    // The rest of the section's 40 steps: plain ones in a row.
    const kinds = ['note', 'other', 'email', 'fill', 'visit', 'read', 'check', 'other', 'note'];
    for (const kind of kinds) {
      const s = { id: id(), kind, text: text(`Section ${k + 1}: ${kind} step to finish the section.`) };
      if (kind === 'note') s.notes = mine[4];
      if (kind === 'email') s.email = { to: 'the tenant', subject: 'Review done', body: 'Your review is done.' };
      if (kind === 'fill') { s.system = sys; s.fills = mine.slice(15, 20); }
      if (kind === 'visit') s.system = sys2;
      if (kind === 'read') { s.system = sys2; s.reads = k === SECTION_COUNT - 1 ? values.slice(0, LIMITS.uses).map((v) => v.id) : mine.slice(0, 5); }
      if (kind === 'check') s.check = { value: amount, above: 1 };
      steps.push(s);
    }
    sections.push(...steps);
  }
  // A step whose text is as long as a step's text may be.
  sections[1].text = words(sections[1].text, LIMITS.text);
  return {
    schema: 'powerloader-procedure/1', id: NEAR_LIMITS, name: words('Housing register annual review, every part of the household’s record across all the systems the team uses', LIMITS.name),
    version: '2026-12-12', summary: 'A demo procedure near every limit Power Loader has for a procedure, to see how it copes with size.',
    tags: ['scale', 'demo'], intro: words('This review goes through every part of a household’s record once a year.', LIMITS.intro - 10), systems, values, steps: sections,
  };
}
const pad2 = (i) => String(i).padStart(2, '0');
const pad3 = (i) => String(i).padStart(3, '0');
export const procedureText = (doc) => `${JSON.stringify(doc, null, 2)}\n`;
const bytes = (s) => Buffer.byteLength(s, 'utf8');

/** The near-limits procedure's text, its step text as long as fits under max bytes. */
export function fitted(max = LIMITS.bytes - 500, change = (d) => d) {
  let lo = 20;
  let hi = 2000;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (bytes(procedureText(change(nearLimits(mid)))) <= max) lo = mid; else hi = mid - 1;
  }
  return change(nearLimits(lo));
}

/** The copies just over each limit: { [limit]: document }, each over that limit only. */
export function overLimits() {
  const room = LIMITS.bytes - 3000; // room for what each change adds
  const lastRead = (d) => d.steps.findLast((s) => s.kind === 'read');
  const out = {
    // Plain steps after the last until there is one more than a procedure may have.
    steps: fitted(room - 60_000, (d) => {
      const count = (list) => list.reduce((n, st) => n + 1 + (st.answers || []).reduce((m, a) => m + count(a.steps || []), 0), 0);
      for (let n = count(d.steps) + 1; n <= LIMITS.steps + 1; n++) d.steps.push({ id: `x${n}`, kind: 'other', text: 'More.' });
      return d;
    }),
    name: fitted(room, (d) => { d.name = `${d.name}!`; return d; }),
    systems: fitted(room, (d) => { d.systems.push({ id: 'sys51', name: 'One system more than a procedure may have' }); return d; }),
    values: fitted(room, (d) => { d.values.push({ id: 'item501', name: 'One value more than a procedure may have' }); lastRead(d).reads[0] = 'item501'; return d; }),
    answers: fitted(room, (d) => { d.steps.findLast((s) => s.kind === 'decide').answers.push({ answer: 'One answer more than a decision may have' }); return d; }),
    text: fitted(room, (d) => { d.steps[1].text = words(d.steps[1].text, LIMITS.text + 1); return d; }),
    uses: fitted(room, (d) => { lastRead(d).reads.push('item101'); return d; }),
    intro: fitted(room, (d) => { d.intro = words(d.intro, LIMITS.intro + 1); return d; }),
  };
  for (const d of Object.values(out)) d.id = `${NEAR_LIMITS}-over`;
  // Over the size only: the near-limits procedure as long as fits, then spaces before its last line break until it
  // is a byte over (JSON allows them).
  const big = procedureText(fitted(LIMITS.bytes));
  out.bytes = { text: `${big.slice(0, -1)}${' '.repeat(LIMITS.bytes + 1 - bytes(big))}\n` };
  return out;
}

// ------------------------------------------------------------------ the files

function indexPage(ledgers, households) {
  const body = `<h1>Scale tests</h1>
<p>Very long pages and procedures, to see how Power Loader copes with size. Every person and record here is made up.</p>
<h2>Rent ledgers</h2>
<ul>
${ledgers.map((c) => `<li><a href="ledger-${esc(c.tenancy.ref)}.html">Rent ledger ${esc(c.tenancy.ref)}</a> (case ${c.no})</li>`).join('\n')}
</ul>
<h2>Household assessments</h2>
<ul>
${households.map((c) => `<li><a href="household-${esc(c.clientId)}.html">Household assessment ${esc(c.clientId)}</a> (case ${c.no})</li>`).join('\n')}
</ul>
<h2>Procedures</h2>
<p>To import from a file: <a href="procedures/${NEAR_LIMITS}.json">near every limit</a>, and one just over each limit: ${OVER.map((k) => `<a href="procedures/${NEAR_LIMITS}-over-${k}.json">${k}</a>`).join(', ')}.</p>`;
  return page({ file: 'scale/index.html', system: 'scale', title: 'Scale tests', body });
}

/** What each case's scale pages show, for tests: { [case no]: { ledger: {…}, household: {…} } }. */
export function scaleValues(cases = buildData()) {
  const rng = makeRng(SEED + 7);
  const out = {};
  for (const c of scaleCases(cases)) out[c.no] = { ledger: ledgerPage(c, rng).values, household: householdPage(c, rng).values };
  return out;
}

/** Every file under demo/scale/: { 'scale/index.html': text, … }. */
export function scaleFiles(cases = buildData()) {
  const rng = makeRng(SEED + 7);
  const files = {};
  const chosen = scaleCases(cases);
  for (const c of chosen) {
    files[`scale/ledger-${c.tenancy.ref}.html`] = ledgerPage(c, rng).html;
    files[`scale/household-${c.clientId}.html`] = householdPage(c, rng).html;
  }
  files['scale/index.html'] = indexPage(chosen, chosen);
  files[`scale/procedures/${NEAR_LIMITS}.json`] = procedureText(fitted());
  for (const [k, d] of Object.entries(overLimits())) files[`scale/procedures/${NEAR_LIMITS}-over-${k}.json`] = d.text ?? procedureText(d);
  return files;
}
