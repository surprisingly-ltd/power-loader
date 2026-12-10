// Icons for buttons: simple line drawings on a 24px grid, drawn here (no icon library). An icon is never the only
// way something is said: it sits beside a word, or, alone, its button has an aria-label and a title. The drawing
// itself is hidden from screen readers.
import { h } from './dom.js';

// Each icon: SVG path data, stroked in the text colour. Filled icons (fill: true) are marked.
const PATHS = {
  eye: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  'eye-off': 'M3 3l18 18 M10.6 5.1A10.8 10.8 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3 3.9 M6.6 6.6C3.7 8.4 2 12 2 12s3.6 7 10 7c1.9 0 3.6-.6 5-1.5 M9.9 9.9a3 3 0 0 0 4.2 4.2',
  edit: 'M4 20h4L19 9l-4-4L4 16v4Z M13.5 6.5l4 4',
  play: 'M7 4.5v15l12-7.5-12-7.5Z',
  plus: 'M12 5v14 M5 12h14',
  trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 11v6 M14 11v6',
  copy: 'M9 9h11v11H9z M5 15H4V4h11v1',
  download: 'M12 4v11 M7 10l5 5 5-5 M4 20h16',
  upload: 'M12 16V5 M7 10l5-5 5 5 M4 20h16',
  external: 'M14 4h6v6 M20 4l-9 9 M18 14v6H4V6h6',
  close: 'M6 6l12 12 M18 6L6 18',
  check: 'M4 12.5l5 5L20 6.5',
  back: 'M19 12H5 M11 6l-6 6 6 6',
  undo: 'M9 14L4 9l5-5 M4 9h11a5 5 0 0 1 0 10h-3',
  refresh: 'M20 11a8 8 0 0 0-14.3-4.9L4 8 M4 4v4h4 M4 13a8 8 0 0 0 14.3 4.9L20 16 M20 20v-4h-4',
  stop: 'M7 7h10v10H7z',
  clip: 'M8 13.5l5.5-5.5a2.5 2.5 0 1 1 3.5 3.5L10 18.5a4 4 0 0 1-5.7-5.7L11 6',
  search: 'M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13Z M15.5 15.5L20 20',
  file: 'M6 3h8l4 4v14H6z M14 3v4h4 M9 12h6 M9 16h6',
  send: 'M4 12l16-8-6 16-2.5-6.5L4 12Z M11.5 13.5L20 4',
  privacy: 'M12 2.5L4.5 5.5v6c0 4.8 3.2 8.8 7.5 10 4.3-1.2 7.5-5.2 7.5-10v-6L12 2.5Z',
  settings: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z M19.4 13.5l1.6 1.2-2 3.4-1.9-.8a7.3 7.3 0 0 1-1.9 1.1L15 20.5h-4l-.3-2.1a7.3 7.3 0 0 1-1.9-1.1l-1.9.8-2-3.4 1.6-1.2a7.4 7.4 0 0 1 0-3l-1.6-1.2 2-3.4 1.9.8a7.3 7.3 0 0 1 1.9-1.1L11 3.5h4l.3 2.1a7.3 7.3 0 0 1 1.9 1.1l1.9-.8 2 3.4-1.6 1.2a7.4 7.4 0 0 1 0 3Z',
  expand: 'M14 4h6v6 M20 4l-6 6 M10 20H4v-6 M4 20l6-6',
};

/** icon(name): the drawing, hidden from screen readers. Size follows the text (1.1em). */
export function icon(name) {
  const d = PATHS[name];
  if (!d) throw new Error(`icon(): no icon ${name}`);
  return h('svg', { class: 'icon', viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' },
    h('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
}

export const ICONS = Object.keys(PATHS);
