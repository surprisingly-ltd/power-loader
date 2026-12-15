// The building blocks every Power Loader page draws with, so a paragraph, a button or a heading looks and behaves
// the same everywhere. Each takes its options and attributes in one object, then its children, as h() does.
// Text is 19px (GOV.UK's body size). A smaller size is for the few things that are labels, not reading: tags,
// counts and code.
import { Component } from '../vendor/preact/preact.mjs';
import { h } from './dom.js';
import { icon as drawIcon } from './icons.js';

const classes = (...names) => names.filter(Boolean).join(' ') || undefined;

/**
 * Paragraph({ muted, size, as }, ...children): a paragraph of body text. muted: secondary words, in the darker
 * grey that still reads at 7:1. size 's' (16px) only for a label that isn't reading text. as: 'div' or 'span'
 * where a <p> can't go.
 */
export function Paragraph({ muted = false, size = 'm', as = 'p', class: extra, ...attrs } = {}, ...children) {
  return h(as, { ...attrs, class: classes('body', size === 's' && 'body-s', size === 'l' && 'body-l', muted && 'muted', extra) }, ...children);
}

/**
 * Button({ variant, size, block }, ...children): a button that says what it does.
 * variant: 'secondary' (grey, the default), 'primary' (green, the one thing to do next), 'warning' (red: it
 * deletes or discards), 'magic' (purple: it sends to the ✦ AI) or 'link' (drawn as a link, for a lesser action
 * beside others). size 's': tighter, for a button in a row of others. block: the panel's full width.
 * icon: a drawing before the words (ui/icons.js), hidden from screen readers. label: for a button that is the icon
 * alone: its name, said by screen readers and shown as a tooltip. A short word on the button that needs its item to
 * make sense ("View", in a list of flows) has an aria-label that names the item.
 * type is 'button' unless given: no button submits a form by accident.
 */
// A click whose onclick returns a promise: the button is busy until it settles (another click does nothing) and,
// once it has taken longer than BUSY_AFTER ms, it is drawn greyed with a spinner over its words. A button that shows
// its own spinner, or is disabled by its caller while it works, keeps its own look.
const BUSY_AFTER = 150;
const hasSpinner = (x) => (Array.isArray(x) ? x.some(hasSpinner)
  : !!x && typeof x === 'object' && (String(x.props?.class || '').split(' ').includes('spinner') || hasSpinner(x.props?.children)));

class BusyButton extends Component {
  constructor(props) {
    super(props);
    this.state = { busy: false };
    this.click = (e) => {
      if (this.pending) { e.preventDefault(); return undefined; }
      const out = this.props.onclick(e);
      if (!out || typeof out.then !== 'function') return out;
      this.pending = true;
      const timer = setTimeout(() => { if (this.pending && !this.gone) this.setState({ busy: true }); }, BUSY_AFTER);
      // finally(): a failure still reaches whatever reports it, as it did before.
      Promise.resolve(out).finally(() => { clearTimeout(timer); this.pending = false; if (!this.gone) this.setState({ busy: false }); });
      return out;
    };
  }

  componentWillUnmount() { this.gone = true; }

  render({ onclick, kids, ...attrs }, { busy }) {
    const shown = busy && !attrs.disabled && !hasSpinner(kids);
    return h('button', {
      ...attrs, onclick: onclick ? this.click : undefined, class: classes(attrs.class, shown && 'busy'),
      'aria-busy': busy ? 'true' : undefined, 'aria-disabled': busy ? 'true' : attrs['aria-disabled'],
    }, ...kids, shown ? h('span', { class: 'busy-spin', 'aria-hidden': 'true' }, h('span', { class: 'spinner' })) : null);
  }
}

export function Button({ variant = 'secondary', size = 'm', block = false, type = 'button', icon = null, label = null, class: extra, ...attrs } = {}, ...children) {
  const look = { primary: 'primary', warning: 'danger', magic: 'magic', link: 'link', 'link-warning': 'link danger', 'link-magic': 'link magic', icon: 'icon-only' }[variant];
  if (label) Object.assign(attrs, { 'aria-label': attrs['aria-label'] || label, title: attrs.title || label });
  return h(BusyButton, { type, ...attrs, class: classes(look, size === 's' && 'sm', block && 'big', icon && 'has-icon', extra), kids: [icon ? drawIcon(icon) : null, ...children] });
}

/**
 * Heading({ level, size }, ...children): level is the outline (h2, h3, …); size how big it is drawn, apart from
 * the level: 'l' (27px), 'm' (24px) or 's' (19px).
 */
export function Heading({ level = 2, size, class: extra, ...attrs } = {}, ...children) {
  return h(`h${level}`, { ...attrs, class: classes(size && `heading-${size}`, extra) }, ...children);
}

/** Tag({ colour }, ...children): a short status word. colour: 'grey' (default), 'green', 'yellow', 'red', 'purple' or 'blue'. */
export function Tag({ colour = 'grey', class: extra, ...attrs } = {}, ...children) {
  const tone = { green: 'ok', yellow: 'warn', red: 'bad', purple: 'magic', blue: 'acc' }[colour];
  return h('strong', { ...attrs, class: classes('pill', tone, extra) }, ...children);
}

/**
 * Info({ label }, ...children): an ⓘ that opens a short explanation under it, for the detail most people don't need
 * to read to act. A <details>, so it opens with a click or the keyboard and a screen reader says it's collapsed.
 * label: what the ⓘ is about, said by screen readers and shown as its tooltip ("About the privacy model").
 */
export function Info({ label = 'More about this', class: extra, ...attrs } = {}, ...children) {
  return h('details', { ...attrs, class: classes('info', extra) },
    h('summary', { 'aria-label': label, title: label }, h('span', { 'aria-hidden': 'true' }, 'i')),
    h('div', { class: 'info-body body body-s' }, ...children));
}

/**
 * Section({ id, title, status, open, ontoggle }, ...children): a card that folds to its title and a status Tag, so a
 * long page reads as a list of what's set. open and ontoggle keep it open across re-renders.
 */
export function Section({ id, title, status = null, open = false, ontoggle, class: extra, ...attrs } = {}, ...children) {
  return h('details', { ...attrs, id, open, ontoggle, class: classes('card', 'section', extra) },
    h('summary', {}, h('h2', {}, title), h('span', { class: 'spacer' }), status),
    h('div', { class: 'section-body' }, ...children));
}
