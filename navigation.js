const groups = [...document.querySelectorAll('.navigation .nav-group')].map(root => ({
  root, trigger: root.querySelector('.nav-toggle'), list: root.querySelector('.nav-menu')
}));

function openOnly(current) {
  for (const group of groups) {
    const visible = group === current;
    group.trigger.setAttribute('aria-expanded', String(visible));
    group.list.hidden = !visible;
  }
}

for (const group of groups) {
  const {root, trigger, list} = group;
  root.addEventListener('pointerenter', event => {
    if (event.pointerType === 'mouse') openOnly(group);
  });
  root.addEventListener('pointerleave', event => {
    if (event.pointerType === 'mouse' && !list.contains(document.activeElement)) openOnly(null);
  });
  trigger.addEventListener('click', event => {
    openOnly(event.pointerType === 'mouse' || list.hidden ? group : null);
  });
  root.addEventListener('focusout', event => {
    if (event.relatedTarget && !root.contains(event.relatedTarget) && !list.hidden) openOnly(null);
  });
  list.addEventListener('click', event => {
    if (event.target.closest('a')) openOnly(null);
  });
  root.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !list.hidden) {
      event.preventDefault();
      openOnly(null);
      trigger.focus();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    openOnly(group);
    const items = [...list.querySelectorAll('a')];
    const position = items.indexOf(document.activeElement);
    const last = items.length - 1;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? last :
      event.key === 'ArrowDown' ? (position + 1) % items.length : (position <= 0 ? last : position - 1);
    items[next].focus();
  });
}

function closeOutside(event) {
  if (!event.target.closest('.navigation .nav-group')) openOnly(null);
}
document.addEventListener('pointerdown', closeOutside);
document.addEventListener('click', closeOutside);
document.addEventListener('focusin', closeOutside);
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') openOnly(null);
});
window.addEventListener('pageshow', () => openOnly(null));
