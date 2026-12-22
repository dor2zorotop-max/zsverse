(() => {
  const field = document.activeElement;
  if (!field || !/^(INPUT|TEXTAREA)$/.test(field.tagName) || !field.value.trim()) return null;
  const visible = node => {
    if (!node.getClientRects().length) return false;
    for (let p = node; p; p = p.parentElement) {
      const style = getComputedStyle(p);
      if (p.getAttribute('aria-hidden') === 'true' || style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity || 1) < 0.1) return false;
    }
    return true;
  };
  // Observed public search controls only. Do not click AI, publish or comment buttons.
  const container = field.closest('.textarea-container, .input-box');
  const button = container && [...container.querySelectorAll('.submit-button-wrapper, .search-icon')].find(visible);
  if (!button) return null;
  const rect = button.getBoundingClientRect();
  const hit = document.elementFromPoint?.(rect.x + rect.width / 2, rect.y + rect.height / 2);
  if (hit && !button.contains(hit)) return null;
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, query: field.value.trim() };
})()
