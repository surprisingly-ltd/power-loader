// The demo's fictional web email client (demo/mail/): the Housing Support Team's shared mailbox. A one page app
// with the habits of a real one, so Power Loader can be worked against them (tools/build-demo-mail.mjs says which
// and why). Its data are the generated files in mail/data/; nothing leaves the browser: what is sent and read is
// kept in this browser's localStorage. Every person and message is made up.
(function () {
  'use strict';

  const at = location.pathname.search(/\/mail(\/|$)/);
  const BASE = `${location.pathname.slice(0, at)}/mail/`;
  const DATA = `${BASE}data/`;
  const RELEASE = localStorage.getItem('demo-mail-release') === '2' ? '2' : '1';
  const DELAY = { list: 350, message: 450 };

  // ------------------------------------------------------------------ generated names
  // Class names are hashed with the release, as a build tool would; ids are counters, as a component library's.
  // A new release changes them all, and adds wrappers, so only roles, names and the page's words stay the same.
  function hash(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    return h >>> 0;
  }
  const ALNUM = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const classes = new Map();
  const taken = new Set();
  function cls(name) {
    if (!classes.has(name)) {
      let out;
      for (let salt = 0; !out || taken.has(out); salt++) {
        let h = hash(`${name}|${RELEASE}|${salt}`);
        if (h % 3 === 0) out = `css-${100 + (h % 900)}`;
        else {
          out = ALNUM[h % 52];
          for (let i = 0; i < 5; i++) { h = Math.floor(h / 52) || hash(out); out += ALNUM[h % 62]; }
        }
      }
      taken.add(out);
      classes.set(name, out);
    }
    return classes.get(name);
  }
  let idCount = RELEASE === '2' ? 37 : 0;
  const newId = () => `id__${idCount++}`;
  const wrap = (html) => (RELEASE === '2' ? `<div class="${cls('wrap')}">${html}</div>` : html);

  const STYLE = `
    body { margin: 0; font: 14px/1.4 system-ui, sans-serif; color: #242424; background: #f5f5f5; }
    .${cls('app')} { display: grid; grid-template-rows: 48px 1fr 28px; height: 100vh; }
    .${cls('top')} { display: flex; align-items: center; gap: 16px; padding: 0 16px; background: #1b4f72; color: #fff; }
    .${cls('brand')} { font-weight: 600; white-space: nowrap; }
    .${cls('search')} { flex: 1; max-width: 480px; }
    .${cls('search')} input { width: 100%; box-sizing: border-box; padding: 6px 10px; border: 0; border-radius: 4px; }
    .${cls('main')} { display: grid; grid-template-columns: 180px 360px 1fr; min-height: 0; }
    .${cls('folders')} { padding: 12px 0; background: #fafafa; border-right: 1px solid #ddd; }
    .${cls('folder')} { padding: 6px 16px; cursor: pointer; }
    .${cls('folder')}[aria-selected="true"] { background: #dbe8f3; font-weight: 600; }
    .${cls('newmail')} { margin: 0 12px 12px; padding: 6px 12px; background: #1b4f72; color: #fff; border: 0; border-radius: 4px; cursor: pointer; }
    .${cls('listpane')} { display: flex; flex-direction: column; min-height: 0; border-right: 1px solid #ddd; background: #fff; }
    .${cls('listhead')} { padding: 10px 14px; font-size: 16px; font-weight: 600; border-bottom: 1px solid #eee; }
    .${cls('scroller')} { flex: 1; overflow-y: auto; position: relative; }
    .${cls('row')} { position: absolute; left: 0; right: 0; height: 64px; box-sizing: border-box; padding: 6px 14px; border-bottom: 1px solid #f0f0f0; cursor: pointer; overflow: hidden; }
    .${cls('row')}[aria-selected="true"] { background: #dbe8f3; }
    .${cls('unread')} .${cls('from')}, .${cls('unread')} .${cls('subject')} { font-weight: 600; }
    .${cls('line')} { display: flex; gap: 8px; white-space: nowrap; }
    .${cls('from')} { flex: 1; overflow: hidden; text-overflow: ellipsis; }
    .${cls('time')} { color: #666; font-size: 12px; }
    .${cls('preview')} { color: #666; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .${cls('reading')} { overflow-y: auto; padding: 16px 24px; background: #fff; }
    .${cls('subjecthead')} { font-size: 20px; font-weight: 600; margin-bottom: 12px; }
    .${cls('meta')} { color: #555; margin-bottom: 4px; }
    .${cls('atts')} { display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0; padding: 0; }
    .${cls('att')} { border: 1px solid #ccc; border-radius: 4px; background: #fafafa; padding: 6px 10px; cursor: pointer; }
    .${cls('body')} { margin-top: 16px; border-top: 1px solid #eee; padding-top: 12px; }
    .${cls('trim')} { border: 1px solid #ccc; background: #f3f3f3; border-radius: 3px; padding: 0 8px; cursor: pointer; }
    .${cls('shimmer')} { height: 14px; margin: 10px 0; background: linear-gradient(90deg, #eee, #f8f8f8, #eee); border-radius: 3px; }
    .${cls('empty')} { color: #666; padding: 40px; text-align: center; }
    .${cls('tools')} { display: flex; gap: 8px; margin-top: 16px; }
    .${cls('tools')} button, .${cls('send')} { padding: 5px 12px; border: 1px solid #bbb; background: #fff; border-radius: 4px; cursor: pointer; }
    .${cls('tools')} .${cls('send')} { background: #1b4f72; color: #fff; border-color: #1b4f72; }
    .${cls('overlay')} { position: fixed; inset: 0; background: rgba(0,0,0,.4); display: flex; align-items: center; justify-content: center; }
    .${cls('dialog')} { background: #fff; width: min(640px, 90vw); max-height: 80vh; overflow: auto; border-radius: 6px; padding: 16px 24px; }
    .${cls('dialoghead')} { display: flex; justify-content: space-between; align-items: center; font-weight: 600; }
    .${cls('compose')} { padding: 16px 24px; background: #fff; overflow-y: auto; grid-column: 2 / 4; }
    .${cls('well')} { display: flex; align-items: center; gap: 6px; border-bottom: 1px solid #ddd; padding: 6px 0; flex-wrap: wrap; }
    .${cls('welllabel')} { width: 40px; color: #555; }
    .${cls('edit')} { flex: 1; min-width: 160px; outline: none; padding: 2px; }
    .${cls('chip')} { background: #e1ecf6; border-radius: 12px; padding: 1px 4px 1px 10px; }
    .${cls('chip')} button { border: 0; background: none; cursor: pointer; }
    .${cls('subjectbox')} { width: 100%; border: 0; border-bottom: 1px solid #ddd; padding: 8px 0; font: inherit; outline: none; }
    .${cls('bodybox')} { min-height: 220px; padding: 10px 0; outline: none; }
    .${cls('foot')} { display: flex; gap: 12px; align-items: center; padding: 0 16px; font-size: 12px; color: #555; background: #eee; }
    .${cls('foot')} button { font: inherit; border: 0; background: none; color: #1b4f72; text-decoration: underline; cursor: pointer; }
    .${cls('toast')} { position: fixed; bottom: 40px; left: 50%; transform: translateX(-50%); background: #242424; color: #fff; padding: 8px 16px; border-radius: 4px; }
  `;

  // ------------------------------------------------------------------ helpers

  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const store = {
    get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
    set: (k, v) => localStorage.setItem(k, JSON.stringify(v)),
  };
  const isRead = (m) => m.read || store.get('demo-mail-read', []).includes(m.id);
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const ukDate = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
  const weekday = (iso) => DAYS[new Date(`${iso.slice(0, 10)}T00:00:00Z`).getUTCDay()];
  const shortTime = (iso) => (iso.slice(0, 10) === state.today ? iso.slice(11, 16) : `${weekday(iso)} ${iso.slice(8, 10)}/${iso.slice(5, 7)}`);
  const longTime = (iso) => `${weekday(iso)} ${ukDate(iso)} ${iso.slice(11, 16)}`;
  const who = (p) => `${esc(p.name)} &lt;${esc(p.address)}&gt;`;

  const state = { list: null, today: '', mailbox: null, selected: null, scrollTop: 0, rows: [] };
  let root;

  function route() {
    const rest = location.pathname.slice(BASE.length).replace(/\/+$/, '');
    const q = new URLSearchParams(location.search);
    if (rest === '' ) return { name: 'inbox', redirect: true };
    if (rest === 'inbox') return { name: 'inbox' };
    const m = /^inbox\/id\/([A-Za-z0-9_-]+)$/.exec(rest);
    if (m) return { name: 'inbox', id: m[1] };
    if (rest === 'search') return { name: 'search', q: q.get('q') || '' };
    if (rest === 'sentitems') return { name: 'sent' };
    if (rest === 'compose' || rest === 'deeplink/compose') return { name: 'compose', to: q.get('to') || '', cc: q.get('cc') || '', subject: q.get('subject') || '', body: q.get('body') || '' };
    return { name: 'inbox' };
  }
  function go(path, { replace = false } = {}) {
    history[replace ? 'replaceState' : 'pushState'](null, '', BASE + path);
    render();
  }
  window.addEventListener('popstate', () => render());

  async function loadList() {
    if (state.list) return state.list;
    await sleep(DELAY.list);
    const r = await fetch(`${DATA}inbox.json`);
    const data = await r.json();
    Object.assign(state, { list: data.messages, today: data.today, mailbox: data.mailbox });
    return state.list;
  }

  // ------------------------------------------------------------------ the frame

  function frame() {
    if (root.querySelector(`.${cls('app')}`)) return;
    const searchId = newId();
    root.innerHTML = `<div class="${cls('app')}">
  <div class="${cls('top')}" role="banner"><span class="${cls('brand')}">Northshire Council · Mail <small>(fictional)</small></span>
    <div class="${cls('search')}" role="search"><label for="${searchId}" hidden>Search</label><input id="${searchId}" type="search" aria-label="Search" placeholder="Search"></div>
    <span>Housing Support Team</span></div>
  <div class="${cls('main')}" id="MainModule"></div>
  <div class="${cls('foot')}" role="contentinfo"><span>A fictional web email client for the Power Loader demo. Every person and message here is made up.</span>
    <span>Release ${RELEASE}</span><button type="button">${RELEASE === '2' ? 'Go back to release 1' : 'Simulate an update'}</button></div>
</div>`;
    const input = root.querySelector('input[type=search]');
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && input.value.trim()) go(`search?q=${encodeURIComponent(input.value.trim())}`);
    });
    root.querySelector(`.${cls('foot')} button`).addEventListener('click', () => {
      localStorage.setItem('demo-mail-release', RELEASE === '2' ? '1' : '2');
      location.reload();
    });
  }

  function folders(active) {
    const box = state.list || [];
    const unread = box.filter((m) => !isRead(m)).length;
    const item = (name, label, path) => `<div class="${cls('folder')}" role="treeitem" tabindex="0" aria-selected="${active === name}" data-go="${path}">${label}</div>`;
    return `<div class="${cls('folders')}"><button type="button" class="${cls('newmail')}" data-go="compose">New mail</button>
<div role="tree" aria-label="Folders">${item('inbox', `Inbox${unread ? ` <span aria-label="${unread} unread">${unread}</span>` : ''}`, 'inbox')}${item('sent', 'Sent items', 'sentitems')}</div></div>`;
  }

  // ------------------------------------------------------------------ the message list, virtualised

  const ROW = 64;
  function listPane(title, rows) {
    state.rows = rows;
    return `<div class="${cls('listpane')}"><div class="${cls('listhead')}" role="heading" aria-level="2">${title}</div>
<div class="${cls('scroller')}" role="listbox" aria-label="Message list" tabindex="0"><div class="${cls('spacer')}" style="height:${rows.length * ROW}px"></div></div></div>`;
  }
  function drawRows() {
    const scroller = root.querySelector('[role=listbox]');
    if (!scroller) return;
    const rows = state.rows;
    const first = Math.max(0, Math.floor(scroller.scrollTop / ROW) - 4);
    const last = Math.min(rows.length, Math.ceil((scroller.scrollTop + scroller.clientHeight) / ROW) + 4);
    const spacer = scroller.firstElementChild;
    for (const el of [...scroller.querySelectorAll('[role=option]')]) el.remove();
    const html = [];
    for (let i = first; i < last; i++) {
      const m = rows[i];
      const read = isRead(m);
      html.push(`<div class="${cls('row')}${read ? '' : ` ${cls('unread')}`}" role="option" tabindex="-1" style="top:${i * ROW}px" aria-selected="${m.id === state.selected}" aria-setsize="${rows.length}" aria-posinset="${i + 1}" data-convid="${m.id}" id="${newId()}">${wrap(`
<div class="${cls('line')}"><span class="${cls('from')}" title="${esc(m.from.address)}">${esc(m.from.name)}</span>${m.attachments ? `<span role="img" aria-label="Has attachments">📎</span>` : ''}<span class="${cls('time')}">${shortTime(m.received)}</span></div>
<div class="${cls('line')}"><span class="${cls('subject')}">${esc(m.subject)}</span></div>
<div class="${cls('preview')}">${esc(m.preview)}</div>`)}</div>`);
    }
    spacer.insertAdjacentHTML('afterend', html.join(''));
  }

  // ------------------------------------------------------------------ the reading pane

  const readingPane = (inner, busy = false) => `<div class="${cls('reading')}" role="main" id="ReadingPaneContainerId" aria-label="Reading pane"${busy ? ' aria-busy="true"' : ''}>${inner}</div>`;
  const loading = () => `<div role="progressbar" aria-label="Loading message">${[80, 60, 95, 70, 40].map((w) => `<div class="${cls('shimmer')}" style="width:${w}%"></div>`).join('')}</div>`;

  function messageView(m) {
    const subjectId = newId();
    const atts = m.attachments.length ? `<div class="${cls('atts')}" role="list" aria-label="Attachments">${m.attachments.map((a, i) => `<div role="listitem"><button type="button" class="${cls('att')}" data-att="${i}" title="${esc(a.name)}">${esc(a.name)} <span class="${cls('time')}">${esc(a.size)}</span></button></div>`).join('')}</div>` : '';
    const trimmed = m.history ? `<div><button type="button" class="${cls('trim')}" aria-label="Show trimmed content" title="Show trimmed content" aria-expanded="false">…</button><div class="${cls('history')}" hidden>${m.history}</div></div>` : '';
    return `<div class="${cls('msg')}" role="region" aria-labelledby="${subjectId}">${wrap(`
<div class="${cls('subjecthead')}" role="heading" aria-level="2" id="${subjectId}">${esc(m.subject)}</div>
<div class="${cls('meta')}"><span class="${cls('sender')}">${who(m.from)}</span></div>
<div class="${cls('meta')}">To: ${m.to.map((p) => esc(p.name)).join('; ')}${m.cc.length ? `<br>Cc: ${m.cc.map((p) => esc(p.name)).join('; ')}` : ''}</div>
<div class="${cls('meta')}">${longTime(m.received)}</div>`)}
${atts}
<div class="${cls('body')}" role="document" aria-label="Message body">${wrap(`<div class="${cls('rps')}">${m.html}</div>`)}${trimmed}</div>
<div class="${cls('tools')}"><button type="button" data-reply="1">Reply</button><button type="button" data-forward="1">Forward</button></div>
</div>`;
  }

  async function openMessage(id) {
    const pane = root.querySelector('#ReadingPaneContainerId');
    pane.setAttribute('aria-busy', 'true');
    pane.innerHTML = loading();
    await sleep(DELAY.message);
    const m = await (await fetch(`${DATA}m/${id}.json`)).json();
    if (state.selected !== id) return;
    pane.innerHTML = messageView(m);
    pane.removeAttribute('aria-busy');
    const read = store.get('demo-mail-read', []);
    if (!read.includes(id)) { read.push(id); store.set('demo-mail-read', read); }
    pane.querySelector('[data-reply]').addEventListener('click', () => go(`deeplink/compose?${new URLSearchParams({ to: m.from.address, subject: `RE: ${m.subject.replace(/^RE: /, '')}` })}`));
    pane.querySelector('[data-forward]').addEventListener('click', () => go(`deeplink/compose?${new URLSearchParams({ subject: `FW: ${m.subject}` })}`));
    const trim = pane.querySelector('[aria-label="Show trimmed content"]');
    trim?.addEventListener('click', () => {
      const open = trim.getAttribute('aria-expanded') === 'true';
      trim.setAttribute('aria-expanded', String(!open));
      trim.nextElementSibling.hidden = open;
    });
    for (const b of pane.querySelectorAll('[data-att]')) b.addEventListener('click', () => preview(m.attachments[Number(b.dataset.att)]));
  }

  function preview(a) {
    const titleId = newId();
    const o = document.createElement('div');
    o.className = cls('overlay');
    o.innerHTML = `<div class="${cls('dialog')}" role="dialog" aria-modal="true" aria-labelledby="${titleId}"><div class="${cls('dialoghead')}"><span id="${titleId}">${esc(a.name)}</span><button type="button" aria-label="Close">✕</button></div>
<div role="document" aria-label="Preview">${a.html}</div></div>`;
    const close = () => { o.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    o.querySelector('[aria-label=Close]').addEventListener('click', close);
    o.addEventListener('click', (e) => { if (e.target === o) close(); });
    document.addEventListener('keydown', onKey);
    document.body.append(o);
    o.querySelector('[aria-label=Close]').focus();
  }

  // ------------------------------------------------------------------ compose

  const EMAIL = /^[^\s@<>;,]+@[^\s@<>;,]+\.[^\s@<>;,]+$/;
  function well(label) {
    const id = newId();
    return `<div class="${cls('well')}" data-well="${label}"><span class="${cls('welllabel')}" id="${id}">${label}</span><span class="${cls('chips')}"></span><div class="${cls('edit')}" contenteditable="true" role="textbox" aria-labelledby="${id}" aria-label="${label}"></div></div>`;
  }
  function chipsOf(w) { return [...w.querySelectorAll('[data-address]')].map((c) => c.dataset.address); }
  function addChips(w, text) {
    const box = w.querySelector(`.${cls('chips')}`);
    for (const a of String(text).split(/[;,]/).map((s) => s.trim()).filter(Boolean)) {
      if (chipsOf(w).includes(a)) continue;
      const span = document.createElement('span');
      span.className = cls('chip');
      span.dataset.address = a;
      span.innerHTML = `${esc(a)}${EMAIL.test(a) ? '' : ' (not an address)'} <button type="button" aria-label="Remove ${esc(a)}">✕</button>`;
      span.querySelector('button').addEventListener('click', () => span.remove());
      box.append(span);
    }
  }
  function composeView(r) {
    const subjectId = newId();
    return `<div class="${cls('compose')}" role="main" aria-label="Compose">
<div class="${cls('tools')}" style="margin:0 0 12px"><button type="button" class="${cls('send')}" aria-label="Send">Send</button><button type="button" data-discard="1">Discard</button></div>
${well('To')}${well('Cc')}
<label for="${subjectId}" hidden>Subject</label><input id="${subjectId}" class="${cls('subjectbox')}" aria-label="Add a subject" placeholder="Add a subject" value="${esc(r.subject)}">
<div class="${cls('bodybox')}" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Message body">${esc(r.body).replace(/\n/g, '<br>')}</div>
</div>`;
  }
  function wireCompose(r) {
    for (const w of root.querySelectorAll('[data-well]')) {
      const edit = w.querySelector('[contenteditable]');
      const resolve = () => { const t = edit.textContent.trim(); if (t) { addChips(w, t); edit.textContent = ''; } };
      edit.addEventListener('blur', resolve);
      edit.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ';') { e.preventDefault(); resolve(); } });
      const start = w.dataset.well === 'To' ? r.to : r.cc;
      if (start) addChips(w, start);
    }
    root.querySelector('[data-discard]').addEventListener('click', () => go('inbox'));
    root.querySelector('[aria-label=Send]').addEventListener('click', () => {
      for (const w of root.querySelectorAll('[data-well]')) { const e = w.querySelector('[contenteditable]'); if (e.textContent.trim()) { addChips(w, e.textContent.trim()); e.textContent = ''; } }
      const [to, cc] = [...root.querySelectorAll('[data-well]')].map(chipsOf);
      if (!to.length || ![...to, ...cc].every((a) => EMAIL.test(a))) { toast('Add at least one recipient, and check each address.'); return; }
      const sent = store.get('demo-mail-sent', []);
      sent.unshift({ to, cc, subject: root.querySelector('[aria-label="Add a subject"]').value, html: root.querySelector('[aria-label="Message body"]').innerHTML, sent: new Date().toISOString().slice(0, 16) });
      store.set('demo-mail-sent', sent);
      toast('Sent');
      go('sentitems');
    });
  }
  function toast(text) {
    const t = document.createElement('div');
    t.className = cls('toast');
    t.setAttribute('role', 'status');
    t.textContent = text;
    document.body.append(t);
    setTimeout(() => t.remove(), 2500);
  }

  // ------------------------------------------------------------------ views

  async function render() {
    const r = route();
    if (r.redirect) { history.replaceState(null, '', `${BASE}inbox`); return render(); }
    frame();
    const main = root.querySelector('#MainModule');
    root.setAttribute('aria-busy', 'true');
    if (!state.list) main.innerHTML = `${folders(r.name)}<div class="${cls('listpane')}"><div role="progressbar" aria-label="Loading messages">${loading()}</div></div>${readingPane('')}`;
    const list = await loadList();
    root.querySelector('input[type=search]').value = r.name === 'search' ? r.q : '';
    document.title = `${r.name === 'compose' ? 'New message' : r.name === 'sent' ? 'Sent items' : r.name === 'search' ? 'Search' : 'Inbox'} – Northshire Council · Mail`;
    if (r.name === 'compose') {
      main.innerHTML = `${folders('')}${composeView(r)}`;
      wireCompose(r);
    } else if (r.name === 'sent') {
      const sent = store.get('demo-mail-sent', []);
      main.innerHTML = `${folders('sent')}<div class="${cls('listpane')}"><div class="${cls('listhead')}" role="heading" aria-level="2">Sent items</div>
<div role="list" aria-label="Sent items">${sent.map((s, i) => `<div role="listitem" class="${cls('row')}" style="position:static" data-sent="${i}"><div class="${cls('from')}">${esc(s.to.join('; '))}</div><div class="${cls('subject')}">${esc(s.subject)}</div></div>`).join('') || `<p class="${cls('empty')}">Nothing sent from this browser yet.</p>`}</div></div>${readingPane(`<p class="${cls('empty')}">Select an item to read</p>`)}`;
      for (const el of main.querySelectorAll('[data-sent]')) {
        el.addEventListener('click', () => {
          const s = sent[Number(el.dataset.sent)];
          main.querySelector('#ReadingPaneContainerId').innerHTML = `<div role="heading" aria-level="2" class="${cls('subjecthead')}">${esc(s.subject)}</div><div class="${cls('meta')}">To: ${esc(s.to.join('; '))}${s.cc.length ? `<br>Cc: ${esc(s.cc.join('; '))}` : ''}</div><div class="${cls('body')}" role="document" aria-label="Message body">${s.html}</div>`;
        });
      }
    } else {
      const q = r.name === 'search' ? r.q.toLowerCase() : '';
      const rows = q ? list.filter((m) => m.search.includes(q)) : list;
      const title = q ? `Results for “${esc(r.q)}” (${rows.length})` : 'Inbox';
      state.selected = r.id || null;
      main.innerHTML = `${folders(q ? '' : 'inbox')}${listPane(title, rows)}${readingPane(r.id ? '' : `<p class="${cls('empty')}">${rows.length ? 'Select an item to read' : 'We didn’t find anything. Check the spelling, or try other words.'}</p>`)}`;
      const scroller = main.querySelector('[role=listbox]');
      scroller.addEventListener('scroll', drawRows);
      scroller.addEventListener('click', (e) => {
        const row = e.target.closest('[role=option]');
        if (row) open(row.dataset.convid);
      });
      scroller.addEventListener('keydown', (e) => {
        const i = rows.findIndex((m) => m.id === state.selected);
        if (e.key === 'ArrowDown' && i < rows.length - 1) { e.preventDefault(); open(rows[i + 1].id); }
        if (e.key === 'ArrowUp' && i > 0) { e.preventDefault(); open(rows[i - 1].id); }
      });
      // A message opened by its address is scrolled into view, as the app would.
      const at = r.id ? rows.findIndex((m) => m.id === r.id) : -1;
      if (at > 4) scroller.scrollTop = (at - 2) * ROW;
      drawRows();
      if (r.id) await openMessage(r.id);
    }
    for (const el of main.querySelectorAll('[data-go]')) el.addEventListener('click', () => go(el.dataset.go));
    root.removeAttribute('aria-busy');
    return undefined;
  }

  // Opening a message from the list: the address changes (pushState), the list stays, the reading pane loads.
  function open(id) {
    state.selected = id;
    history.pushState(null, '', `${BASE}inbox/id/${id}`);
    for (const el of root.querySelectorAll('[role=option]')) el.setAttribute('aria-selected', String(el.dataset.convid === id));
    const row = root.querySelector(`[role=option][data-convid="${id}"]`);
    row?.classList.remove(cls('unread'));
    row?.focus();
    void openMessage(id);
  }

  document.head.insertAdjacentHTML('beforeend', `<style>${STYLE}</style>`);
  root = document.getElementById('root');
  root.removeAttribute('aria-busy');
  render();
}());
