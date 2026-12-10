// The building blocks every Power Loader page draws with, so a paragraph, a button or a heading looks and behaves
// the same everywhere. Each takes its options and attributes in one object, then its children, as h() does.
// Text is 19px (GOV.UK's body size). A smaller size is for the few things that are labels, not reading: tags,
// counts and code.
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
export function Button({ variant = 'secondary', size = 'm', block = false, type = 'button', icon = null, label = null, class: extra, ...attrs } = {}, ...children) {
  const look = { primary: 'primary', warning: 'danger', magic: 'magic', link: 'link', 'link-warning': 'link danger', 'link-magic': 'link magic', icon: 'icon-only' }[variant];
  if (label) Object.assign(attrs, { 'aria-label': attrs['aria-label'] || label, title: attrs.title || label });
  return h('button', { type, ...attrs, class: classes(look, size === 's' && 'sm', block && 'big', icon && 'has-icon', extra) }, icon ? drawIcon(icon) : null, ...children);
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
