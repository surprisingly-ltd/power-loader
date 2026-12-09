// Tabs with panels: role=tab with aria-controls and aria-selected, roving tabindex, and arrow,
// Home and End keys. Panels are role=tabpanel, labelled by their tab.
import { h } from './dom.js';
import { Button } from './components.js';

/**
 * tabList({ id, label, tabs: [{ key, label, badge? }], selected, onSelect, className }) → the tablist element.
 * className 'seg' draws it as a segmented control instead of tabs.
 * Panels must be rendered with tabPanel(id, key) so the ids line up.
 */
export function tabList({ id, label, tabs, selected, onSelect, className = 'tabs' }) {
  // With none of them selected (the panel showing is another control's), the first takes Tab.
  const focusable = tabs.some((t) => t.key === selected) ? selected : tabs[0]?.key;
  const buttons = tabs.map((t) => Button({
    role: 'tab', id: `${id}-tab-${t.key}`, 'data-key': `${id}-tab-${t.key}`, 'aria-controls': `${id}-panel-${t.key}`,
    'aria-selected': String(t.key === selected), tabindex: t.key === focusable ? '0' : '-1',
    onclick: () => onSelect(t.key),
  }, t.label, t.badge ? h('span', { class: 'badge' }, t.badge) : null));
  const onkeydown = (e) => {
    const all = [...e.currentTarget.querySelectorAll(':scope > [role="tab"]')];
    const i = all.indexOf(document.activeElement);
    if (i < 0) return;
    const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: all.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    const n = (next + all.length) % all.length;
    all[n].focus();
    onSelect(tabs[n].key);
  };
  return h('div', { class: className, role: 'tablist', 'aria-label': label, onkeydown }, buttons);
}

export function tabPanel(id, key, ...children) {
  return h('section', { role: 'tabpanel', id: `${id}-panel-${key}`, 'aria-labelledby': `${id}-tab-${key}`, tabindex: '0' }, ...children);
}
