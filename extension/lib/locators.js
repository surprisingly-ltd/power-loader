/*
 * Power Loader locators: the language of powerloader-profile/2 (browser + Node).
 *
 * A field is a strict subset of Playwright's locator API plus two Power Loader extensions, parsed by the
 * grammar below into an AST and interpreted here. Nothing is ever evaluated as code: no eval, no Function.
 * Where Playwright defines behaviour (text matching, strictness, filter, or/and, nth, getByRole names) it is
 * copied, so that the same locator exported as a Playwright script (toPlaywright()) finds the same elements;
 * tests/tools/locators-playwright.mjs proves it in Firefox. The reference is extension/prompts/locators.md.
 *
 * Grammar (whitespace allowed between tokens):
 *
 *   expression := chain [ '|' filter ( '|' filter )* ]        filters as in the old DSL (lib/extract.js)
 *   chain      := root ( '.' call )*                            the last call may be a terminal
 *   root       := 'page' | 'row' | 'item'                       item is another name for row
 *   call       := name '(' [ arg ( ',' arg )* [ ',' ] ] ')'
 *   arg        := string | number | 'true' | 'false' | regex | object | chain | variable
 *   object     := '{' [ key ':' arg ( ',' key ':' arg )* [ ',' ] ] '}'     key: a name or a string
 *   variable   := ( 'case' | 'url' ) '.' name
 *   string     := '…' | "…"  (escapes \\ \' \" \n \t \uXXXX)
 *   regex      := '/' … '/' [ 'i' ]  (no lookbehind, no named groups)
 *
 *   check      := 'expect' '(' chain ')' [ '.not' ] '.' matcher '(' [ arg ( ',' arg )* ] ')'
 *
 * Each call's arguments are checked against SIGNATURES. Errors are positioned and never thrown out of the
 * engine: parse() returns { error: { message, pos } }, evaluation returns diagnostics.
 *
 * Loaded as a classic script (content-script injection, sidebar, background) or imported for side effects in
 * Node tests; either way it sets globalThis.PowerLoaderLocators. It reads values with lib/extract.js's rules
 * (PowerLoaderExtract._internal), looked up when called, so the two scripts load in either order.
 */
(function (root) {
  'use strict';

  const X = () => root.PowerLoaderExtract;
  const I = () => root.PowerLoaderExtract._internal;

  // ---------------------------------------------------------------- errors

  /** A locator that can't be read: message and the 0-based character it was found at. */
  class LocatorSyntax extends Error {
    constructor(message, pos) {
      super(message);
      this.pos = pos;
    }
  }

  /** A locator that read but can't be evaluated here (a missing variable, too many matches…). */
  class LocatorError extends Error {}

  // ---------------------------------------------------------------- parser

  const ROOTS = { page: 'page', row: 'row', item: 'row' };
  const VAR_SCOPES = new Set(['case', 'url']);
  const NAME = /[A-Za-z_$][A-Za-z0-9_$]*/y;
  const KEY = /[A-Za-z_][A-Za-z0-9_]*/y;

  class Parser {
    constructor(src) {
      this.src = String(src);
      this.i = 0;
    }

    fail(msg, at = this.i) {
      throw new LocatorSyntax(`${msg} at character ${at + 1}`, at);
    }

    ws() {
      while (this.i < this.src.length && /\s/.test(this.src[this.i])) this.i++;
    }

    peek() {
      this.ws();
      return this.src[this.i];
    }

    eat(ch) {
      if (this.peek() !== ch) this.fail(this.i >= this.src.length ? `Expected "${ch}" but the locator ended` : `Expected "${ch}" but found "${this.src[this.i]}"`);
      this.i++;
    }

    name(re = NAME) {
      this.ws();
      re.lastIndex = this.i;
      const m = re.exec(this.src);
      if (!m) this.fail(this.i >= this.src.length ? 'Expected a name but the locator ended' : `Expected a name but found "${this.src[this.i]}"`);
      this.i += m[0].length;
      return m[0];
    }

    // root ( '.' call )*; stops before anything else (a '|', ')' or ',')
    chain(rootName, at) {
      if (!(rootName in ROOTS)) this.fail(`A locator starts with page or row, not "${rootName}"`, at);
      const chain = { type: 'chain', root: ROOTS[rootName], steps: [], pos: at };
      while (this.peek() === '.') {
        this.i++;
        const pos = (this.ws(), this.i);
        const name = this.name();
        if (this.peek() !== '(') this.fail(`Expected "(" after ${name}`);
        this.i++;
        const args = this.args(')');
        chain.steps.push({ name, args, pos });
      }
      return chain;
    }

    args(close) {
      const out = [];
      if (this.peek() === close) {
        this.i++;
        return out;
      }
      for (;;) {
        out.push(this.arg());
        const ch = this.peek();
        if (ch === ',') {
          this.i++;
          if (this.peek() === close) {
            this.i++;
            return out;
          }
          continue;
        }
        if (ch === close) {
          this.i++;
          return out;
        }
        this.fail(ch == null ? `Expected "${close}" but the locator ended` : `Expected "," or "${close}" but found "${ch}"`);
      }
    }

    arg() {
      const ch = this.peek();
      const pos = this.i;
      if (ch == null) this.fail('Expected a value but the locator ended');
      if (ch === "'" || ch === '"') return { type: 'str', value: this.string(), pos };
      if (ch === '/') return this.regex();
      if (ch === '{') return this.object();
      if (/[-0-9]/.test(ch)) {
        const m = /-?[0-9]+(\.[0-9]+)?/y;
        m.lastIndex = this.i;
        const r = m.exec(this.src);
        if (!r) this.fail('Expected a number');
        this.i += r[0].length;
        return { type: 'num', value: Number(r[0]), pos };
      }
      if (/[A-Za-z_$]/.test(ch)) {
        const name = this.name();
        if (name === 'true' || name === 'false') return { type: 'bool', value: name === 'true', pos };
        if (VAR_SCOPES.has(name)) {
          if (this.peek() !== '.') this.fail(`Expected "." and a name after ${name}`);
          this.i++;
          const key = this.name(KEY);
          if (this.peek() === '.' || this.peek() === '(') this.fail(`A variable is ${name}.name, nothing after it`);
          return { type: 'var', scope: name, name: key, pos };
        }
        if (name in ROOTS) return this.chain(name, pos);
        this.fail(`Unknown name "${name}": values are strings, numbers, true/false, /regex/, {options}, a locator or case.x/url.x`, pos);
      }
      return this.fail(`Unexpected "${ch}"`);
    }

    string() {
      const q = this.src[this.i];
      const start = this.i;
      this.i++;
      let out = '';
      while (this.i < this.src.length) {
        const ch = this.src[this.i];
        if (ch === q) {
          this.i++;
          return out;
        }
        if (ch === '\\') {
          const n = this.src[this.i + 1];
          if (n === undefined) break;
          if (n === 'n') out += '\n';
          else if (n === 't') out += '\t';
          else if (n === 'u' && /^[0-9a-fA-F]{4}$/.test(this.src.slice(this.i + 2, this.i + 6))) {
            out += String.fromCharCode(parseInt(this.src.slice(this.i + 2, this.i + 6), 16));
            this.i += 4;
          } else out += n;
          this.i += 2;
          continue;
        }
        out += ch;
        this.i++;
      }
      return this.fail('A string isn’t closed', start);
    }

    regex() {
      const start = this.i;
      this.i++;
      let src = '';
      let cls = false;
      while (this.i < this.src.length) {
        const ch = this.src[this.i];
        if (ch === '\\') {
          src += ch + (this.src[this.i + 1] || '');
          this.i += 2;
          continue;
        }
        if (ch === '[') cls = true;
        else if (ch === ']') cls = false;
        else if (ch === '/' && !cls) break;
        else if (ch === '\n') break;
        src += ch;
        this.i++;
      }
      if (this.src[this.i] !== '/') this.fail('A /regex/ isn’t closed', start);
      this.i++;
      const fm = /[a-z]*/y;
      fm.lastIndex = this.i;
      const flags = fm.exec(this.src)[0];
      this.i += flags.length;
      if (!/^i?$/.test(flags)) this.fail(`A /regex/ can only have the i flag, not "${flags}"`, start);
      if (!src) this.fail('A /regex/ is empty', start);
      if (/\(\?<[=!]|\(\?<[A-Za-z]/.test(src)) this.fail('A /regex/ can’t use lookbehind or named groups', start);
      try {
        new RegExp(src, flags);
      } catch (e) {
        this.fail(`A /regex/ isn’t valid: ${e.message}`, start);
      }
      return { type: 're', source: src, flags, pos: start };
    }

    object() {
      const pos = this.i;
      this.i++;
      const props = {};
      if (this.peek() === '}') {
        this.i++;
        return { type: 'obj', props, pos };
      }
      for (;;) {
        const ch = this.peek();
        const kpos = this.i;
        const key = ch === "'" || ch === '"' ? this.string() : this.name(KEY);
        if (Object.prototype.hasOwnProperty.call(props, key)) this.fail(`"${key}" is given twice`, kpos);
        this.eat(':');
        props[key] = this.arg();
        props[key].keyPos = kpos;
        const n = this.peek();
        if (n === ',') {
          this.i++;
          if (this.peek() === '}') {
            this.i++;
            break;
          }
          continue;
        }
        if (n === '}') {
          this.i++;
          break;
        }
        this.fail(n == null ? 'Expected "}" but the locator ended' : `Expected "," or "}" but found "${n}"`);
      }
      return { type: 'obj', props, pos };
    }
  }

  // ---------------------------------------------------------------- signatures

  const TEXT = ['str', 're', 'var'];
  const TERMINALS = {
    textContent: { args: [] },
    innerText: { args: [] },
    inputValue: { args: [] },
    getAttribute: { args: [['str']] },
    isChecked: { args: [] },
  };
  const FILTER_OPTS = { hasText: TEXT, hasNotText: TEXT, has: ['chain'], hasNot: ['chain'] };
  const EXACT = { exact: ['bool'] };
  const SIGNATURES = {
    locator: { args: [['str']], opts: FILTER_OPTS },
    getByText: { args: [TEXT], opts: EXACT },
    getByLabel: { args: [TEXT], opts: EXACT },
    getByPlaceholder: { args: [TEXT], opts: EXACT },
    getByAltText: { args: [TEXT], opts: EXACT },
    getByTitle: { args: [TEXT], opts: EXACT },
    getByTestId: { args: [['str', 're']] },
    getByRole: {
      args: [['str']],
      opts: { name: TEXT, exact: ['bool'], checked: ['bool'], selected: ['bool'], expanded: ['bool'], pressed: ['bool'], disabled: ['bool'], level: ['num'], includeHidden: ['bool'] },
    },
    filter: { args: [], opts: FILTER_OPTS, needOpts: true },
    or: { args: [['chain']] },
    and: { args: [['chain']] },
    first: { args: [] },
    last: { args: [] },
    nth: { args: [['num']] },
    // Power Loader extensions (see locators.md)
    valueFor: { args: [['str', 'var']], opts: EXACT, ext: true },
    cell: { args: [], opts: { column: ['str', 'var'], exact: ['bool'] }, needOpts: true, need: ['column'], ext: true },
    ...TERMINALS,
  };

  const ROLES = new Set(('alert alertdialog application article banner blockquote button caption cell checkbox code columnheader combobox ' +
    'complementary contentinfo definition deletion dialog directory document emphasis feed figure form generic grid gridcell group ' +
    'heading img insertion link list listbox listitem log main mark marquee math meter menu menubar menuitem menuitemcheckbox ' +
    'menuitemradio navigation none note option paragraph presentation progressbar radio radiogroup region row rowgroup rowheader ' +
    'scrollbar search searchbox separator slider spinbutton status strong subscript superscript switch tab table tablist tabpanel ' +
    'term textbox time timer toolbar tooltip tree treegrid treeitem').split(' '));

  const TYPE_WORDS = { str: 'a string', re: 'a /regex/', var: 'case.x or url.x', num: 'a number', bool: 'true or false', chain: 'a locator', obj: '{options}' };
  const words = (types) => types.map((t) => TYPE_WORDS[t]).join(' or ');

  // CSS for locator(): plain CSS only. Playwright's own engines, XPath, ">>" chains and :has()/:text() are refused.
  function checkCss(css, pos) {
    const s = css.trim();
    if (s === '..') return;
    if (!s) throw new LocatorSyntax(`locator() needs a CSS selector at character ${pos + 1}`, pos);
    if (/^(\/\/|\(|\.\.\/)/.test(s) || /^[A-Za-z_-][\w-]*\s*=/.test(s) || s.includes('>>')) {
      throw new LocatorSyntax(`locator() takes plain CSS (or '..' for the parent), not "${s.slice(0, 30)}" at character ${pos + 1}`, pos);
    }
    if (/:(has|has-text|has-not|text|text-is|text-matches|visible|nth-match|contains|left-of|right-of|above|below|near)\s*\(?/i.test(s.replace(/"[^"]*"|'[^']*'/g, ''))) {
      throw new LocatorSyntax(`locator() can’t use :has(), :text() or other non-standard selectors: use filter() at character ${pos + 1}`, pos);
    }
  }

  function checkArg(arg, types, what) {
    if (!types.includes(arg.type)) throw new LocatorSyntax(`${what} must be ${words(types)} at character ${arg.pos + 1}`, arg.pos);
    if (arg.type === 'chain') checkChain(arg, { inner: true });
  }

  function checkStep(step, { last, inner }) {
    const sig = SIGNATURES[step.name];
    const at = ` at character ${step.pos + 1}`;
    if (!sig) throw new LocatorSyntax(`Unknown call ${step.name}()${at}`, step.pos);
    if (TERMINALS[step.name] && (!last || inner)) throw new LocatorSyntax(`${step.name}() reads a value: it can only come last${inner ? ', and not inside another locator' : ''}${at}`, step.pos);
    let args = step.args;
    let opts = null;
    if (args.length && args[args.length - 1].type === 'obj' && sig.opts) {
      opts = args[args.length - 1];
      args = args.slice(0, -1);
    }
    if (args.length !== sig.args.length) throw new LocatorSyntax(`${step.name}() takes ${sig.args.length ? sig.args.map(words).join(', ') : 'no arguments'}${sig.opts ? ' and {options}' : ''}${at}`, step.pos);
    args.forEach((a, i) => checkArg(a, sig.args[i], `${step.name}()’s argument`));
    if (sig.needOpts && !opts) throw new LocatorSyntax(`${step.name}() needs {options}${at}`, step.pos);
    if (opts) {
      for (const [k, v] of Object.entries(opts.props)) {
        if (!sig.opts[k]) throw new LocatorSyntax(`${step.name}() has no option "${k}"${' '}at character ${v.keyPos + 1}`, v.keyPos);
        checkArg(v, sig.opts[k], `${step.name}()’s ${k}`);
      }
      for (const k of sig.need || []) if (!opts.props[k]) throw new LocatorSyntax(`${step.name}() needs ${k}${at}`, step.pos);
    }
    if (step.name === 'locator') checkCss(args[0].value, args[0].pos);
    if (step.name === 'getByRole' && !ROLES.has(args[0].value)) throw new LocatorSyntax(`"${args[0].value}" isn’t an ARIA role at character ${args[0].pos + 1}`, args[0].pos);
    if (step.name === 'nth' && !Number.isInteger(args[0].value)) throw new LocatorSyntax(`nth() takes a whole number${at}`, step.pos);
    if (step.name === 'getByRole' && opts?.props.level && !(Number.isInteger(opts.props.level.value) && opts.props.level.value > 0)) throw new LocatorSyntax(`level must be a whole number from 1${at}`, step.pos);
    step.opts = opts ? opts.props : {};
    step.argv = args;
  }

  function checkChain(chain, { inner = false } = {}) {
    if (inner && chain.root !== 'page') throw new LocatorSyntax(`A locator inside another starts with page at character ${chain.pos + 1}`, chain.pos);
    if (inner && !chain.steps.length) throw new LocatorSyntax(`A locator inside another needs a call after page at character ${chain.pos + 1}`, chain.pos);
    chain.steps.forEach((s, i) => checkStep(s, { last: i === chain.steps.length - 1, inner }));
  }

  /** Parse a field expression: { ast } or { error: { message, pos } }. Never throws. */
  function parse(src) {
    const text = String(src == null ? '' : src);
    try {
      const p = new Parser(text);
      p.ws();
      const pos = p.i;
      if (p.i >= text.length) throw new LocatorSyntax('The locator is empty at character 1', 0);
      const chain = p.chain(p.name(), pos);
      let filters = [];
      p.ws();
      const chainEnd = p.i;
      if (p.i < text.length) {
        if (text[p.i] !== '|') p.fail(`Unexpected "${text[p.i]}": a locator is page.… or row.… followed by | filters`);
        filters = X().splitPipes(text.slice(p.i + 1));
        if (filters.some((f) => !f)) p.fail('A filter after | is empty');
      }
      checkChain(chain);
      const lastStep = chain.steps[chain.steps.length - 1];
      let terminal = null;
      if (lastStep && TERMINALS[lastStep.name]) terminal = chain.steps.pop();
      return { ast: { type: 'expr', chain, terminal, filters, src: text, locatorSrc: text.slice(0, chainEnd).trim() } };
    } catch (e) {
      if (e instanceof LocatorSyntax) return { error: { message: e.message, pos: e.pos } };
      return { error: { message: `The locator can’t be read: ${e.message}`, pos: 0 } };
    }
  }

  const MATCHERS = {
    toBeVisible: [],
    toBeChecked: [],
    toHaveCount: [['num']],
    toHaveText: [TEXT],
    toContainText: [TEXT],
    toHaveValue: [TEXT],
    toHaveAttribute: [['str'], TEXT],
  };

  /** Parse an expect() check: { ast: { chain, not, matcher, args } } or { error }. */
  function parseCheck(src) {
    const text = String(src == null ? '' : src);
    try {
      const p = new Parser(text);
      p.ws();
      const at = p.i;
      if (p.name() !== 'expect') p.fail('A check starts with expect(', at);
      p.eat('(');
      const cp = (p.ws(), p.i);
      const chain = p.chain(p.name(), cp);
      if (chain.root !== 'page') p.fail('A check’s locator starts with page', cp);
      checkChain(chain);
      if (chain.steps.length && TERMINALS[chain.steps[chain.steps.length - 1].name]) p.fail('A check’s locator can’t read a value: give the locator only', chain.steps[chain.steps.length - 1].pos);
      p.eat(')');
      p.eat('.');
      let mpos = (p.ws(), p.i);
      let matcher = p.name();
      let not = false;
      if (matcher === 'not') {
        not = true;
        p.eat('.');
        mpos = (p.ws(), p.i);
        matcher = p.name();
      }
      const sig = MATCHERS[matcher];
      if (!sig) p.fail(`Unknown check ${matcher}(): use ${Object.keys(MATCHERS).join(', ')}`, mpos);
      p.eat('(');
      const args = p.args(')');
      const min = matcher === 'toHaveAttribute' ? 1 : sig.length;
      if (args.length < min || args.length > sig.length) p.fail(`${matcher}() takes ${sig.length ? sig.map(words).join(', ') : 'no arguments'}`, mpos);
      args.forEach((a, i) => checkArg(a, sig[i], `${matcher}()’s argument`));
      p.ws();
      if (p.peek() === ';') p.i++;
      if (p.peek() != null) p.fail(`Unexpected "${p.peek()}" after the check`);
      return { ast: { type: 'check', chain, not, matcher, args, src: text } };
    } catch (e) {
      if (e instanceof LocatorSyntax) return { error: { message: e.message, pos: e.pos } };
      return { error: { message: `The check can’t be read: ${e.message}`, pos: 0 } };
    }
  }

  // ---------------------------------------------------------------- variables

  /** A variable's value from ctx.vars, or a LocatorError naming it (never its value). */
  function varValue(v, ctx) {
    const scope = ctx.vars && ctx.vars[v.scope];
    const raw = scope && Object.prototype.hasOwnProperty.call(scope, v.name) ? scope[v.name] : undefined;
    const label = `${v.scope}.${v.name}`;
    if (raw === undefined || raw === null) throw new LocatorError(`${label} has no value for this case`);
    if (typeof raw === 'object') throw new LocatorError(`${label} isn’t a single value`);
    const s = String(raw);
    if (!s.trim()) throw new LocatorError(`${label} is empty for this case`);
    return s;
  }

  // A text argument resolved: { str } or { re }
  function textArg(arg, ctx) {
    if (arg.type === 're') return { re: new RegExp(arg.source, arg.flags) };
    if (arg.type === 'var') return { str: varValue(arg, ctx) };
    return { str: arg.value };
  }

  // ---------------------------------------------------------------- what is in the page, across its parts
  //
  // A page is read first as it always was: the top document's own tree. Only when a locator finds nothing there is
  // it tried again into the page's web components (a shadow root: open, or closed where Firefox lets an extension
  // see it, openOrClosedShadowRoot), and then into the frames the in-page agent was told it may read (setFrames: a
  // frame of the same site, whose own address the site rules let be read). So a template that finds something in
  // the page's own tree finds exactly what it found before (Playwright reads into open shadow roots at once; a
  // frame only by frameLocator(), which a template doesn't have). Power Loader's own marks on the page (notes,
  // outlines, the filter's banner) are never part of it.
  let reach = 0; // 0: the top document's tree; 1: and its shadow roots; 2: and the frames allowed
  let frameRule = null; // (frame's document, frame element) => whether it may be read; null: no frame is

  /** Is el Power Loader's own, drawn on the page? */
  function ours(el) {
    return !!(el.hasAttribute && (el.hasAttribute('data-powerloader-ui') || el.hasAttribute('data-powerloader') || el.hasAttribute('data-powerloader-filter-ui')))
      || /^powerloader-/.test(el.localName || '');
  }

  /** The shadow root an element hosts that Power Loader may read, or null: never one of its own. */
  function shadowOf(el) {
    if (!el || el.nodeType !== 1 || ours(el)) return null;
    try {
      return el.openOrClosedShadowRoot || el.shadowRoot || null;
    } catch (e) {
      return null;
    }
  }

  const originOf = (u) => {
    try {
      const o = new URL(u).origin;
      return o && o !== 'null' ? o : null;
    } catch (e) {
      return null;
    }
  };

  /**
   * The document in a frame that may be read, or null: its address has the top page's origin (compared by address,
   * never by what document.domain lets a script reach), and the frame rule allows it. No rule: none is read.
   */
  function frameDoc(el) {
    if (!frameRule || !el || (el.localName !== 'iframe' && el.localName !== 'frame')) return null;
    try {
      const d = el.contentDocument;
      if (!d || !d.documentElement) return null;
      const top = el.ownerDocument;
      const at = originOf(d.URL);
      if (!at || at !== originOf(top && top.URL)) return null;
      return frameRule(d, el) ? d : null;
    } catch (e) {
      return null;
    }
  }

  /** Set which frames may be read (the agent sets it for each message; null: none). */
  function setFrames(rule) {
    frameRule = typeof rule === 'function' ? rule : null;
  }

  const shadowIn = (el) => (reach >= 1 ? shadowOf(el) : null);
  const frameIn = (el) => (reach >= 2 ? frameDoc(el) : null);

  /** What a node hangs from: its parent, a shadow root's host, a frame's document's frame. */
  function upOf(n) {
    if (n.nodeType === 11 && n.host) return n.host;
    if (n.nodeType === 9) {
      try {
        return (n.defaultView && n.defaultView.frameElement) || null;
      } catch (e) {
        return null;
      }
    }
    return n.parentNode;
  }

  /** An element's parent, or the host or frame it is in. */
  function parentOf(el) {
    if (el.parentElement) return el.parentElement;
    const up = el.parentNode && upOf(el.parentNode);
    return up && up.nodeType === 1 ? up : null;
  }
  // The parent as the locators read the page now: across a shadow root's or a frame's edge only when they reach in.
  const upHere = (el) => (reach ? parentOf(el) : el.parentElement);

  /**
   * The nodes a node shows, in order, as the locators read the page now: a host's shadow root (whose slots show
   * what is put in them, or their own content when nothing is), else its own children.
   */
  function shownKids(node) {
    if (reach >= 1 && node.nodeType === 1) {
      const sr = shadowOf(node);
      if (sr) return sr.childNodes;
      if (node.localName === 'slot' && typeof node.assignedNodes === 'function' && node.getRootNode && node.getRootNode().host) {
        const put = node.assignedNodes();
        if (put.length) return put;
      }
    }
    return node.childNodes;
  }

  /**
   * Run read with the page's own tree, and only when it finds nothing, again into shadow roots and then the frames
   * allowed: { out, from } with from 'shadow' or 'frame' when what is returned was found there. A deep hit counts
   * only when it is the one match in all of them (two components with the same label: nothing, never a guess).
   * count(out): how many it found. Within a read already reaching in, as it is.
   */
  function reaching(doc, read, count) {
    if (reach) return { out: read(), from: null };
    const light = read();
    if (count(light) || !doc) return { out: light, from: null };
    const deep = deepParts(doc);
    if (!deep.shadow && !deep.frame) return { out: light, from: null };
    try {
      let out = null;
      let from = null;
      if (deep.shadow) {
        reach = 1;
        const inShadow = read();
        const n = count(inShadow);
        if (n > 1) return { out: light, from: null };
        if (n === 1) { out = inShadow; from = 'shadow'; }
      }
      if (deep.frame) {
        reach = 2;
        const everywhere = read();
        if (count(everywhere) !== 1) return { out: light, from: null };
        if (!from) { out = everywhere; from = 'frame'; }
      }
      return from ? { out, from } : { out: light, from: null };
    } finally {
      reach = 0;
    }
  }

  // Whether a document has shadow roots or frames to read: looked for once per read of a message (reading()), or
  // once per locator outside one.
  let session = null; // document → { shadow, frame }, while a message is read
  function deepParts(doc) {
    const top = isDoc(doc) ? doc : doc.ownerDocument;
    if (session && session.has(top)) return session.get(top);
    const out = { shadow: false, frame: false };
    if (!top || typeof top.querySelectorAll !== 'function') return out;
    for (const el of top.querySelectorAll('*')) {
      if (!out.shadow && shadowOf(el)) out.shadow = true;
      if (!out.frame && frameRule && frameDoc(el)) out.frame = true;
      if (out.shadow && (out.frame || !frameRule)) break;
    }
    if (session) session.set(top, out);
    return out;
  }

  /** Run fn as one read of the page: with these frames allowed (a rule, or null), the page's parts looked for once. */
  function reading(rule, fn) {
    const was = [frameRule, session];
    frameRule = typeof rule === 'function' ? rule : null;
    session = new Map();
    try {
      return fn();
    } finally {
      [frameRule, session] = was;
    }
  }

  /**
   * The frame rule for the frames the sidebar said may be read (their addresses: lib/core.js readableFrames()). A
   * frame shows placeholders while the real-time privacy filter runs in it (lib/filter-page.js runs in every frame,
   * and its withOriginals() is that frame's own, out of reach here): it isn't read then.
   */
  const FILTER_STATE = 'data-powerloader-filter';
  const noHashUrl = (u) => String(u).split('#')[0];
  function frameFiltered(d) {
    const st = d.documentElement.getAttribute(FILTER_STATE);
    return st === 'on' || (!!(root.PowerLoaderFilter && root.PowerLoaderFilter.filtering) && st !== 'off');
  }
  function framesAllowed(urls) {
    const set = Array.isArray(urls) ? new Set(urls.map(noHashUrl)) : null;
    if (!set || !set.size) return null;
    return (d) => set.has(noHashUrl(d.URL)) && !frameFiltered(d);
  }

  // A chain that picks by place (first(), last(), nth()): what it picks would shift if more were found, so it is
  // never read past the page's own tree.
  function byPlace(ast) {
    try {
      return /"name":"(first|last|nth)"/.test(JSON.stringify(ast));
    } catch (e) {
      return true;
    }
  }

  const normWs = (s) => String(s).replace(/\u200b/g, '').trim().replace(/\s+/g, ' ');

  function skipForText(el) {
    const t = el.localName;
    if (t === 'script' || t === 'noscript' || t === 'style') return true;
    const head = el.ownerDocument && el.ownerDocument.head;
    return !!(head && head.contains(el));
  }

  // Playwright's elementText(): the text nodes, in order; <input type=submit|button> is its value.
  function elementText(cache, el) {
    let v = cache.get(el);
    if (v !== undefined) return v;
    v = { full: '', normalized: '' };
    if (!skipForText(el)) {
      if (el.localName === 'input' && /^(submit|button)$/i.test(el.getAttribute('type') || '')) {
        const val = el.value || '';
        v = { full: val, normalized: normWs(val) };
      } else {
        for (const c of shownKids(el)) {
          if (c.nodeType === 3) v.full += c.nodeValue || '';
          else if (c.nodeType === 1) v.full += elementText(cache, c).full;
        }
        if (v.full) v.normalized = normWs(v.full);
      }
    }
    cache.set(el, v);
    return v;
  }

  // { str } | { re } → matcher on an elementText value. Lax: case-insensitive substring; exact: equal.
  function textMatcher(t, exact) {
    if (t.re) return { kind: 'regex', fn: (et) => t.re.test(et.full) };
    const s = normWs(t.str);
    if (exact) return { kind: 'strict', fn: (et) => et.normalized === s };
    const low = s.toLowerCase();
    return { kind: 'lax', fn: (et) => et.normalized.toLowerCase().includes(low) };
  }

  function matchesText(cache, el, m) {
    if (skipForText(el)) return 'none';
    if (!m.fn(elementText(cache, el))) return 'none';
    for (const c of shownKids(el)) {
      if (c.nodeType === 1 && !skipForText(c) && m.fn(elementText(cache, c))) return 'selfAndChildren';
    }
    return 'self';
  }

  // String matching for attributes and accessible names: lax is a case-insensitive substring, exact equal.
  function stringMatcher(t, exact) {
    if (t.re) return (s) => t.re.test(s);
    const want = normWs(t.str);
    if (exact) return (s) => normWs(s) === want;
    const low = want.toLowerCase();
    return (s) => normWs(s).toLowerCase().includes(low);
  }

  // ---------------------------------------------------------------- visibility (no layout: DOM and CSS only)

  function styleOf(el, ctx) {
    let s = ctx.styles.get(el);
    if (s !== undefined) return s;
    s = null;
    const view = el.ownerDocument && el.ownerDocument.defaultView;
    if (view && typeof view.getComputedStyle === 'function') {
      try {
        const cs = view.getComputedStyle(el);
        s = { display: cs.display, visibility: cs.visibility };
      } catch (e) {
        s = null;
      }
    }
    if (!s) {
      // A document with no window (a fetched page, a JSON document): the style attribute only.
      const inline = el.getAttribute && el.getAttribute('style');
      const read = (prop) => {
        const m = inline && inline.match(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([a-z-]+)`, 'i'));
        return m ? m[1].toLowerCase() : null;
      };
      let visibility = read('visibility');
      if (!visibility) {
        const p = el.parentElement;
        visibility = p ? styleOf(p, ctx).visibility : 'visible';
      }
      s = { display: read('display') || '', visibility };
    }
    if (el.hasAttribute && el.hasAttribute('hidden') && !/display\s*:/i.test(el.getAttribute('style') || '')) s = { ...s, display: 'none' };
    ctx.styles.set(el, s);
    return s;
  }

  function inClosedDetails(el) {
    const d = el.closest && el.closest('details,summary');
    return !!(d && d !== el && d.localName === 'details' && !d.open);
  }

  function styleVisible(el, ctx) {
    if (inClosedDetails(el)) return false;
    const v = styleOf(el, ctx).visibility;
    return !v || v === 'visible';
  }

  function displayNoneOrAriaHidden(el, ctx) {
    let h = ctx.hidden.get(el);
    if (h !== undefined) return h;
    h = styleOf(el, ctx).display === 'none' || (el.getAttribute('aria-hidden') || '').toLowerCase() === 'true';
    const up = !h && upHere(el);
    if (up) h = displayNoneOrAriaHidden(up, ctx);
    ctx.hidden.set(el, h);
    return h;
  }

  const ARIA_IGNORED = new Set(['style', 'script', 'noscript', 'template']);

  // Playwright's isElementHiddenForAria(), without layout.
  function hiddenForAria(el, ctx) {
    if (ARIA_IGNORED.has(el.localName)) return true;
    const optionInSelect = el.localName === 'option' && !!el.closest('select');
    if (!optionInSelect && !styleVisible(el, ctx)) return true;
    return displayNoneOrAriaHidden(el, ctx);
  }

  function displayNone(el, ctx) {
    for (let e = el; e; e = upHere(e)) if (styleOf(e, ctx).display === 'none') return true;
    return false;
  }

  const REPLACED = new Set(['img', 'input', 'select', 'textarea', 'button', 'svg', 'video', 'canvas', 'iframe', 'object', 'embed', 'hr', 'meter', 'progress', 'audio']);

  // toBeVisible(): rendered (no display:none, visibility visible, not in a closed <details>) and not empty.
  // Playwright also needs a non-empty box, which needs layout: "not empty" stands in for it (locators.md).
  function visible(el, ctx) {
    if (el.nodeType !== 1 || ARIA_IGNORED.has(el.localName) || skipForText(el)) return false;
    if (displayNone(el, ctx) || !styleVisible(el, ctx)) return false;
    if (el.localName === 'input' && (el.getAttribute('type') || '').toLowerCase() === 'hidden') return false;
    const walk = (node) => {
      for (let c = node.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3 && /\S/.test(c.nodeValue)) return true;
        if (c.nodeType === 1 && !ARIA_IGNORED.has(c.localName) && !displayNone(c, ctx) && (REPLACED.has(c.localName) || walk(c))) return true;
      }
      return false;
    };
    return REPLACED.has(el.localName) || walk(el);
  }

  // ---------------------------------------------------------------- roles

  const LANDMARK_STOP = 'article:not([role]), aside:not([role]), main:not([role]), nav:not([role]), section:not([role]), [role=article], [role=complementary], [role=main], [role=navigation], [role=region]';
  const hasExplicitName = (e) => e.hasAttribute('aria-label') || e.hasAttribute('aria-labelledby');
  const GLOBAL_ARIA = ['aria-atomic', 'aria-busy', 'aria-controls', 'aria-current', 'aria-describedby', 'aria-details', 'aria-disabled', 'aria-dropeffect', 'aria-errormessage', 'aria-flowto', 'aria-grabbed', 'aria-haspopup', 'aria-hidden', 'aria-invalid', 'aria-keyshortcuts', 'aria-label', 'aria-labelledby', 'aria-live', 'aria-owns', 'aria-relevant', 'aria-roledescription'];
  const hasGlobalAria = (e) => GLOBAL_ARIA.some((a) => e.hasAttribute(a));
  const INPUT_ROLES = { button: 'button', checkbox: 'checkbox', image: 'button', number: 'spinbutton', radio: 'radio', range: 'slider', reset: 'button', submit: 'button' };

  function tableRole(e) {
    const t = e.closest('table');
    return t ? explicitRole(t) : null;
  }

  const IMPLICIT = {
    a: (e) => (e.hasAttribute('href') ? 'link' : null),
    area: (e) => (e.hasAttribute('href') ? 'link' : null),
    article: () => 'article',
    aside: () => 'complementary',
    blockquote: () => 'blockquote',
    button: () => 'button',
    caption: () => 'caption',
    code: () => 'code',
    datalist: () => 'listbox',
    dd: () => 'definition',
    del: () => 'deletion',
    details: () => 'group',
    dfn: () => 'term',
    dialog: () => 'dialog',
    dt: () => 'term',
    em: () => 'emphasis',
    fieldset: () => 'group',
    figure: () => 'figure',
    footer: (e) => (e.parentElement && e.parentElement.closest(LANDMARK_STOP) ? null : 'contentinfo'),
    form: (e) => (hasExplicitName(e) ? 'form' : null),
    h1: () => 'heading', h2: () => 'heading', h3: () => 'heading', h4: () => 'heading', h5: () => 'heading', h6: () => 'heading',
    header: (e) => (e.parentElement && e.parentElement.closest(LANDMARK_STOP) ? null : 'banner'),
    hr: () => 'separator',
    html: () => 'document',
    img: (e) => (e.getAttribute('alt') === '' && !e.getAttribute('title') && !hasGlobalAria(e) && !e.hasAttribute('tabindex') ? 'presentation' : 'img'),
    input: (e) => {
      const type = (e.getAttribute('type') || 'text').toLowerCase();
      if (type === 'search') return e.hasAttribute('list') ? 'combobox' : 'searchbox';
      if (['email', 'tel', 'text', 'url', ''].includes(type)) {
        const id = e.getAttribute('list');
        const list = id && e.ownerDocument.getElementById(id);
        return list && list.localName === 'datalist' ? 'combobox' : 'textbox';
      }
      if (type === 'hidden') return null;
      if (type === 'file') return 'button';
      return INPUT_ROLES[type] || 'textbox';
    },
    ins: () => 'insertion',
    li: () => 'listitem',
    main: () => 'main',
    mark: () => 'mark',
    math: () => 'math',
    menu: () => 'list',
    meter: () => 'meter',
    nav: () => 'navigation',
    ol: () => 'list',
    optgroup: () => 'group',
    option: () => 'option',
    output: () => 'status',
    p: () => 'paragraph',
    progress: () => 'progressbar',
    search: () => 'search',
    section: (e) => (hasExplicitName(e) ? 'region' : null),
    select: (e) => (e.hasAttribute('multiple') || Number(e.getAttribute('size')) > 1 ? 'listbox' : 'combobox'),
    strong: () => 'strong',
    sub: () => 'subscript',
    sup: () => 'superscript',
    svg: () => 'img',
    table: () => 'table',
    tbody: () => 'rowgroup',
    td: (e) => (['grid', 'treegrid'].includes(tableRole(e)) ? 'gridcell' : 'cell'),
    textarea: () => 'textbox',
    tfoot: () => 'rowgroup',
    th: (e) => {
      const scope = (e.getAttribute('scope') || '').toLowerCase();
      if (scope === 'col' || scope === 'colgroup') return 'columnheader';
      if (scope === 'row' || scope === 'rowgroup') return 'rowheader';
      return 'columnheader';
    },
    thead: () => 'rowgroup',
    time: () => 'time',
    tr: () => 'row',
    ul: () => 'list',
  };

  const FOCUSABLE = new Set(['a', 'button', 'input', 'select', 'textarea']);

  function explicitRole(e) {
    const attr = e.getAttribute('role');
    if (!attr) return null;
    for (const r of attr.split(/\s+/)) if (ROLES.has(r)) return r;
    return null;
  }

  function roleOf(e) {
    const ex = explicitRole(e);
    if (ex && !((ex === 'none' || ex === 'presentation') && (hasGlobalAria(e) || e.hasAttribute('tabindex') || (FOCUSABLE.has(e.localName) && !e.hasAttribute('disabled'))))) return ex;
    const f = IMPLICIT[e.localName];
    return f ? f(e) : null;
  }

  const CHECKED_ROLES = new Set(['checkbox', 'menuitemcheckbox', 'option', 'radio', 'switch', 'menuitemradio', 'treeitem']);
  function ariaChecked(e) {
    if (e.localName === 'input' && /^(checkbox|radio)$/i.test(e.getAttribute('type') || '')) return e.indeterminate ? 'mixed' : !!e.checked;
    if (!CHECKED_ROLES.has(roleOf(e))) return 'error';
    const a = e.getAttribute('aria-checked');
    return a === 'true' ? true : a === 'mixed' ? 'mixed' : false;
  }
  function ariaSelected(e) {
    if (e.localName === 'option') return !!e.selected;
    if (['gridcell', 'option', 'row', 'tab', 'columnheader', 'rowheader', 'treeitem'].includes(roleOf(e))) return e.getAttribute('aria-selected') === 'true';
    return 'error';
  }
  function ariaPressed(e) {
    const a = e.getAttribute('aria-pressed');
    return a === 'true' ? true : a === 'mixed' ? 'mixed' : false;
  }
  function ariaExpanded(e) {
    if (e.localName === 'details') return !!e.open;
    const a = e.getAttribute('aria-expanded');
    return a === 'true' ? true : a === 'false' ? false : undefined;
  }
  function ariaLevel(e) {
    const m = /^h([1-6])$/.exec(e.localName);
    if (m) return Number(m[1]);
    const a = Number(e.getAttribute('aria-level'));
    return Number.isInteger(a) && a > 0 ? a : 0;
  }
  const NATIVE_DISABLED = new Set(['button', 'input', 'select', 'textarea', 'option', 'optgroup', 'fieldset']);
  function nativeDisabled(e) {
    if (!NATIVE_DISABLED.has(e.localName)) return false;
    if (e.hasAttribute('disabled')) return true;
    if (e.localName === 'option' || e.localName === 'optgroup') {
      const g = e.parentElement && e.parentElement.closest('optgroup,select');
      return !!(g && g.hasAttribute('disabled'));
    }
    const fs = e.parentElement && e.parentElement.closest('fieldset[disabled]');
    if (!fs) return false;
    const legend = fs.querySelector(':scope > legend');
    return !(legend && legend.contains(e));
  }
  function ariaDisabled(e) {
    if (nativeDisabled(e)) return true;
    for (let x = e; x; x = x.parentElement) {
      const a = (x.getAttribute('aria-disabled') || '').toLowerCase();
      if (a === 'true') return true;
      if (a === 'false') return false;
    }
    return false;
  }

  // ---------------------------------------------------------------- accessible names (accname, as Playwright computes it)

  const NAME_FROM_CONTENT = new Set(['button', 'cell', 'checkbox', 'columnheader', 'gridcell', 'heading', 'link', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'radio', 'row', 'rowheader', 'switch', 'tab', 'tooltip', 'treeitem']);
  const NAME_FROM_CONTENT_DESC = new Set(['', 'caption', 'code', 'contentinfo', 'definition', 'deletion', 'emphasis', 'insertion', 'list', 'listitem', 'mark', 'none', 'paragraph', 'presentation', 'region', 'row', 'rowgroup', 'section', 'strong', 'subscript', 'superscript', 'table', 'term', 'time']);
  const PROHIBITS_NAMING = new Set(['caption', 'code', 'definition', 'deletion', 'emphasis', 'generic', 'insertion', 'mark', 'paragraph', 'presentation', 'strong', 'subscript', 'suggestion', 'superscript', 'term', 'time']);
  const INLINE_TAGS = new Set(['a', 'abbr', 'b', 'bdi', 'bdo', 'cite', 'code', 'data', 'dfn', 'em', 'i', 'kbd', 'label', 'mark', 'q', 's', 'samp', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u', 'var', 'img', 'input', 'select', 'textarea', 'button', 'output', 'font', 'del', 'ins']);

  const trimFlat = (s) => s.trim();
  const idRefs = (e, attr) => {
    const v = e.getAttribute(attr);
    if (!v) return null;
    const doc = e.ownerDocument;
    const out = v.split(/\s+/).filter(Boolean).map((id) => doc.getElementById(id)).filter(Boolean);
    return out;
  };
  const labelsOf = (e) => {
    try {
      return e.labels ? [...e.labels] : [];
    } catch (err) {
      return [];
    }
  };

  function displayOf(el, ctx) {
    const s = styleOf(el, ctx);
    if (s.display) return s.display;
    return INLINE_TAGS.has(el.localName) ? 'inline' : 'block';
  }

  function textAlternative(el, o, ctx) {
    if (o.visited.has(el)) return '';
    const child = { ...o, target: o.target === 'self' ? 'descendant' : o.target };
    if (!o.includeHidden) {
      const inHiddenRef = !!(o.labelledBy && o.labelledBy.hidden) || !!(o.nativeAlt && o.nativeAlt.hidden) || !!(o.label && o.label.hidden);
      if (ARIA_IGNORED.has(el.localName) || (!inHiddenRef && hiddenForAria(el, ctx))) {
        o.visited.add(el);
        return '';
      }
    }
    const labelledBy = idRefs(el, 'aria-labelledby');
    if (!o.labelledBy) {
      const name = (labelledBy || []).map((ref) => textAlternative(ref, { ...o, labelledBy: { el: ref, hidden: hiddenForAria(ref, ctx) }, target: undefined, label: undefined, nativeAlt: undefined }, ctx)).join(' ');
      if (name) return name;
    }
    const role = roleOf(el) || '';
    const tag = el.localName;
    if (o.label || o.labelledBy || o.target === 'descendant') {
      const ownLabel = labelsOf(el).includes(el);
      const ownLabelledBy = (labelledBy || []).includes(el);
      if (!ownLabel && !ownLabelledBy) {
        if (role === 'textbox') {
          o.visited.add(el);
          if (tag === 'input' || tag === 'textarea') return el.value;
          return el.textContent || '';
        }
        if (role === 'combobox' || role === 'listbox') {
          o.visited.add(el);
          let selected = [];
          if (tag === 'select') {
            selected = [...el.options].filter((x) => x.selected);
            if (!selected.length && el.options.length) selected.push(el.options[0]);
          }
          if (!selected.length && tag === 'input') return el.value;
          return selected.map((x) => textAlternative(x, child, ctx)).join(' ');
        }
        if (['progressbar', 'scrollbar', 'slider', 'spinbutton', 'meter'].includes(role)) {
          o.visited.add(el);
          if (el.hasAttribute('aria-valuetext')) return el.getAttribute('aria-valuetext') || '';
          if (el.hasAttribute('aria-valuenow')) return el.getAttribute('aria-valuenow') || '';
          return el.getAttribute('value') || '';
        }
        if (role === 'menu') {
          o.visited.add(el);
          return '';
        }
      }
    }
    const ariaLabel = el.getAttribute('aria-label') || '';
    if (trimFlat(ariaLabel)) {
      o.visited.add(el);
      return ariaLabel;
    }
    if (role !== 'presentation' && role !== 'none') {
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (tag === 'input' && ['button', 'submit', 'reset'].includes(type)) {
        o.visited.add(el);
        const value = el.value || '';
        if (trimFlat(value)) return value;
        if (type === 'submit') return 'Submit';
        if (type === 'reset') return 'Reset';
        return el.getAttribute('title') || '';
      }
      if (tag === 'input' && type === 'image') {
        o.visited.add(el);
        const labels = labelsOf(el);
        if (labels.length && !o.labelledBy) return fromLabels(labels, o, ctx);
        const alt = el.getAttribute('alt') || '';
        if (trimFlat(alt)) return alt;
        const title = el.getAttribute('title') || '';
        if (trimFlat(title)) return title;
        return 'Submit';
      }
      if (!labelledBy && tag === 'button') {
        o.visited.add(el);
        const labels = labelsOf(el);
        if (labels.length) return fromLabels(labels, o, ctx);
      }
      if (!labelledBy && tag === 'output') {
        o.visited.add(el);
        const labels = labelsOf(el);
        if (labels.length) return fromLabels(labels, o, ctx);
        return el.getAttribute('title') || '';
      }
      if (!labelledBy && (tag === 'textarea' || tag === 'select' || tag === 'input')) {
        o.visited.add(el);
        const labels = labelsOf(el);
        if (labels.length) return fromLabels(labels, o, ctx);
        const usePlaceholder = (tag === 'input' && ['text', 'password', 'search', 'tel', 'email', 'url', ''].includes(type || 'text')) || tag === 'textarea';
        const placeholder = el.getAttribute('placeholder') || '';
        const title = el.getAttribute('title') || '';
        if (!usePlaceholder || title) return title;
        return placeholder;
      }
      if (!labelledBy && tag === 'fieldset') {
        o.visited.add(el);
        for (let c = el.firstElementChild; c; c = c.nextElementSibling) {
          if (c.localName === 'legend') return textAlternative(c, { ...child, nativeAlt: { el: c, hidden: hiddenForAria(c, ctx) } }, ctx);
        }
        return el.getAttribute('title') || '';
      }
      if (!labelledBy && tag === 'figure') {
        o.visited.add(el);
        for (let c = el.firstElementChild; c; c = c.nextElementSibling) {
          if (c.localName === 'figcaption') return textAlternative(c, { ...child, nativeAlt: { el: c, hidden: hiddenForAria(c, ctx) } }, ctx);
        }
        return el.getAttribute('title') || '';
      }
      if (tag === 'img') {
        o.visited.add(el);
        const alt = el.getAttribute('alt') || '';
        if (trimFlat(alt)) return alt;
        return el.getAttribute('title') || '';
      }
      if (tag === 'table') {
        o.visited.add(el);
        for (let c = el.firstElementChild; c; c = c.nextElementSibling) {
          if (c.localName === 'caption') return textAlternative(c, { ...child, nativeAlt: { el: c, hidden: hiddenForAria(c, ctx) } }, ctx);
        }
        const summary = el.getAttribute('summary') || '';
        if (summary) return summary;
      }
      if (tag === 'area') {
        o.visited.add(el);
        const alt = el.getAttribute('alt') || '';
        if (trimFlat(alt)) return alt;
        return el.getAttribute('title') || '';
      }
      if (tag === 'svg') {
        o.visited.add(el);
        for (let c = el.firstElementChild; c; c = c.nextElementSibling) {
          if (c.localName === 'title') return c.textContent || '';
        }
      }
    }
    const summaryContent = tag === 'summary' && role !== 'presentation' && role !== 'none';
    if (NAME_FROM_CONTENT.has(role) || (o.target === 'descendant' && NAME_FROM_CONTENT_DESC.has(role)) || summaryContent || o.labelledBy || o.label || o.nativeAlt) {
      o.visited.add(el);
      const name = contentText(el, child, ctx);
      if (o.target === 'self' ? trimFlat(name) : name) return name;
    }
    if ((role !== 'presentation' && role !== 'none') || tag === 'iframe') {
      o.visited.add(el);
      const title = el.getAttribute('title') || '';
      if (trimFlat(title)) return title;
    }
    o.visited.add(el);
    return '';
  }

  function fromLabels(labels, o, ctx) {
    return labels
      .map((l) => textAlternative(l, { ...o, label: { el: l, hidden: hiddenForAria(l, ctx) }, nativeAlt: undefined, labelledBy: undefined, target: undefined }, ctx))
      .filter(Boolean)
      .join(' ');
  }

  function contentText(el, o, ctx) {
    const tokens = [];
    const visit = (node) => {
      if (node.nodeType === 1) {
        let token = textAlternative(node, o, ctx);
        if (displayOf(node, ctx) !== 'inline' || node.localName === 'br') token = ` ${token} `;
        tokens.push(token);
      } else if (node.nodeType === 3) tokens.push(node.textContent || '');
    };
    for (let c = el.firstChild; c; c = c.nextSibling) visit(c);
    for (const owned of idRefs(el, 'aria-owns') || []) visit(owned);
    return tokens.join('');
  }

  const asFlat = (s) => s.split('\u00A0').map((chunk) => chunk.replace(/\r\n/g, '\n').replace(/[\u200b\u00ad]/g, '').replace(/\s\s*/g, ' ')).join('\u00A0').trim();

  function accessibleName(el, includeHidden, ctx) {
    const key = includeHidden ? 'h' : 'v';
    let byEl = ctx.names.get(el);
    if (byEl && byEl[key] !== undefined) return byEl[key];
    const name = PROHIBITS_NAMING.has(roleOf(el) || '') ? '' : asFlat(textAlternative(el, { includeHidden, visited: new Set(), target: 'self' }, ctx));
    if (!byEl) ctx.names.set(el, (byEl = {}));
    byEl[key] = name;
    return name;
  }

  // ---------------------------------------------------------------- getByLabel's labels (Playwright getElementLabels)

  function elementLabels(el, ctx) {
    const refs = idRefs(el, 'aria-labelledby');
    if (refs) return refs.map((r) => elementText(ctx.text, r));
    const al = el.getAttribute('aria-label');
    if (al !== null && al.trim()) return [{ full: al, normalized: normWs(al) }];
    const tag = el.localName;
    const labelable = ['button', 'meter', 'output', 'progress', 'select', 'textarea'].includes(tag) || (tag === 'input' && (el.getAttribute('type') || '').toLowerCase() !== 'hidden');
    if (labelable) return labelsOf(el).map((l) => elementText(ctx.text, l));
    return [];
  }

  // ---------------------------------------------------------------- hits

  /** A value that is text, not an element: valueFor() found "Name: Jane Doe" or "<b>Name:</b> Jane Doe". */
  class TextHit {
    constructor(el, text) {
      this.el = el;
      this.text = text;
    }
  }

  const isEl = (n) => n && n.nodeType === 1;
  const isDoc = (n) => n && n.nodeType === 9;

  function docOf(n) {
    return isDoc(n) ? n : n.ownerDocument;
  }

  function isJsonDoc(doc) {
    const r = doc && doc.documentElement;
    return !!(r && /^j-/.test(r.localName));
  }

  // Every element under scope, in the order the page shows them: as the locators read the page now (reach), a
  // host's shadow root, then a frame's document, before its own children. querySelectorAll('*') when there is
  // neither, which is most pages. r: how far in, for the agent (lib/agent.js), which reads shadow roots only.
  function descendants(scope, r = reach) {
    if (scope instanceof TextHit) return [];
    const flat = scope.querySelectorAll('*');
    if (!r) return Array.from(flat);
    const sIn = (el) => shadowOf(el);
    const fIn = (el) => (r >= 2 ? frameDoc(el) : null);
    let deep = isEl(scope) && !!(sIn(scope) || fIn(scope));
    if (!deep) for (const el of flat) if (sIn(el) || fIn(el)) { deep = true; break; }
    if (!deep) return Array.from(flat);
    const out = [];
    const inside = (el) => {
      const sr = sIn(el);
      if (sr) walk(sr);
      const fd = fIn(el);
      if (fd) walk(fd);
    };
    const walk = (node) => {
      for (let c = node.firstElementChild; c; c = c.nextElementSibling) {
        out.push(c);
        inside(c);
        walk(c);
      }
    };
    if (isEl(scope)) inside(scope);
    walk(scope);
    return out;
  }

  // The shadow roots and frames' documents under scope, each once: where CSS is matched too.
  function innerRoots(scope) {
    const out = [];
    if (!reach) return out;
    for (const el of isEl(scope) ? [scope, ...descendants(scope)] : descendants(scope)) {
      const sr = shadowIn(el);
      if (sr) out.push(sr);
      const fd = frameIn(el);
      if (fd) out.push(fd);
    }
    return out;
  }

  const pathUp = (n) => {
    const p = [];
    for (let x = n; x; x = upOf(x)) p.unshift(x);
    return p;
  };
  // Is a before b in the page? Across shadow roots and frames: the host's shadow root and a frame's document come
  // before the host's own children, as descendants() walks them.
  function before(a, b) {
    if (a.getRootNode && a.getRootNode() === b.getRootNode()) {
      // eslint-disable-next-line no-bitwise
      return !!(a.compareDocumentPosition(b) & 4);
    }
    const pa = pathUp(a);
    const pb = pathUp(b);
    let i = 0;
    while (i < pa.length && i < pb.length && pa[i] === pb[i]) i++;
    if (i === pa.length) return true;
    if (i === pb.length) return false;
    const inner = (n) => n.nodeType === 11 || n.nodeType === 9;
    if (inner(pa[i]) !== inner(pb[i])) return inner(pa[i]);
    // eslint-disable-next-line no-bitwise
    return !!(pa[i].compareDocumentPosition(pb[i]) & 4);
  }

  function sortDocOrder(list) {
    return list.slice().sort((a, b) => {
      const x = a instanceof TextHit ? a.el : a;
      const y = b instanceof TextHit ? b.el : b;
      if (x === y) return 0;
      return before(x, y) ? -1 : 1;
    });
  }

  function uniq(list) {
    const seen = new Set();
    return list.filter((x) => (seen.has(x) ? false : (seen.add(x), true)));
  }

  function needHtml(scope, what) {
    const doc = docOf(scope instanceof TextHit ? scope.el : scope);
    if (isJsonDoc(doc)) throw new LocatorError(`${what} reads a web page’s labels and roles: on data, use locator()`);
  }

  // ---------------------------------------------------------------- the operators

  function queryCss(scope, css) {
    if (scope instanceof TextHit) return [];
    if (css.trim() === '..') return isEl(scope) && scope.parentElement ? [scope.parentElement] : [];
    try {
      const inner = innerRoots(scope);
      if (!inner.length) return Array.from(scope.querySelectorAll(css));
      return sortDocOrder([scope, ...inner].flatMap((r) => Array.from(r.querySelectorAll(css))));
    } catch (e) {
      throw new LocatorError(`"${css}" isn’t a CSS selector this browser can read`);
    }
  }

  function byText(scope, t, exact, ctx) {
    if (scope instanceof TextHit) return [];
    const m = textMatcher(t, exact);
    const out = [];
    let lastNone = null;
    const visit = (el) => {
      if (m.kind === 'lax' && lastNone && lastNone.contains(el)) return;
      const r = matchesText(ctx.text, el, m);
      if (r === 'none') lastNone = el;
      if (r === 'self') out.push(el);
    };
    if (isEl(scope)) visit(scope);
    for (const el of descendants(scope)) visit(el);
    return out;
  }

  function byAttr(scope, attr, t, exact) {
    const match = stringMatcher(t, exact);
    return descendants(scope).filter((el) => el.hasAttribute(attr) && match(el.getAttribute(attr)));
  }

  function byRole(scope, role, opts, ctx) {
    needHtml(scope, 'getByRole()');
    const name = opts.name ? stringMatcher(textArg(opts.name, ctx), opts.exact && opts.exact.value) : null;
    const want = (k) => (opts[k] ? opts[k].value : undefined);
    const includeHidden = !!want('includeHidden');
    return descendants(scope).filter((el) => {
      if (roleOf(el) !== role) return false;
      if (want('checked') !== undefined && ariaChecked(el) !== want('checked')) return false;
      if (want('selected') !== undefined && ariaSelected(el) !== want('selected')) return false;
      if (want('pressed') !== undefined && ariaPressed(el) !== want('pressed')) return false;
      if (want('expanded') !== undefined && ariaExpanded(el) !== want('expanded')) return false;
      if (want('level') !== undefined && ariaLevel(el) !== want('level')) return false;
      if (want('disabled') !== undefined && ariaDisabled(el) !== want('disabled')) return false;
      if (!includeHidden && hiddenForAria(el, ctx)) return false;
      if (name && !name(accessibleName(el, includeHidden, ctx))) return false;
      return true;
    });
  }

  function byLabel(scope, t, exact, ctx) {
    needHtml(scope, 'getByLabel()');
    const m = textMatcher(t, exact);
    return descendants(scope).filter((el) => elementLabels(el, ctx).some((l) => m.fn(l)));
  }

  // valueFor(label): the value next to a label, by the old DSL's label() rules (dsl.md), in document order.
  // A label element whose value is text after it, or an element whose text is "Label: value", gives a TextHit.
  function valueForHits(scope, label, exact) {
    if (scope instanceof TextHit) return [];
    needHtml(scope, 'valueFor()');
    const { normLabel, boundedText, labelValue, nonWs, LABEL_SKIP } = I();
    const norm = exact ? (s) => X().cleanText(s).replace(/\n/g, ' ').replace(/[\s:*]+$/, '').trim() : normLabel;
    const target = norm(label);
    if (!target) return [];
    const scopeEl = isDoc(scope) ? scope.documentElement : scope;
    if (!scopeEl) return [];
    const els = descendants(scopeEl).filter((el) => !LABEL_SKIP.has(el.localName));
    const limit = nonWs(target) + 10;
    const hits = [];
    for (const el of els) {
      const txt = boundedText(el, limit);
      if (txt == null || norm(txt) !== target) continue;
      const deeper = Array.from(el.children).some((c) => {
        const ct = boundedText(c, limit);
        return ct != null && norm(ct) === target;
      });
      if (deeper) continue;
      const v = labelValue(el, scopeEl);
      if (v == null) continue;
      hits.push(typeof v === 'string' ? new TextHit(el, v) : v);
    }
    if (hits.length) return sortDocOrder(uniq(hits));
    const prefixLimit = nonWs(target) + 200;
    // "Label: value" text. The value runs on over the lines after it (an address over several), up to a line
    // that is another "Label: value": an email's plain lines ("Urgency: Urgent<br>Respond by: 27/11/2026").
    const labelLine = /^[^:\n]{1,40}:(\s|$)/;
    const valueFrom = (lines, i) => {
      const m = lines[i].slice(target.length).match(/^\s*:\s*(.*)$/);
      if (!m) return null;
      const out = [m[1]];
      for (let k = i + 1; k < lines.length && !labelLine.test(lines[k]); k++) out.push(lines[k]);
      const v = out.join(' ').replace(/\s+/g, ' ').trim();
      return v || null;
    };
    const opens = (line) => { const head = line.slice(0, target.length); return (exact ? head : head.toLowerCase()) === target; };
    const startsWith = (txt) => {
      const lines = txt.split('\n').map((l) => l.trim()).filter(Boolean);
      if (!lines.length) return null;
      // The label opens the element's text, with its value on the same line; or, as the old rules read it, the
      // label's line is the whole first line and the value is all that follows.
      if (opens(lines[0]) && /^\s*:/.test(lines[0].slice(target.length))) return valueFrom(lines, 0);
      const flat = lines.join(' ');
      if (!opens(flat)) return null;
      const m = flat.slice(target.length).match(/^\s*:\s*(.*)$/);
      return m && m[1].trim() ? m[1].trim() : null;
    };
    for (const el of els) {
      const txt = boundedText(el, prefixLimit);
      if (txt == null) continue;
      const rest = startsWith(txt);
      if (rest == null) continue;
      const deeper = Array.from(el.children).some((c) => {
        const ct = boundedText(c, prefixLimit);
        return ct != null && startsWith(ct) != null;
      });
      if (!deeper) hits.push(new TextHit(el, rest));
    }
    if (hits.length) return hits;
    // A label on a line of a block of plain lines, longer than the above reads: the deepest element with a line
    // that opens with it.
    const linesLimit = nonWs(target) + 2000;
    const lineValue = (txt) => {
      const lines = txt.split('\n').map((l) => l.trim()).filter(Boolean);
      for (let i = 0; i < lines.length; i++) if (opens(lines[i]) && /^\s*:/.test(lines[i].slice(target.length))) return valueFrom(lines, i);
      return null;
    };
    for (const el of els) {
      const txt = boundedText(el, linesLimit);
      if (txt == null || !txt.includes('\n')) continue;
      const rest = lineValue(txt);
      if (rest == null) continue;
      const deeper = Array.from(el.children).some((c) => {
        const ct = boundedText(c, linesLimit);
        return ct != null && (lineValue(ct) != null || startsWith(ct) != null);
      });
      if (!deeper) hits.push(new TextHit(el, rest));
    }
    return hits;
  }

  // cell({ column }): the row's cells under the column with that heading. The heading rows are the table's first
  // row with a <th> and those under it in its <thead> (or made only of <th>); the column is the first of their
  // cells whose text (whitespace normalised) contains the column (any case), or equals it with exact. Merged cells
  // count as a table lays them out: each cell takes the columns its colspan gives, from the first column a cell
  // above it (rowspan) doesn't hold, and a cell whose rowspan reaches down into a row is that row's too. A row's
  // cell is under the column when their columns overlap, so a heading over two columns finds two cells (add
  // .first() or .nth()), and a cell across two columns is under each. The exported script runs this same code in
  // the page (pl.cell).
  function tableRows(table) {
    return Array.from(table.querySelectorAll(':scope > tr, :scope > * > tr')).filter((r) => r.closest('table') === table);
  }

  // Each cell's place as a table lays it out: its columns [start, end) and its rows [first, end), counted over
  // the whole table. A rowspan reaches only within its row group.
  function cellLayout(table) {
    const out = new Map();
    const held = []; // held[column] = rows still held there by a rowspan from above
    let group = null;
    tableRows(table).forEach((row, ri) => {
      if (row.parentElement !== group) {
        group = row.parentElement;
        held.length = 0;
      }
      let col = 0;
      for (const c of Array.from(row.children).filter((x) => x.localName === 'td' || x.localName === 'th')) {
        while (held[col] > 0) col++;
        const span = Math.max(1, Math.min(1000, parseInt(c.getAttribute('colspan'), 10) || 1));
        const down = Math.max(1, Math.min(65534, parseInt(c.getAttribute('rowspan'), 10) || 1));
        out.set(c, { cols: [col, col + span], rows: [ri, ri + down], group });
        for (let k = col; k < col + span; k++) held[k] = Math.max(held[k] || 0, down);
        col += span;
      }
      for (let k = 0; k < held.length; k++) if (held[k] > 0) held[k]--;
    });
    return out;
  }

  // The heading rows: the table's first row with a <th>, and the rows after it in the same group (a <thead> of
  // two rows: "Amount" over "Weekly" and "Monthly"), or made only of <th>.
  function headRows(table) {
    const rows = tableRows(table);
    const i = rows.findIndex((r) => Array.from(r.children).some((c) => c.localName === 'th'));
    if (i < 0) return [];
    const out = [rows[i]];
    for (let k = i + 1; k < rows.length; k++) {
      const cells = Array.from(rows[k].children).filter((c) => c.localName === 'td' || c.localName === 'th');
      const inHead = rows[k].parentElement === rows[i].parentElement && rows[i].parentElement.localName === 'thead';
      if (!inHead && !(cells.length && cells.every((c) => c.localName === 'th'))) break;
      out.push(rows[k]);
    }
    return out;
  }

  // A table's layout (cellLayout), heading rows and rows, kept while the page is unchanged: cell() is asked once for
  // each row of a list, and laying out a 2,000-row table again for each row took seconds. Dropped when the page
  // changes (a filled box whose page redraws its rows, between two items of one fill), seen at once with
  // takeRecords(), and once the task that asked is done.
  let tablesKept = null;
  function tableLayout(table) {
    const doc = table.ownerDocument;
    if (tablesKept && (tablesKept.doc !== doc || (tablesKept.watch && tablesKept.watch.takeRecords().length))) dropTables();
    if (!tablesKept) {
      const MO = doc.defaultView && doc.defaultView.MutationObserver;
      const watch = MO ? new MO(() => {}) : null;
      if (watch) watch.observe(doc, { subtree: true, childList: true, attributes: true, attributeFilter: ['colspan', 'rowspan'] });
      tablesKept = { doc, watch, tables: new WeakMap(), roots: new Set() };
      queueMicrotask(dropTables);
    }
    // A table in a component's shadow root: the document's watch doesn't see into it, so its root is watched too.
    const root = table.getRootNode();
    if (tablesKept.watch && root && root.nodeType === 11 && !tablesKept.roots.has(root)) {
      tablesKept.roots.add(root);
      tablesKept.watch.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['colspan', 'rowspan'] });
    }
    const kept = tablesKept.tables.get(table);
    // With nothing to watch the page with, a layout is kept only while its first heading row is still in the table.
    if (kept && (tablesKept.watch || !kept.heads[0] || (kept.heads[0].isConnected && kept.heads[0].closest('table') === table))) return kept;
    const rows = tableRows(table);
    const layout = cellLayout(table);
    // The cells a rowspan carries down past their own row, by row group, in the page's order.
    const spans = new Map();
    for (const [c, at] of layout) {
      if (at.rows[1] - at.rows[0] < 2) continue;
      if (!spans.has(at.group)) spans.set(at.group, []);
      spans.get(at.group).push(c);
    }
    const fresh = { layout, heads: headRows(table), index: new Map(rows.map((r, i) => [r, i])), spans };
    tablesKept.tables.set(table, fresh);
    return fresh;
  }
  function dropTables() {
    if (tablesKept && tablesKept.watch) tablesKept.watch.disconnect();
    tablesKept = null;
  }

  function cellHits(scope, column, exact, again = false) {
    if (!isEl(scope) || scope.localName !== 'tr') return [];
    const table = scope.closest('table');
    if (!table) return [];
    const isCell = (c) => c.localName === 'td' || c.localName === 'th';
    const ns = (t) => String(t).replace(/[ \t\r\n]+/g, ' ').trim();
    const col = ns(column);
    const test = exact ? (t) => ns(t) === col : (t) => ns(t).toLowerCase().includes(col.toLowerCase());
    const { layout, heads, index, spans } = tableLayout(table);
    // A row laid out before it was put in the table (no page watcher to say so): laid out again.
    if (!again && (!index.has(scope) || Array.from(scope.children).some((c) => isCell(c) && !layout.has(c)))) { dropTables(); return cellHits(scope, column, exact, true); }
    const cellsUnder = (head, rowCells) => {
      const at0 = layout.get(head);
      if (!at0) return [];
      const [a, b] = at0.cols;
      return rowCells.filter((c) => {
        const at = isCell(c) && layout.get(c);
        return at && at.cols[0] < b && a < at.cols[1];
      });
    };
    // As it always was: the column in the first heading row, the row's own cells under it. Only when that finds
    // nothing: the column in a heading row under it, and a cell from a row above that reaches down (rowspan).
    const first = heads[0] && Array.from(heads[0].children).find((c) => isCell(c) && test(c.textContent));
    const own = first ? cellsUnder(first, Array.from(scope.children)) : [];
    if (own.length) return own;
    let head = first;
    for (const r of heads.slice(1)) {
      if (head) break;
      head = Array.from(r.children).find((c) => isCell(c) && test(c.textContent));
    }
    if (!head) return [];
    const ri = index.has(scope) ? index.get(scope) : -1;
    // The cells that reach this row, in the page's order: those carried down from rows above it, then its own.
    const reaching = [];
    for (const c of spans.get(scope.parentElement) || []) {
      const at = layout.get(c);
      if (at.rows[0] < ri && ri < at.rows[1]) reaching.push(c);
    }
    for (const c of Array.from(scope.children)) {
      const at = isCell(c) && layout.get(c);
      if (at && at.group === scope.parentElement && at.rows[0] === ri) reaching.push(c);
    }
    return cellsUnder(head, reaching);
  }

  // pl.cell() runs this in the page: it marks each cell cell() finds with data-pl-cell, as markValueFor does.
  function markCell(els, column, exact, n) {
    for (const s of els) {
      for (const el of cellHits(s, column, exact)) {
        const prev = el.getAttribute('data-pl-cell');
        el.setAttribute('data-pl-cell', prev ? `${prev} ${n}` : String(n));
      }
    }
  }

  // ---------------------------------------------------------------- evaluation

  function newCtx(opts) {
    return { vars: (opts && opts.vars) || {}, text: new Map(), styles: new Map(), hidden: new Map(), names: new Map() };
  }

  function filterHits(set, opts, ctx, qroot) {
    let out = set;
    const textTest = (t) => {
      const m = textMatcher(t, false);
      return (h) => (h instanceof TextHit ? m.fn({ full: h.text, normalized: normWs(h.text) }) : !skipForText(h) && m.fn(elementText(ctx.text, h)));
    };
    if (opts.hasText) {
      const test = textTest(textArg(opts.hasText, ctx));
      out = out.filter(test);
    }
    if (opts.hasNotText) {
      const test = textTest(textArg(opts.hasNotText, ctx));
      out = out.filter((h) => !test(h));
    }
    if (opts.has) out = out.filter((h) => evalChain(opts.has, h, ctx, h).length > 0);
    if (opts.hasNot) out = out.filter((h) => evalChain(opts.hasNot, h, ctx, h).length === 0);
    return out;
  }

  function each(set, f) {
    const out = [];
    for (const h of set) for (const r of f(h)) out.push(r);
    return uniq(out);
  }

  function applyStep(set, step, ctx, qroot) {
    const a = step.argv;
    const o = step.opts;
    const exact = !!(o.exact && o.exact.value);
    switch (step.name) {
      case 'locator': {
        const r = each(set, (s) => queryCss(s, a[0].value));
        return Object.keys(o).length ? filterHits(r, o, ctx, qroot) : r;
      }
      case 'getByText': {
        const t = textArg(a[0], ctx);
        return each(set, (s) => byText(s, t, exact, ctx));
      }
      case 'getByLabel': {
        const t = textArg(a[0], ctx);
        return each(set, (s) => byLabel(s, t, exact, ctx));
      }
      case 'getByPlaceholder':
      case 'getByAltText':
      case 'getByTitle': {
        const attr = { getByPlaceholder: 'placeholder', getByAltText: 'alt', getByTitle: 'title' }[step.name];
        const t = textArg(a[0], ctx);
        return each(set, (s) => byAttr(s, attr, t, exact));
      }
      case 'getByTestId': {
        const t = a[0].type === 're' ? textArg(a[0], ctx) : { str: a[0].value };
        const match = t.re ? (s) => t.re.test(s) : (s) => s === t.str;
        return each(set, (s) => descendants(s).filter((el) => el.hasAttribute('data-testid') && match(el.getAttribute('data-testid'))));
      }
      case 'getByRole':
        return each(set, (s) => byRole(s, a[0].value, o, ctx));
      case 'filter':
        return filterHits(set, o, ctx, qroot);
      case 'or': {
        const other = evalChain(a[0], qroot, ctx, qroot);
        return sortDocOrder(uniq([...set, ...other]));
      }
      case 'and': {
        const other = new Set(evalChain(a[0], qroot, ctx, qroot));
        return set.filter((h) => other.has(h));
      }
      case 'first':
        return set.slice(0, 1);
      case 'last':
        return set.slice(-1);
      case 'nth': {
        const n = a[0].value;
        const i = n < 0 ? set.length + n : n;
        return i >= 0 && i < set.length ? [set[i]] : [];
      }
      case 'valueFor': {
        const label = a[0].type === 'var' ? varValue(a[0], ctx) : a[0].value;
        return sortDocOrder(each(set, (s) => valueForHits(s, label, exact)));
      }
      case 'cell': {
        const col = o.column.type === 'var' ? varValue(o.column, ctx) : o.column.value;
        return sortDocOrder(each(set, (s) => cellHits(s, col, exact)));
      }
      default:
        throw new LocatorError(`${step.name}() can’t be used here`);
    }
  }

  // The hits of a chain. start: what its root means (page → the page or scope, row → the list item);
  // qroot: where or()/and() chains are evaluated from (the document, or the candidate inside has).
  function evalChain(chain, start, ctx, qroot) {
    let set = [start];
    for (const step of chain.steps) set = applyStep(set, step, ctx, qroot);
    return set;
  }

  function rootsFor(chain, node, opts) {
    const page = (opts && opts.page) || node;
    return chain.root === 'row' ? (opts && opts.row) || node : page;
  }

  // ---------------------------------------------------------------- reading values

  // A hit's value; one found inside a shadow root (deep) is read as the page shows it, its slots filled.
  function readHit(hit, terminal, deep) {
    if (!deep) return readTerminal(hit, terminal);
    const was = reach;
    reach = 1;
    try {
      return readTerminal(hit, terminal);
    } finally {
      reach = was;
    }
  }

  function readTerminal(hit, terminal) {
    const { elementValue, attrValue } = I();
    if (hit instanceof TextHit) {
      if (!terminal || terminal.name === 'textContent' || terminal.name === 'innerText') return hit.text;
      throw new LocatorError(`${terminal.name}() needs an element, and valueFor() found text`);
    }
    if (isDoc(hit)) hit = hit.documentElement;
    const kids = reach ? shownKids : undefined;
    if (!terminal) return elementValue(hit, kids);
    switch (terminal.name) {
      case 'textContent':
        return hit.textContent;
      case 'innerText':
        return X().getText(hit, kids);
      case 'inputValue': {
        if (!['input', 'textarea', 'select'].includes(hit.localName)) throw new LocatorError('inputValue() needs an input, select or textarea');
        return hit.value;
      }
      case 'getAttribute':
        return attrValue(hit, terminal.argv[0].value);
      case 'isChecked': {
        const c = ariaChecked(hit);
        if (c === 'error') throw new LocatorError('isChecked() needs a checkbox or a radio button');
        return c === true ? 'true' : 'false';
      }
      default:
        return null;
    }
  }

  // A number the page writes in two elements with nothing but space between them (£551<sup>50</sup>, pounds and
  // pence apart): read as one text it is another number (55150, or 551). One of the element's texts ends with a
  // digit and the next, in another element, starts with one.
  function splitDigits(el) {
    if (!el || el.nodeType !== 1) return false;
    const texts = [];
    const walk = (n) => { for (const c of n.childNodes) { if (c.nodeType === 3) { if (c.data.trim()) texts.push(c); } else if (c.nodeType === 1) walk(c); } };
    walk(el);
    // Where digits run on from one element into the next, the number they make (digits, commas and points on either
    // side): one with a point in it says where the pence start (1<span>234</span>.56 reads right), so only a number
    // without one is split. A point elsewhere in the element (a date, another amount) doesn't count.
    let all = '';
    const at = texts.map((t) => { const start = all.length; all += t.data; return start; });
    return texts.some((b, i) => {
      if (!(i > 0 && texts[i - 1].parentNode !== b.parentNode && /\d\s*$/.test(texts[i - 1].data) && /^\s*\d/.test(b.data))) return false;
      const left = /[\d.,]*\s*$/.exec(all.slice(0, at[i]))[0];
      const right = /^\s*[\d.,]*/.exec(all.slice(at[i]))[0];
      return !/\d\s*\.\s*\d/.test(`${left}${right}`.trim());
    });
  }
  const SPLIT_WARNING = 'The number is written in two parts on the page (pounds and pence apart, say), so it reads wrong: read each part ($parts)';
  const numberFilter = (filters) => filters.some((f) => /^\s*(number|int)\s*$/.test(String(f)));
  // Read as a number: by a filter, or text that is one (£65861, a money field read with no filter).
  const readsNumber = (filters, value) => numberFilter(filters) || (typeof value === 'string' && /^-?£?\s?\d[\d,]*(\.\d+)?$/.test(value.trim()));

  function tooMany(n, what = 'a field reads') {
    return new LocatorError(`Matched ${n} elements: ${what} one. Add .first(), .nth(i) or a filter`);
  }

  /**
   * One field's value. Returns { value, count, matched, error?, warning? }. value is after the filters;
   * count is how many elements the locator found (strict: more than one is an error, as in Playwright).
   * opts: { page, row, vars, baseUrl, strict = true }.
   */
  function evaluate(expr, node, opts) {
    const parsed = expr && expr.type === 'expr' ? { ast: expr } : parse(expr);
    if (parsed.error) return { value: null, count: 0, matched: false, error: parsed.error.message };
    const { chain, terminal, filters } = parsed.ast;
    const ctx = opts && opts.ctx ? opts.ctx : newCtx(opts);
    const fctx = { baseUrl: (opts && opts.baseUrl) || null, diagnostics: [] };
    try {
      const start = rootsFor(chain, node, opts);
      const qroot = docOf(start instanceof TextHit ? start.el : start);
      // The page's own tree first; its shadow roots and the frames allowed only when that finds nothing, and only
      // for a value read on its own (opts.deep: never a row of a list, a page check, or a pick by place).
      const deep = !!(opts && opts.deep) && !(opts && opts.row) && chain.root !== 'row' && !byPlace(chain);
      const found = deep ? reaching(qroot, () => evalChain(chain, start, reach ? newCtx(opts) : ctx, qroot), (h) => h.length) : { out: evalChain(chain, start, ctx, qroot), from: null };
      const hits = found.out;
      const from = found.from ? { from: found.from } : {};
      if (hits.length > 1 && !(opts && opts.strict === false)) return { value: null, count: hits.length, matched: true, error: tooMany(hits.length).message };
      let value = hits.length ? readHit(hits[0], terminal, !!found.from) : null;
      value = value == null ? null : X().cleanText(value) || null;
      const { applyFilter, parseFilter } = I();
      // As in /1, filters run on nothing found too: | default:… gives its value.
      for (const f of filters) {
        const { name, arg } = parseFilter(f);
        value = applyFilter(value, name, arg, fctx);
      }
      if (value == null) return { value, count: hits.length, matched: !!hits.length, ...from, warning: hits.length ? 'Matched an element but it has no value' : 'Selector matched nothing' };
      if (hits.length === 1 && (!terminal || /^(textContent|innerText)$/.test(terminal.name)) && readsNumber(filters, value) && splitDigits(hits[0] instanceof TextHit ? null : hits[0])) return { value, count: 1, matched: true, ...from, split: true, warning: SPLIT_WARNING };
      return { value, count: hits.length, matched: !!hits.length, ...from };
    } catch (e) {
      if (e instanceof LocatorError || e instanceof I().ExtractError) return { value: null, count: 0, matched: false, error: e.message };
      throw e;
    }
  }

  /** Every element (or text hit) a chain finds, not strict: for list specs and for drawing on the page. */
  function all(expr, node, opts) {
    const parsed = expr && expr.type === 'expr' ? { ast: expr } : parse(expr);
    if (parsed.error) return { hits: [], error: parsed.error.message };
    const ctx = opts && opts.ctx ? opts.ctx : newCtx(opts);
    try {
      const start = rootsFor(parsed.ast.chain, node, opts);
      const qroot = docOf(start instanceof TextHit ? start.el : start);
      const chain = parsed.ast.chain;
      const deep = !!(opts && opts.deep) && !(opts && opts.row) && chain.root !== 'row' && !byPlace(chain);
      if (!deep) return { hits: evalChain(chain, start, ctx, qroot) };
      const found = reaching(qroot, () => evalChain(chain, start, reach ? newCtx(opts) : ctx, qroot), (h) => h.length);
      return { hits: found.out, ...(found.from ? { from: found.from } : {}) };
    } catch (e) {
      if (e instanceof LocatorError) return { hits: [], error: e.message };
      throw e;
    }
  }

  /** The value of one hit, after the expression's terminal and filters: list items. */
  function valueOf(hit, ast, opts) {
    const fctx = { baseUrl: (opts && opts.baseUrl) || null, diagnostics: [] };
    const el = hit instanceof TextHit ? hit.el : hit;
    let value = readHit(hit, ast.terminal, !!(el && el.getRootNode && el.getRootNode().host));
    value = value == null ? null : X().cleanText(value) || null;
    const { applyFilter, parseFilter } = I();
    for (const f of ast.filters) {
      const { name, arg } = parseFilter(f);
      value = applyFilter(value, name, arg, fctx);
    }
    return value;
  }

  /** One hit's value, never throwing: { value } or { error }. */
  function read(hit, ast, opts) {
    try {
      return { value: valueOf(hit, ast, opts) };
    } catch (e) {
      if (e instanceof LocatorError || e instanceof I().ExtractError) return { value: null, error: e.message };
      throw e;
    }
  }

  /** The part of an expression that finds the element: everything before its | filters. */
  function locatorPart(expr) {
    const p = parse(expr);
    return p.ast ? p.ast.locatorSrc : String(X().splitPipes(String(expr))[0] || '').trim();
  }

  /**
   * url.x variables: the {x} parts of a template's urlPattern, read from the page's address. Nothing for a
   * pattern without them or an address that doesn't fit it. A part written another way ({x|digits}) or that no
   * value fills ({*}) matches its text but gives no variable, as it isn't the value; {x|path} gives the value
   * with its slashes.
   */
  function urlVars(pattern, url) {
    const out = {};
    if (typeof pattern !== 'string' || !pattern.includes('{') || !url) return out;
    const names = [];
    const re = pattern.split(/(\{(?:\*|[A-Za-z_][A-Za-z0-9_]*(?:\|[^{}|]*)*)\})/).map((part) => {
      const m = /^\{([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(part);
      if (m) {
        names.push(m[1]);
        return '([^/?#]*)';
      }
      const f = /^\{([A-Za-z_][A-Za-z0-9_]*)\|path\}$/.exec(part);
      if (f) {
        names.push(f[1]);
        return '([^?#]*?)';
      }
      if (/^\{(\*|[A-Za-z_][A-Za-z0-9_]*\|[^{}]*)\}$/.test(part)) return /\|path\b/.test(part) ? '(?:[^?#]*?)' : '(?:[^/?#]*)';
      return part.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    }).join('');
    const m = new RegExp(`^${re}(?:[?#].*)?$`).exec(String(url));
    if (!m) return out;
    names.forEach((n, i) => {
      try {
        out[n] = decodeURIComponent(m[i + 1]);
      } catch (e) {
        out[n] = m[i + 1];
      }
    });
    return out;
  }

  // ---------------------------------------------------------------- expect() checks

  /**
   * Run one check: { pass, reason? }. A check that can't run (a missing variable, a locator matching more
   * than one element for a one-element matcher) fails with the reason, as Playwright would; .not doesn't
   * turn an error into a pass.
   */
  function check(src, doc, opts) {
    const parsed = src && src.type === 'check' ? { ast: src } : parseCheck(src);
    if (parsed.error) return { pass: false, error: true, reason: parsed.error.message };
    const { chain, not, matcher, args } = parsed.ast;
    const ctx = newCtx(opts);
    try {
      const start = (opts && opts.page) || doc;
      const hits = evalChain(chain, start, ctx, docOf(start));
      const one = () => {
        if (hits.length > 1) throw tooMany(hits.length, 'this check needs');
        return hits[0] || null;
      };
      const want = (i) => textArg(args[i], ctx);
      const textOf = (h) => (h instanceof TextHit ? h.text : h.textContent || '');
      let ok;
      let why; // why it failed, never with a value in it
      switch (matcher) {
        case 'toBeVisible': {
          const h = one();
          ok = !!h && (h instanceof TextHit ? visible(h.el, ctx) : visible(h, ctx));
          why = not ? 'It’s on the page' : h ? 'It isn’t visible' : 'It isn’t on the page';
          break;
        }
        case 'toHaveCount':
          ok = hits.length === args[0].value;
          why = `Found ${hits.length}, expected ${not ? 'any number but ' : ''}${args[0].value}`;
          break;
        case 'toHaveText':
        case 'toContainText': {
          const h = one();
          const t = want(0);
          const actual = h ? normWs(textOf(h)) : null;
          if (actual == null) ok = false;
          else if (t.re) ok = t.re.test(actual);
          else ok = matcher === 'toHaveText' ? actual === normWs(t.str) : actual.includes(normWs(t.str));
          why = !h ? 'It isn’t on the page' : not ? 'Its text is the one it shouldn’t be' : 'Its text is different';
          break;
        }
        case 'toHaveValue': {
          const h = one();
          if (h && (h instanceof TextHit || !['input', 'textarea', 'select'].includes(h.localName))) throw new LocatorError('toHaveValue() needs an input, select or textarea');
          const t = want(0);
          ok = !!h && (t.re ? t.re.test(h.value) : h.value === t.str);
          why = !h ? 'It isn’t on the page' : not ? 'Its value is the one it shouldn’t be' : 'Its value is different';
          break;
        }
        case 'toHaveAttribute': {
          const h = one();
          const name = args[0].value;
          const el = h instanceof TextHit ? h.el : h;
          if (!el || !el.hasAttribute(name)) ok = false;
          else if (args.length < 2) ok = true;
          else {
            const t = want(1);
            ok = t.re ? t.re.test(el.getAttribute(name)) : el.getAttribute(name) === t.str;
          }
          why = !el ? 'It isn’t on the page' : not ? `It has the ${name} it shouldn’t` : `Its ${name} is different or missing`;
          break;
        }
        case 'toBeChecked': {
          const h = one();
          if (h && !(h instanceof TextHit) && ariaChecked(h) === 'error') throw new LocatorError('toBeChecked() needs a checkbox or a radio button');
          ok = !!h && !(h instanceof TextHit) && ariaChecked(h) === true;
          why = !h ? 'It isn’t on the page' : not ? 'It’s ticked' : 'It isn’t ticked';
          break;
        }
        default:
          throw new LocatorError(`Unknown check ${matcher}()`);
      }
      const pass = not ? !ok : ok;
      return pass ? { pass } : { pass, reason: why };
    } catch (e) {
      if (e instanceof LocatorError) return { pass: false, error: true, reason: e.message };
      throw e;
    }
  }

  const CHECK_KINDS = new Set(['page', 'case', 'data']);

  /**
   * A profile's expect list, run once with no waiting. Returns { applies, sameCase, stop, results }:
   * applies is false when a page check fails, sameCase false when a case check fails, stop true when a data
   * check with severity stop fails. results: [{ index, kind, severity, pass, message, reason }].
   */
  function runChecks(checks, doc, opts) {
    const results = (checks || []).map((c, index) => {
      const kind = c.kind || 'page';
      const severity = c.severity || 'stop';
      const r = check(c.check, doc, opts);
      return { index, kind, severity, pass: r.pass, message: c.message || null, reason: r.reason || null };
    });
    const failed = (k, sev) => results.some((r) => !r.pass && r.kind === k && (!sev || r.severity === sev));
    return { applies: !failed('page'), sameCase: !failed('case'), stop: failed('data', 'stop'), results };
  }

  // ---------------------------------------------------------------- generated names
  // A class, id or attribute value a build tool, a component library or the record made, not a person: hashed
  // class names (css-1x2y3z, sc-bdVaJa, Button_root__a1B2c, jGG6V), counters (id__12, :r4:), a record's number
  // (case-1001) or an opaque id. They change when the site is released again or between records, so a template
  // that finds a value by one breaks overnight. Web apps (web email above all) are made of them. kind: 'id',
  // 'class' or 'value' (an attribute's value); an id or value ending in a number is a counter or a record, while a
  // class that does (col-2, mt-4) is a utility and stays.

  // Words in a name: an acronym (HTML), a capitalised word (Pane), a lowercase run (nav), a number.
  const nameWords = (seg) => seg.match(/[A-Z]+(?=[A-Z][a-z])|[A-Z][a-z]+|[A-Z]+|[a-z]+|\d+/g) || [];
  function hashLike(seg) {
    if (seg.length < 4) return false;
    if (/^\d{3,}$/.test(seg)) return true;
    if (/\d/.test(seg) && /[a-z]/i.test(seg)) return !/^[a-z]+\d{1,2}$/i.test(seg);
    if (!/^[a-z]+$/i.test(seg)) return false;
    // Letters only: a hash has many short words (bdVaJa, QRfEx), or, all lower case, no vowels (kqjzv).
    if (seg.length >= 5 && /^[a-z]+$/.test(seg) && !/[aeiouy]/.test(seg)) return true;
    // Mixed case with no run of three lower case letters, as a word has (Reading, nav), is a hash (QWHGLe, iFWKFg).
    if (seg.length >= 6 && /[a-z]/.test(seg) && /[A-Z]/.test(seg) && !/[a-z]{3}/.test(seg)) return true;
    const words = nameWords(seg);
    const short = words.filter((w) => w.length <= 2).length;
    return seg.length >= 5 && (short >= 3 || (short >= 2 && !words.some((w) => w.length >= 4)));
  }
  const GENERATED_PREFIX = /^(?:css|jsx|sc|svelte|astro|emotion|tss|styled|ng-tns|_ngcontent|_nghost|ember|vue|data-v)-/i;
  // strict: also a short name of one part with capitals in it that isn't words (Razupt, pWJmkc), or with five
  // consonants in a row: some hashes are only letters, and look like words to the rules above. For what the AI
  // is sent, where leaving out a real name costs little; never for warnings, where it would cry wolf.
  function strictlyGenerated(s) {
    if (/[-_.:]/.test(s) || s.length < 5 || s.length > 10 || /\d/.test(s)) return false;
    if (/[^aeiouy\W\d]{5}/i.test(s)) return true;
    if (!/[A-Z]/.test(s)) return false;
    const words = nameWords(s);
    return !(words.length >= 2 && words.every((w) => w.length >= 3 && /[aeiouy]/i.test(w)));
  }
  function generatedName(name, kind = 'class', { strict = false } = {}) {
    const s = String(name || '');
    if (!s) return false;
    if (strict && strictlyGenerated(s)) return true;
    if (/^[:«].*[:»]$/.test(s)) return true; // React's useId: :r4:, «r4»
    if (GENERATED_PREFIX.test(s) && s.replace(GENERATED_PREFIX, '').length) return true;
    if (kind !== 'class' && /(?:^|[-_.:])\d+$/.test(s)) return true; // id__12, message-3, case-1001
    if (kind === 'value' && s.length > 24 && !/\s/.test(s) && /\d/.test(s)) return true;
    return s.split(/[-_.:]+/).some(hashLike);
  }

  // The generated names a CSS selector uses: its ids, classes and attribute values.
  function generatedInCss(css) {
    const out = [];
    const src = String(css || '');
    const attrs = /\[\s*([\w-]+)\s*[~|^$*]?=\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]+))\s*[is]?\s*\]/g;
    const bare = src.replace(attrs, (all, name, a, b, c) => {
      const v = a ?? b ?? c ?? '';
      const kind = name === 'class' ? 'class' : 'value';
      for (const part of name === 'class' ? v.split(/\s+/) : [v]) if (generatedName(part, kind)) out.push(part);
      return ' ';
    });
    for (const m of bare.matchAll(/#((?:\\.|[\w-])+)/g)) if (generatedName(m[1].replace(/\\(.)/g, '$1'), 'id')) out.push(m[1]);
    for (const m of bare.matchAll(/\.((?:\\.|[\w-])+)/g)) if (generatedName(m[1].replace(/\\(.)/g, '$1'), 'class')) out.push(m[1]);
    return out;
  }

  function generatedInChain(chain, out) {
    for (const s of chain.steps || []) {
      if (s.name === 'locator' && s.argv?.[0]?.type === 'str') out.push(...generatedInCss(s.argv[0].value));
      if (s.name === 'getByTestId' && s.argv?.[0]?.type === 'str' && generatedName(s.argv[0].value, 'value')) out.push(s.argv[0].value);
      for (const a of s.argv || []) if (a.type === 'chain') generatedInChain(a, out);
      for (const v of Object.values(s.opts || {})) if (v && v.type === 'chain') generatedInChain(v, out);
    }
    return out;
  }

  /** The generated names a locator (or a check) finds things by: [] when it has none, or doesn't parse. */
  function generatedIn(expr) {
    const src = String(expr || '');
    if (src.startsWith('=')) return [];
    const p = /^\s*expect\s*\(/.test(src) ? parseCheck(src) : parse(src);
    if (!p.ast) return [];
    return [...new Set(generatedInChain(p.ast.chain || p.ast, []))];
  }

  // ---------------------------------------------------------------- validation

  // Text positions where Playwright matches a substring, so a case value of 1042 would also match 10421.
  function substringVars(chain, out) {
    for (const s of chain.steps) {
      const exact = !!(s.opts && s.opts.exact && s.opts.exact.value);
      const vars = [];
      if (['getByText', 'getByLabel', 'getByPlaceholder', 'getByAltText', 'getByTitle'].includes(s.name) && !exact) vars.push(s.argv[0]);
      if (s.name === 'getByRole' && s.opts.name && !exact) vars.push(s.opts.name);
      if (s.name === 'cell' && !exact) vars.push(s.opts.column);
      if (s.opts) {
        if (s.opts.hasText) vars.push(s.opts.hasText);
        if (s.opts.hasNotText) vars.push(s.opts.hasNotText);
        for (const k of ['has', 'hasNot']) if (s.opts[k]) substringVars(s.opts[k], out);
      }
      for (const a of s.argv || []) if (a.type === 'chain') substringVars(a, out);
      for (const v of vars) if (v && v.type === 'var') out.push(`${v.scope}.${v.name}`);
    }
    return out;
  }

  function varsIn(node, out = new Set()) {
    if (!node || typeof node !== 'object') return out;
    if (node.type === 'var') out.add(`${node.scope}.${node.name}`);
    for (const v of Object.values(node)) if (v && typeof v === 'object') varsIn(v, out);
    return out;
  }

  /**
   * Check a /2 field expression: pushes errors (and warnings, if given) with the path. opts.row: inside a list
   * item, where row is allowed.
   */
  function validateExpr(expr, path, errors, warnings, opts) {
    if (typeof expr !== 'string') {
      errors.push(`${path}: expected a locator string`);
      return null;
    }
    if (expr.startsWith('=')) return null;
    const p = parse(expr);
    if (p.error) {
      errors.push(`${path}: ${p.error.message}`);
      return null;
    }
    if (p.ast.chain.root === 'row' && !(opts && opts.row)) errors.push(`${path}: row is a list item, and this isn’t inside a list`);
    for (const f of p.ast.filters) {
      const { name, arg } = I().parseFilter(f);
      if (!['default', 'join', 'first'].includes(name) && !X().FILTER_NAMES.includes(name)) errors.push(`${path}: unknown filter "${name}"`);
      if ((name === 'regex' || name === 'drop') && arg != null) {
        try {
          new RegExp(arg);
        } catch (e) {
          errors.push(`${path}: invalid regex "${arg}"`);
        }
      }
    }
    if (warnings) {
      const made = [...new Set(generatedInChain(p.ast.chain, []))];
      if (made.length) warnings.push(`${path}: ${made.map((n) => `“${n}”`).join(', ')} ${made.length === 1 ? 'looks' : 'look'} made by the site’s software, not a person, and may change when the site is updated or on another record: find it by its label, role or text instead`);
    }
    if (warnings) for (const v of substringVars(p.ast.chain, [])) warnings.push(`${path}: ${v} is matched as part of the text, so 1042 would also find 10421: use { exact: true }, or filter({ has: page.getByText(${v}, { exact: true }) })`);
    return p.ast;
  }

  function validateCheck(c, path, errors, warnings) {
    if (!c || typeof c !== 'object' || Array.isArray(c)) {
      errors.push(`${path}: a check is { check, kind, message }`);
      return;
    }
    for (const k of Object.keys(c)) if (!['check', 'kind', 'severity', 'message'].includes(k)) errors.push(`${path}: "${k}" isn’t part of a check`);
    if (c.kind != null && !CHECK_KINDS.has(c.kind)) errors.push(`${path}: kind is page, case or data`);
    if (c.severity != null && !['stop', 'warn'].includes(c.severity)) errors.push(`${path}: severity is stop or warn`);
    if (c.severity === 'warn' && c.kind !== 'data') errors.push(`${path}: only a data check can warn`);
    if (c.message != null && typeof c.message !== 'string') errors.push(`${path}: message must be text`);
    if (typeof c.check !== 'string') {
      errors.push(`${path}: check must be expect(…)`);
      return;
    }
    const p = parseCheck(c.check);
    if (p.error) errors.push(`${path}: ${p.error.message}`);
    else if (warnings && p.ast.matcher === 'toContainText') {
      for (const v of varsIn(p.ast.args)) warnings.push(`${path}: ${v} is matched as part of the text: use toHaveText`);
    }
  }

  // ---------------------------------------------------------------- Playwright code (export)

  const js = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')}'`;

  function argCode(a, names) {
    switch (a.type) {
      case 'str':
        return js(a.value);
      case 'num':
      case 'bool':
        return String(a.value);
      case 're':
        return `/${a.source}/${a.flags}`;
      case 'var':
        return `pl.v(vars, ${js(a.scope)}, ${js(a.name)})`;
      case 'chain':
        return chainCode(a, names);
      case 'obj':
        return `{ ${Object.entries(a.props).map(([k, v]) => `${/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) ? k : js(k)}: ${argCode(v, names)}`).join(', ')} }`;
      default:
        return 'undefined';
    }
  }

  /**
   * A chain as Playwright TypeScript. names: { page = 'page', row = 'row' } (the variables the code is
   * evaluated with, plus pl, the helper module, and vars). A valueFor() makes it an await expression.
   */
  function chainCode(chain, names = {}) {
    const n = { page: 'page', row: 'row', ...names };
    let code = chain.root === 'row' ? n.row : n.page;
    for (const s of chain.steps) {
      const opts = s.opts && Object.keys(s.opts).length ? s.args[s.args.length - 1] : null;
      if (s.name === 'valueFor') {
        code = `(await pl.valueFor(${code}, ${argCode(s.argv[0], n)}${opts ? `, ${argCode(opts, n)}` : ''}))`;
      } else if (s.name === 'cell') {
        const exact = s.opts.exact ? argCode(s.opts.exact, n) : 'false';
        code = `(await pl.cell(${code}, ${argCode(s.opts.column, n)}, ${exact}))`;
      } else {
        code = `${code}.${s.name}(${s.args.map((a) => argCode(a, n)).join(', ')})`;
      }
    }
    return code;
  }

  /** A field expression's value as Playwright TypeScript: an await expression giving the value. */
  function valueCode(ast, names = {}) {
    const loc = chainCode(ast.chain, names);
    const t = ast.terminal;
    const term = t ? `{ name: ${js(t.name)}${t.argv.length ? `, arg: ${js(t.argv[0].value)}` : ''} }` : 'null';
    return `await pl.value(${loc}, ${term}, ${JSON.stringify(ast.filters)})`;
  }

  /** A check as Playwright TypeScript (one statement). */
  function checkCode(ast, names = {}) {
    const loc = chainCode(ast.chain, names);
    const args = ast.args.map((a) => argCode(a, names)).join(', ');
    const usesValueFor = JSON.stringify(ast.chain).includes('"valueFor"');
    if (usesValueFor && ['toHaveText', 'toContainText'].includes(ast.matcher)) {
      // A valueFor() may be text after a label: compare the value Power Loader reads.
      return `await pl.expectValue(${loc}, ${js(ast.matcher)}, ${args}, ${ast.not});`;
    }
    return `await expect(${loc})${ast.not ? '.not' : ''}.${ast.matcher}(${args});`;
  }

  // ---------------------------------------------------------------- in the page, for the exported script

  // pl.valueFor() runs this in the page through locator.evaluateAll(): it marks each element valueFor()
  // finds with data-pl-vf, so the script reads them with page.locator('[data-pl-vf~="n"]'), and keeps the
  // text of a text hit for pl.value().
  function markValueFor(els, label, exact, n) {
    const texts = (root.__plTexts = root.__plTexts || new WeakMap());
    const scopes = els.length ? els : [];
    for (const s of scopes) {
      for (const h of valueForHits(s.ownerDocument.documentElement === s ? s.ownerDocument : s, label, exact)) {
        const el = h instanceof TextHit ? h.el : h;
        if (h instanceof TextHit) texts.set(el, h.text);
        else texts.delete(el);
        const prev = el.getAttribute('data-pl-vf');
        el.setAttribute('data-pl-vf', prev ? `${prev} ${n}` : String(n));
      }
    }
  }

  function readInPage(el, terminal) {
    const texts = root.__plTexts;
    if (texts && texts.has(el)) return readTerminal(new TextHit(el, texts.get(el)), terminal);
    return readTerminal(el, terminal ? { name: terminal.name, argv: terminal.arg != null ? [{ value: terminal.arg }] : [] } : null);
  }

  // A string as a locator's literal: '…' with \\, ' and line breaks escaped. For writers (the picker, the AI's tools).
  const str = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\t/g, '\\t')}'`;

  root.PowerLoaderLocators = {
    str,
    parse,
    parseCheck,
    evaluate,
    all,
    valueOf,
    read,
    locatorPart,
    urlVars,
    context: (opts) => newCtx(opts),
    // The variables an expression or check uses: ['case.ref', 'url.id'].
    variables: (src) => {
      const p = /^\s*expect\s*\(/.test(String(src)) ? parseCheck(src) : parse(src);
      return p.ast ? [...varsIn(p.ast)] : [];
    },
    check,
    runChecks,
    validateExpr,
    validateCheck,
    chainCode,
    valueCode,
    checkCode,
    generatedName,
    generatedInCss,
    generatedIn,
    accessibleName: (el) => accessibleName(el, false, newCtx()),
    roleOf,
    isVisible: (el) => visible(el, newCtx()),
    TextHit,
    ROLES,
    // The page across its shadow roots and same-site frames, for the in-page agent (lib/agent.js, lib/capture.js).
    descendants,
    shadowOf,
    frameDoc,
    parentOf,
    setFrames,
    reading,
    framesAllowed,
    frameFiltered,
    ours,
    // used in the page by the exported script (powerloader.ts)
    markValueFor,
    markCell,
    readInPage,
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
