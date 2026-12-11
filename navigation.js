const toggle = document.querySelector('.nav-toggle');
const menu = document.getElementById('institution-menu');
const group = toggle.closest('.nav-group');

function setMenu(open) {
  toggle.setAttribute('aria-expanded', String(open));
  menu.hidden = !open;
}

group.addEventListener('pointerenter', event => {
  if (event.pointerType === 'mouse') setMenu(true);
});
group.addEventListener('pointerleave', event => {
  if (event.pointerType === 'mouse' && !menu.contains(document.activeElement)) setMenu(false);
});
toggle.addEventListener('click', event => setMenu(event.pointerType === 'mouse' || menu.hidden));
document.addEventListener('click', event => {
  if (!group.contains(event.target)) setMenu(false);
});
group.addEventListener('focusout', event => {
  if (!group.contains(event.relatedTarget)) setMenu(false);
});
group.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !menu.hidden) {
    setMenu(false);
    toggle.focus();
  }
  if (event.key === 'ArrowDown' && event.target === toggle) {
    event.preventDefault();
    setMenu(true);
    menu.querySelector('a').focus();
  }
});
