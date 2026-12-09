// Draw what a view function returns (Preact elements, from ui/dom.js's h()) into a container on the page, so
// a test can query and click it. draw(view) gives the drawn element (the first, for a list), or null when the
// view draws nothing; draw(view, el) draws again in el's place. drawBox(view) gives the container itself, and
// texts(view) the text of each top-level element, joined by spaces.
import { rerender } from '../../../extension/ui/dom.js';

export function drawBox(view, box = document.body.appendChild(document.createElement('div'))) {
  rerender(box, view);
  return box;
}

export const draw = (view, el) => drawBox(view, el?.parentElement || undefined).firstElementChild;

export const texts = (view) => [...drawBox(view).childNodes].map((n) => n.textContent).join(' ');
