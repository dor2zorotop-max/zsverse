(() => {
  const card = [...document.querySelectorAll('section.note-item, article, table tbody tr, [role="row"]')].find(n => n.getClientRects().length);
  let container = card?.parentElement;
  while (container && !(container.scrollHeight > container.clientHeight + 8 && /auto|scroll/.test(getComputedStyle(container).overflowY))) container = container.parentElement;
  container ||= document.scrollingElement;
  if (!container) return false;
  const before = container.scrollTop;
  container.scrollTop += Math.max(240, container.clientHeight * .8);
  return container.scrollTop > before;
})()
