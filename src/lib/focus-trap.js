/**
 * focus-trap.js: keep the keyboard inside an open sheet or dialog.
 *
 * Attach to the panel (not the backdrop):  <div role="dialog" use:trapFocus>
 * It takes focus when it opens, unless a field inside already has it, Tab goes
 * round inside it, and focus goes back to the button that opened it. Never
 * back to a text field: on a phone that would bring the keyboard up again.
 */
const CONTROLS = 'a[href], button, input, select, textarea, [tabindex]';
const TYPED = 'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="button"]), textarea';

function stops(node) {
  return [...node.querySelectorAll(CONTROLS)]
    .filter(el => !el.disabled && el.tabIndex >= 0 && el.getClientRects().length > 0);
}

export function trapFocus(node) {
  const before = document.activeElement;
  node.setAttribute('data-focus-trap', '');
  if (!node.hasAttribute('tabindex')) node.setAttribute('tabindex', '-1');

  const frame = requestAnimationFrame(() => {
    if (!node.contains(document.activeElement)) node.focus({ preventScroll: true });
  });

  function onKeydown(e) {
    if (e.key !== 'Tab' || e.defaultPrevented) return;
    const list = stops(node);
    if (!list.length) { e.preventDefault(); return; }
    const at = document.activeElement;
    const first = list[0], last = list[list.length - 1];
    if (e.shiftKey && (at === first || at === node)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
  }
  node.addEventListener('keydown', onKeydown);

  return {
    destroy() {
      cancelAnimationFrame(frame);
      node.removeEventListener('keydown', onKeydown);
      const at = document.activeElement;
      const loose = !at || at === document.body || node.contains(at);
      if (loose && before?.isConnected && before !== document.body && !before.matches(TYPED)) {
        before.focus({ preventScroll: true });
      }
    },
  };
}
