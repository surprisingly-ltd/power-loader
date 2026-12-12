// The demo's Council Tax Support application (demo/cts/): Northshire Council's online form, on its own fictional
// system, for a caseworker applying on a client's behalf. Made from the same fictional world as the other systems
// (tools/build-demo-systems.mjs), and drawn by its own script, assets/cts.js.
//
// It is there to work Power Loader's fill the way real target forms do, not to look like any one of them. Every box
// is one a plain "set the value" fill gets wrong:
//   - the date of birth is three boxes, Day, Month and Year (fieldset "Date of birth")
//   - the tenancy start is a text box that takes DD/MM/YYYY only
//   - First name and Last name, where a landlord's record has the tenant's whole name
//   - Monthly rent and Weekly take-home pay take whole pounds only: a £ sign or pence is an error
//   - the NI number is a controlled box, as React makes one: a value put there without the browser's own value
//     setter and an input event is put back as it was
//   - the landlord is a combobox: typing only offers suggestions, and one must be chosen from the list
//   - radios (the client's work) and checkboxes (benefits, a declaration)
//   - two pages: Continue checks page 1 and only then draws page 2; the boxes of page 2 aren't in the page before
//   - the employer and pay boxes appear only once a work answer that has them is chosen, a moment later
//   - a file upload (proof of income), which is the person's to do
//   - Send application checks everything and opens a confirmation screen with the application's reference
//
// The pages are shells with the form's first page in them; assets/cts.js does the rest. Nothing here is real.
import { esc } from './build-demo-systems.mjs';

export const CTS_NAME = 'Northshire Council · Council Tax Support';
/** The landlords the combobox offers. Two start "Harbour", so typing a prefix is never enough. */
export const LANDLORDS = ['Harbour Homes Ltd', 'Harbour Housing Trust', 'Northshire Council', 'Northshire Homes Partnership', 'Northtown Lettings', 'Private landlord', 'Other housing association'];
/** The work answers, in the words the income system (BIV) uses for a person's employment status. */
export const WORK = [['ft', 'Employed (full-time)'], ['pt', 'Employed (part-time)'], ['zh', 'Employed (zero-hours)'], ['self', 'Self-employed'], ['none', 'Not working']];
export const BENEFITS = [['uc', 'Universal Credit'], ['pc', 'Pension Credit'], ['jsa', 'Jobseeker’s Allowance'], ['none', 'None of these']];
/** The confirmation's reference: CTS- and six digits. */
export const CTS_REF = 'CTS-\\d{6}';

function shell({ title, body }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} – ${esc(CTS_NAME)}</title>
<link rel="stylesheet" href="../assets/systems.css">
</head>
<body class="sys-cts">
<a class="skip-link" href="#main-content">Skip to main content</a>
<header class="topbar"><a class="system" href="index.html">${esc(CTS_NAME)} <small>(fictional)</small></a>
<nav aria-label="Council Tax Support"><a href="index.html">Apply</a></nav>
<span class="user">Applying on behalf of a client · <b>A. Worker (Housing Support Team)</b></span></header>
<span id="main-content"></span>
<main>
${body}
</main>
<footer class="foot">A fictional council’s online form for the Power Loader demo. Every person and record here is made up.</footer>
<script src="../assets/cts.js"></script>
</body>
</html>
`;
}

const hint = (id, text) => `<p class="hint" id="${id}">${text}</p>`;
const error = (id) => `<p class="error" id="${id}-error" hidden></p>`;
const money = (id, label, hintText) => `<div class="question" id="${id}-q">
    <label for="${id}">${label}</label>
    ${hint(`${id}-hint`, hintText)}
    ${error(id)}
    <div class="prefixed"><span class="prefix" aria-hidden="true">£</span><input id="${id}" name="${id}" inputmode="numeric" pattern="[0-9]*" spellcheck="false" aria-describedby="${id}-hint ${id}-error" class="width-10"></div>
  </div>`;

function startPage() {
  return shell({
    title: 'Apply for Council Tax Support',
    body: `<section class="panel">
  <h1>Apply for Council Tax Support</h1>
  <p>Council Tax Support lowers the council tax of people on a low income. Apply on your client’s behalf with their consent.</p>
  <p>You need their date of birth, National Insurance number, tenancy details and income. It takes about 10 minutes.</p>
  <p><a class="button" href="apply.html">Start now</a></p>
</section>`,
  });
}

function applyPage() {
  return shell({
    title: 'Council Tax Support application',
    body: `<form id="cts" class="panel" novalidate autocomplete="off">
  <p class="step-of" id="step-of">Page 1 of 2</p>
  <div class="error-summary" id="error-summary" role="alert" tabindex="-1" hidden><h2>There is a problem</h2><ul></ul></div>
  <section id="page-1" data-page="1">
  <h1>About your client</h1>
  <div class="question">
    <label for="first-name">First name</label>
    ${error('first-name')}
    <input id="first-name" name="first-name" autocomplete="given-name" spellcheck="false">
  </div>
  <div class="question">
    <label for="last-name">Last name</label>
    ${error('last-name')}
    <input id="last-name" name="last-name" autocomplete="family-name" spellcheck="false">
  </div>
  <fieldset class="question" role="group" aria-describedby="dob-hint">
    <legend>Date of birth</legend>
    ${hint('dob-hint', 'For example, 27 3 1987')}
    ${error('dob')}
    <div class="date-input">
      <div><label for="dob-day">Day</label><input id="dob-day" name="dob-day" inputmode="numeric" pattern="[0-9]*" maxlength="2" class="width-2"></div>
      <div><label for="dob-month">Month</label><input id="dob-month" name="dob-month" inputmode="numeric" pattern="[0-9]*" maxlength="2" class="width-2"></div>
      <div><label for="dob-year">Year</label><input id="dob-year" name="dob-year" inputmode="numeric" pattern="[0-9]*" maxlength="4" class="width-4"></div>
    </div>
  </fieldset>
  <div class="question">
    <label for="nino">National Insurance number</label>
    ${hint('nino-hint', 'It’s on their National Insurance card, payslip or P60. For example, ‘QQ 12 34 56 C’.')}
    ${error('nino')}
    <input id="nino" name="nino" spellcheck="false" aria-describedby="nino-hint" data-controlled class="width-10">
  </div>
  <div class="question combo">
    <label for="landlord" id="landlord-label">Landlord</label>
    ${hint('landlord-hint', 'Start typing, then choose their landlord from the list.')}
    ${error('landlord')}
    <input id="landlord" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="landlord-options" aria-describedby="landlord-hint" autocomplete="off">
    <input type="hidden" name="landlord-id" id="landlord-id">
    <ul id="landlord-options" role="listbox" aria-labelledby="landlord-label" hidden></ul>
  </div>
  <div class="question">
    <label for="tenancy-start">When did their tenancy start?</label>
    ${hint('tenancy-start-hint', 'Use the format DD/MM/YYYY, for example 27/03/2019.')}
    ${error('tenancy-start')}
    <input id="tenancy-start" name="tenancy-start" pattern="[0-9]{2}/[0-9]{2}/[0-9]{4}" maxlength="10" aria-describedby="tenancy-start-hint" class="width-10">
  </div>
  ${money('rent', 'Monthly rent', 'In whole pounds, rounded to the nearest pound. For example, 650.')}
  <p><button type="button" id="next">Continue</button></p>
  </section>
</form>
<template id="page-2">
  <section id="page-2-body" data-page="2">
  <h1>Your client’s money</h1>
  <fieldset class="question" id="work-q">
    <legend>Which best describes their work?</legend>
    ${error('work')}
${WORK.map(([v, l]) => `    <div class="choice"><input type="radio" id="work-${v}" name="work" value="${v}"><label for="work-${v}">${esc(l)}</label></div>`).join('\n')}
  </fieldset>
  <div id="work-details"></div>
  <fieldset class="question">
    <legend>Which benefits do they get?</legend>
    ${hint('benefits-hint', 'Select all that apply.')}
${BENEFITS.map(([v, l]) => `    <div class="choice"><input type="checkbox" id="benefit-${v}" name="benefits" value="${v}"><label for="benefit-${v}">${esc(l)}</label></div>`).join('\n')}
  </fieldset>
  <div class="question">
    <label for="proof">Proof of income (optional)</label>
    ${hint('proof-hint', 'A payslip or a Universal Credit statement, as a PDF or a photo.')}
    <input type="file" id="proof" name="proof" accept=".pdf,image/*" aria-describedby="proof-hint">
  </div>
  <fieldset class="question">
    <legend>Declaration</legend>
    ${error('declare')}
    <div class="choice"><input type="checkbox" id="declare" name="declare" value="yes"><label for="declare">My client has told me this information is correct, and agrees to my sending it</label></div>
  </fieldset>
  <p><button type="button" id="back" class="secondary">Back</button> <button type="submit" id="send">Send application</button></p>
  </section>
</template>
<template id="work-boxes">
  <div class="question">
    <label for="employer">Employer or business name</label>
    ${error('employer')}
    <input id="employer" name="employer">
  </div>
  ${money('weekly-pay', 'Weekly take-home pay', 'In whole pounds, rounded to the nearest pound. For example, 240.')}
</template>`,
  });
}

function submittedPage() {
  return shell({
    title: 'Application sent',
    body: `<section class="panel" id="confirmation">
  <h1>Application sent</h1>
  <p id="ref-line">Your reference is <strong id="ref">…</strong>. Keep it for your records.</p>
  <h2>What you sent</h2>
  <dl id="sent"></dl>
  <p><a href="apply.html">Start another application</a></p>
</section>`,
  });
}

/** Every file of the Council Tax Support system, paths relative to demo/. */
export function ctsFiles() {
  return { 'cts/index.html': startPage(), 'cts/apply.html': applyPage(), 'cts/submitted.html': submittedPage() };
}
