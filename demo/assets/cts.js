// The Council Tax Support application's script (demo/cts/, tools/build-demo-cts.mjs says what each box copies).
// It checks the form as a real one would, draws its second page and the boxes that depend on an answer, and keeps
// the application in this tab's sessionStorage for the confirmation screen. Nothing is sent anywhere.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const KEY = 'demo-cts-application';
  const LANDLORDS = ['Harbour Homes Ltd', 'Harbour Housing Trust', 'Northshire Council', 'Northshire Homes Partnership', 'Northtown Lettings', 'Private landlord', 'Other housing association'];
  const WORKING = new Set(['ft', 'pt', 'zh', 'self']);

  // ---------------------------------------------------------------- the confirmation screen
  if ($('confirmation')) {
    const ref = new URLSearchParams(location.search).get('ref');
    let sent = null;
    try { sent = JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch { sent = null; }
    if (ref && /^CTS-\d{6}$/.test(ref)) $('ref').textContent = ref;
    else $('ref-line').textContent = 'No application has been sent from this tab yet.';
    const dl = $('sent');
    for (const [k, v] of Object.entries(sent && sent.ref === ref ? sent.values : {})) {
      const dt = document.createElement('dt'); dt.textContent = k;
      const dd = document.createElement('dd'); dd.textContent = v;
      dl.append(dt, dd);
    }
    return;
  }
  const form = $('cts');
  if (!form) return;

  // ---------------------------------------------------------------- a controlled box, as React makes one
  // React keeps the box's value in its own state and tracks the last value it set. On an input event it compares
  // the box's value with the one it tracked: a value typed (or set through the browser's own setter) differs, so
  // its state takes it; a value set with `box.value = …` from a script was tracked as it was set, so nothing
  // changed as far as React knows, and the box is put back to its state.
  const nativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  const state = new WeakMap();
  function controlled(el) {
    let tracked = nativeValue.get.call(el);
    state.set(el, tracked);
    Object.defineProperty(el, 'value', {
      configurable: true,
      get() { return nativeValue.get.call(this); },
      set(v) { tracked = String(v); nativeValue.set.call(this, v); },
    });
    const render = () => { if (nativeValue.get.call(el) !== state.get(el)) nativeValue.set.call(el, state.get(el)); tracked = state.get(el); };
    el.addEventListener('input', () => {
      const now = nativeValue.get.call(el);
      if (now !== tracked) { tracked = now; state.set(el, now); }
      // React renders after every input event: a change it didn't see is undone.
      render();
    });
    el.addEventListener('change', render);
  }

  // ---------------------------------------------------------------- the landlord combobox
  // Typing filters the suggestions; a landlord counts only once one is chosen from the list (a click, or the arrow
  // keys and Enter). Typing on after choosing clears the choice.
  function combobox() {
    const box = $('landlord');
    const list = $('landlord-options');
    const id = $('landlord-id');
    let active = -1;
    const options = () => Array.from(list.querySelectorAll('[role=option]'));
    const close = () => { list.hidden = true; box.setAttribute('aria-expanded', 'false'); box.removeAttribute('aria-activedescendant'); active = -1; };
    const choose = (li) => { box.value = li.textContent; id.value = li.dataset.value; close(); clearError('landlord'); };
    const show = () => {
      const q = box.value.trim().toLowerCase();
      list.textContent = '';
      // A real lookup answers a moment after the typing stops.
      clearTimeout(show.t);
      show.t = setTimeout(() => {
        if (!q) { close(); return; }
        LANDLORDS.filter((l) => l.toLowerCase().includes(q)).forEach((l, i) => {
          const li = document.createElement('li');
          li.id = `landlord-option-${i}`; li.setAttribute('role', 'option'); li.dataset.value = l.toLowerCase().replace(/\W+/g, '-'); li.textContent = l;
          li.addEventListener('mousedown', (e) => e.preventDefault());
          li.addEventListener('click', () => choose(li));
          list.append(li);
        });
        list.hidden = !options().length;
        box.setAttribute('aria-expanded', String(!list.hidden));
      }, 150);
    };
    box.addEventListener('input', () => { id.value = ''; show(); });
    box.addEventListener('keydown', (e) => {
      const opts = options();
      if (e.key === 'ArrowDown' && opts.length) { active = Math.min(active + 1, opts.length - 1); e.preventDefault(); }
      else if (e.key === 'ArrowUp' && opts.length) { active = Math.max(active - 1, 0); e.preventDefault(); }
      else if (e.key === 'Enter' && active >= 0 && opts[active]) { e.preventDefault(); choose(opts[active]); return; }
      else if (e.key === 'Escape') { close(); return; }
      else return;
      opts.forEach((o, i) => o.setAttribute('aria-selected', String(i === active)));
      if (opts[active]) box.setAttribute('aria-activedescendant', opts[active].id);
    });
    box.addEventListener('blur', () => setTimeout(close, 200));
  }

  // ---------------------------------------------------------------- errors
  function setError(id, text) {
    const p = $(`${id}-error`);
    if (p) { p.textContent = text; p.hidden = false; }
    const box = $(id) || $(`${id}-day`);
    if (box) box.setAttribute('aria-invalid', 'true');
    return [id, text];
  }
  function clearError(id) {
    const p = $(`${id}-error`);
    if (p) { p.textContent = ''; p.hidden = true; }
    const box = $(id) || $(`${id}-day`);
    if (box) box.removeAttribute('aria-invalid');
  }
  function summary(errors) {
    const s = $('error-summary');
    const ul = s.querySelector('ul');
    ul.textContent = '';
    for (const [id, text] of errors) { const li = document.createElement('li'); const a = document.createElement('a'); a.href = `#${$(id) ? id : `${id}-day`}`; a.textContent = text; li.append(a); ul.append(li); }
    s.hidden = !errors.length;
    if (errors.length) s.focus();
  }
  // Whole pounds: digits only, as the box says. A £ sign or pence is refused as the person types, as some forms do.
  function wholePounds(id) {
    const box = $(id);
    if (!box) return;
    box.addEventListener('input', () => {
      if (/[^0-9]/.test(box.value)) setError(id, 'Enter whole pounds only, like 650, without a £ sign or pence');
      else clearError(id);
    });
  }

  // ---------------------------------------------------------------- the pages
  const values = {};
  const page1 = $('page-1');
  const val = (id) => ($(id) ? $(id).value.trim() : '');

  function checkPage1() {
    const e = [];
    clearErrors(['first-name', 'last-name', 'dob', 'nino', 'landlord', 'tenancy-start', 'rent']);
    if (!val('first-name')) e.push(setError('first-name', 'Enter their first name'));
    else if (/\s/.test(val('first-name'))) e.push(setError('first-name', 'Enter only their first name'));
    if (!val('last-name')) e.push(setError('last-name', 'Enter their last name'));
    const [d, m, y] = ['dob-day', 'dob-month', 'dob-year'].map(val);
    const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
    if (!/^\d{1,2}$/.test(d) || !/^\d{1,2}$/.test(m) || !/^\d{4}$/.test(y) || date.getUTCDate() !== Number(d) || date.getUTCMonth() !== Number(m) - 1) e.push(setError('dob', 'Enter their date of birth as a day, month and year, like 27 3 1987'));
    if (!/^[A-Z]{2}\d{6}[A-D]$/.test(val('nino').replace(/\s+/g, '').toUpperCase())) e.push(setError('nino', 'Enter a National Insurance number in the right format'));
    if (!$('landlord-id').value) e.push(setError('landlord', 'Choose their landlord from the list'));
    if (!/^\d{2}\/\d{2}\/\d{4}$/.test(val('tenancy-start'))) e.push(setError('tenancy-start', 'Enter the tenancy start date as DD/MM/YYYY'));
    if (!/^\d+$/.test(val('rent'))) e.push(setError('rent', 'Enter the monthly rent in whole pounds, like 650'));
    return e;
  }
  function clearErrors(ids) { ids.forEach(clearError); }

  function checkPage2() {
    const e = [];
    clearErrors(['work', 'employer', 'weekly-pay', 'declare']);
    const work = form.querySelector('input[name=work]:checked');
    if (!work) e.push(setError('work', 'Choose what best describes their work'));
    if (work && WORKING.has(work.value)) {
      if (!val('employer')) e.push(setError('employer', 'Enter their employer or business name'));
      if (!/^\d+$/.test(val('weekly-pay'))) e.push(setError('weekly-pay', 'Enter their weekly take-home pay in whole pounds, like 240'));
    }
    if (!$('declare').checked) e.push(setError('declare', 'Confirm the declaration'));
    return e;
  }

  // The work answer decides whether the employer and pay boxes are asked: drawn a moment after it changes, as a
  // framework re-renders, and removed again for Not working.
  function workChanged() {
    const work = form.querySelector('input[name=work]:checked');
    setTimeout(() => {
      const holder = $('work-details');
      if (!holder) return;
      if (work && WORKING.has(work.value)) {
        if (!$('employer')) { holder.append($('work-boxes').content.cloneNode(true)); wholePounds('weekly-pay'); }
      } else holder.textContent = '';
    }, 300);
  }

  // Continue: page 1 is checked, kept, and taken out of the page; page 2 is drawn in its place, and the address
  // says so (apply.html?page=2), as a one page app's does. That address opens page 2 directly, with page 1 to do.
  function toPage2(e0, direct = false) {
    if (!direct) {
      const e = checkPage1();
      summary(e);
      if (e.length) return;
      for (const id of ['first-name', 'last-name', 'dob-day', 'dob-month', 'dob-year', 'nino', 'landlord', 'tenancy-start', 'rent']) values[id] = val(id);
      history.pushState(null, '', '?page=2');
    }
    page1.remove();
    form.append($('page-2').content.cloneNode(true));
    $('step-of').textContent = 'Page 2 of 2';
    form.querySelectorAll('input[name=work]').forEach((r) => r.addEventListener('change', workChanged));
    $('back').addEventListener('click', toPage1);
    document.title = document.title.replace(/^[^–]*/, 'Your client’s money ');
    try { window.scrollTo(0, 0); } catch { /* a page with no window to scroll */ }
  }
  function toPage1() {
    if (/[?&]page=2\b/.test(location.search)) history.pushState(null, '', location.pathname);
    $('page-2-body').remove();
    form.append(page1);
    $('step-of').textContent = 'Page 1 of 2';
  }

  function send(e) {
    e.preventDefault();
    if (!$('page-2-body')) return;
    const errors = values['first-name'] ? checkPage2() : [setError('declare', 'Page 1 isn’t filled in yet: go back to it')];
    summary(errors);
    if (errors.length) return;
    const work = form.querySelector('input[name=work]:checked');
    const benefits = Array.from(form.querySelectorAll('input[name=benefits]:checked')).map((b) => b.nextElementSibling.textContent);
    // What the confirmation screen lists (kept in this tab's sessionStorage): never the date of birth or NI number.
    const sent = {
      'First name': values['first-name'], 'Last name': values['last-name'],
            Landlord: values.landlord, 'Tenancy start': values['tenancy-start'], 'Monthly rent': `£${values.rent}`,
      Work: work.nextElementSibling.textContent,
      ...(WORKING.has(work.value) ? { Employer: $('employer').value.trim(), 'Weekly take-home pay': `£${$('weekly-pay').value.trim()}` } : {}),
      Benefits: benefits.join(', ') || 'None', 'Proof of income': $('proof').files && $('proof').files.length ? $('proof').files[0].name : 'None',
    };
    // The reference is made from what was sent, so the same application gets the same one.
    let h = 7;
    for (const ch of JSON.stringify(sent)) h = (h * 31 + ch.charCodeAt(0)) % 1000000;
    const ref = `CTS-${String(h).padStart(6, '0')}`;
    try { sessionStorage.setItem(KEY, JSON.stringify({ ref, values: sent })); } catch { /* private browsing: the screen shows the reference only */ }
    location.href = `submitted.html?ref=${ref}`;
  }

  controlled($('nino'));
  combobox();
  wholePounds('rent');
  $('next').addEventListener('click', toPage2);
  if (/[?&]page=2\b/.test(location.search)) toPage2(null, true);
  form.addEventListener('submit', send);
}());
