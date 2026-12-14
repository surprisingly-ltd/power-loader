// The demo's awkward-address systems' only script (tools/build-demo-addresses.mjs): it draws a record from the
// system's data/ folder, as a real one page app or search would from its server. It never changes a record and
// sends nothing anywhere.
//   claims/app.html#/claims/NC-1234    a hash route: redrawn when the hash changes, without a page load
//   credits/record.html?id=…&tab=…     the query string says whose record and which tab
//   ctax/search.html?nino=…            a search's results: any spacing or case in the NI number
//   verify/index.html                  a POST-style search: answered in place, the address unchanged
(function () {
  'use strict';
  const app = document.body.dataset.app;
  const view = document.getElementById('view');
  const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const dl = (pairs) => `<dl>${pairs.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
  const nino = (s) => String(s || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  // Only this app's own data/ folder: an id is letters, digits and dashes, encoded into one path part.
  const record = (id) => `data/${encodeURIComponent(String(id).replace(/[^A-Za-z0-9-]/g, ''))}.json`;
  const load = (path) => fetch(path).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const show = (html) => { view.hidden = false; view.innerHTML = html; };
  const none = (what) => show(`<h1>Not found</h1><p>No ${esc(what)} matches.</p>`);

  async function claims() {
    const route = location.hash.replace(/^#/, '') || '/';
    const m = /^\/claims\/([A-Za-z0-9-]+)$/.exec(route);
    if (!m) {
      const all = await load('data/index.json');
      show(`<h1>Clients</h1><table><thead><tr><th scope="col">Name</th><th scope="col">Client</th></tr></thead><tbody>${(all || []).map((c) => `<tr><td>${esc(c.name)}</td><td><a href="#/claims/${esc(c.clientId)}">${esc(c.clientId)}</a></td></tr>`).join('')}</tbody></table>`);
      document.title = 'Clients – Claims Hub';
      return;
    }
    show('<p>Loading…</p>');
    const c = await load(record(m[1]));
    if (!c) return none('client');
    document.title = 'Claim details – Claims Hub';
    show(`<h1>Claim details</h1>${dl([['Client ID', c.clientId], ['Name', c.name], ['Claim number', c.claim.number], ['Claim status', c.claim.status], ['Claim start', c.claim.start]])}`);
  }

  async function credits() {
    const q = new URLSearchParams(location.search);
    const r = await load(record(nino(q.get('id'))));
    if (!r) return none('record');
    const tab = q.get('tab') || 'summary';
    const tabs = ['summary', 'income'].map((t) => (t === tab ? `<b>${t === 'summary' ? 'Summary' : 'Income'}</b>` : `<a href="?id=${encodeURIComponent(r.nino)}&tab=${t}">${t === 'summary' ? 'Summary' : 'Income'}</a>`)).join(' · ');
    show(`<h1>Credits record</h1><p>${tabs}</p>${tab === 'income' ? dl([['NI number', r.nino], ['Weekly credit', r.weeklyCredit]]) : dl([['NI number', r.nino], ['Name', r.name]])}`);
  }

  async function ctax() {
    const asked = new URLSearchParams(location.search).get('nino') || '';
    const r = asked ? await load(record(nino(asked))) : null;
    if (!r) return none('account');
    show(`<h1>Council tax account</h1>${dl([['Account holder', r.name], ['Council tax band', r.band], ['Council tax support (weekly)', r.support]])}`);
  }

  function verify() {
    document.getElementById('check-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const r = await load(record(nino(document.getElementById('nino').value)));
      if (!r) return none('person');
      show(`<h2>Result</h2>${dl([['Name', r.name], ['Identity check', r.result], ['Checked on', r.checkedOn]])}`);
    });
  }

  if (app === 'claims') { claims(); window.addEventListener('hashchange', claims); }
  if (app === 'credits') credits();
  if (app === 'ctax') ctax();
  if (app === 'verify') verify();
}());
