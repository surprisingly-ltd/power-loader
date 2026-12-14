// The Tenancy Records viewer's behaviour (tools/build-demo-records.mjs): tabs, Show more, and the parts drawn late.
// Nothing here changes a record.
(function () {
  'use strict';
  const data = (no) => fetch(`data/${no}.json`).then((r) => r.json());

  // Tabs: a panel shows when its tab is clicked. The Contact panel is empty until then: it is fetched.
  const tabs = Array.from(document.querySelectorAll('[role=tab]'));
  for (const tab of tabs) {
    tab.addEventListener('click', () => {
      for (const t of tabs) {
        const on = t === tab;
        t.setAttribute('aria-selected', String(on));
        t.tabIndex = on ? 0 : -1;
        document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
      }
      const panel = document.getElementById(tab.getAttribute('aria-controls'));
      if (panel.id === 'panel-contact' && !panel.dataset.loaded) {
        panel.dataset.loaded = 'yes';
        data(panel.dataset.record).then((d) => {
          const dl = document.createElement('dl');
          const dt = document.createElement('dt');
          dt.textContent = 'Email';
          const dd = document.createElement('dd');
          dd.textContent = d.email;
          dl.append(dt, dd);
          panel.append(dl);
        });
      }
    });
  }

  // Show more: the closed part is in the page, hidden by a class.
  for (const b of document.querySelectorAll('[data-more]')) {
    b.addEventListener('click', () => {
      const part = document.getElementById(b.getAttribute('aria-controls'));
      const open = part.classList.toggle('is-collapsed') === false;
      b.setAttribute('aria-expanded', String(open));
      b.textContent = open ? 'Show less' : 'Show more';
    });
  }

  // Income: the employer after 2 seconds (nothing says it is coming), the weekly income after 6 (marked busy).
  const income = document.getElementById('income');
  if (income) {
    const got = data(income.dataset.record);
    setTimeout(() => got.then((d) => { document.getElementById('employer').textContent = d.employer; }), 2000);
    setTimeout(() => got.then((d) => {
      const w = document.getElementById('weekly');
      w.innerHTML = '';
      const dl = document.createElement('dl');
      const dt = document.createElement('dt');
      dt.textContent = 'Weekly income';
      const dd = document.createElement('dd');
      dd.textContent = d.weekly;
      dl.append(dt, dd);
      w.append(dl);
      w.setAttribute('aria-busy', 'false');
    }), 6000);
  }
})();
