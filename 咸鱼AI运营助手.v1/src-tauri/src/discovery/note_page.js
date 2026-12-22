(() => {
  const visible = n => {
    if (!n?.getClientRects().length) return false;
    for (let p=n;p;p=p.parentElement) { const s=getComputedStyle(p); if(p.getAttribute('aria-hidden')==='true'||s.visibility==='hidden'||s.display==='none'||Number(s.opacity||1)<0.1) return false; }
    return true;
  };
  const text = document.body?.innerText || '';
  if (/安全验证|请完成验证|拖动滑块|访问频次异常/.test(text)) return {state:'verification_required'};
  const login = [...document.querySelectorAll('.login-container,.login-modal,[role="dialog"]')].filter(visible).map(n => n.innerText).join('\n');
  if (/扫码登录|手机号登录|登录后查看/.test(login)) return {state:'auth_required'};
  if (/无权访问|权限不足/.test(text)) return {state:'permission_insufficient'};
  const container = [...document.querySelectorAll('.note-detail-mask .note-container,.note-container,[data-testid="note-detail"]')].find(visible);
  if (!container && /扫码登录|手机号登录|登录后查看/.test(text)) return {state:'auth_required'};
  if (!container) return {state:'unreadable',url:location.href};
  const first = selector => [...container.querySelectorAll(selector)].find(visible);
  const title = first('#detail-title,.title,[data-testid="note-title"]')?.innerText?.trim() || '';
  const body = first('#detail-desc,.note-text,[data-testid="note-body"]')?.innerText?.trim() || '';
  const date = first('.date,.publish-time,time');
  const tags = [...container.querySelectorAll('#detail-desc .tag,.note-text .tag,[data-testid="note-tag"]')].filter(visible).map(n => n.innerText.trim()).filter(Boolean);
  return {state:'visible',url:location.href,title:title.slice(0,500),body:body.slice(0,30000),tags:tags.slice(0,50),publishedLabel:date?.innerText?.trim() || null};
})()
