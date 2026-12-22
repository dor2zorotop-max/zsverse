(() => {
  const visible = node => {
    if (!node.getClientRects().length) return false;
    for (let parent = node; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      if (parent.getAttribute('aria-hidden') === 'true' || style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity || 1) < 0.1) return false;
    }
    return true;
  };
  const field = [...document.querySelectorAll('input, textarea')].sort((a,b) => Number(b.id === 'search-input-in-feeds') - Number(a.id === 'search-input-in-feeds')).find(node =>
    visible(node) && (() => { const r=node.getBoundingClientRect(); const hit=document.elementFromPoint?.(r.x+r.width/2,r.y+r.height/2); return !hit || node===hit || node.contains(hit); })() && !node.disabled && !node.readOnly &&
    (node.tagName === 'TEXTAREA' || ['search', 'text', ''].includes(node.type)) &&
    /搜索|search/i.test([node.placeholder, node.getAttribute('aria-label'), node.id].join(' ')));
  if (!field) return false;
  field.focus();
  field.select();
  return document.activeElement === field;
})()
