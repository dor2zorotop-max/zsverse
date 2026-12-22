(() => {
  const visible = node => {
    if (!node.getClientRects().length) return false;
    for (let parent = node; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      if (parent.getAttribute('aria-hidden') === 'true' || style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity || 1) < 0.1) return false;
    }
    return true;
  };
  const text = document.body?.innerText || '';
  const cards = [...document.querySelectorAll('section.note-item, article, table tbody tr, [role="row"]')].filter(visible);
  const dialog = [...document.querySelectorAll('[role="dialog"], .login-container, .login-modal')].filter(visible).map(n => n.innerText).join('\n');
  const searchLoginRequired = [...document.querySelectorAll('input, textarea')].some(n => visible(n) && /登录探索更多内容|登录后搜索/.test(n.placeholder || ''));
  const visibleSearch = [...document.querySelectorAll('input, textarea')].some(n => visible(n) && !n.disabled && /search|搜索/i.test([n.id, n.placeholder, n.getAttribute('aria-label')].join(' ')));
  const visibleLoginButton = [...document.querySelectorAll('button, a, [role="button"]')].some(n => visible(n) && /^登录$/.test((n.textContent || '').trim()));
  if (/安全验证|请完成验证|拖动滑块|访问频次异常/.test(text)) return { state: 'verification_required', rows: [] };
  if (searchLoginRequired || (visibleLoginButton && !visibleSearch) || /扫码登录|手机号登录|登录后查看/.test(dialog) || (!cards.length && /扫码登录|手机号登录|登录后查看/.test(text))) return { state: 'auth_required', rows: [] };
  if (/无权访问|权限不足/.test(text)) return { state: 'permission_insufficient', rows: [] };
  const metric = value => {
    const match = (value || '').trim().match(/^(\d+(?:\.\d+)?)\s*(万|千|w|k)?$/i);
    if (!match) return null;
    return Math.round(Number(match[1]) * ({ 万: 10000, 千: 1000, w: 10000, k: 1000 }[(match[2] || '').toLowerCase()] || 1));
  };
  const rows = cards.map(card => {
    const links = [...card.querySelectorAll('a[href]')].filter(visible);
    const link = links.find(a => /\/(explore|search_result)\/[a-zA-Z0-9]+/.test(new URL(a.href).pathname))
      || links.find(a => /\/item(?:\/|\?)/.test(a.href));
    const title = card.querySelector('.title, h2, h3, [data-testid="note-title"]');
    const dateNodes = [...card.querySelectorAll('time, .publish-time, .publish-date, .date, .time, [data-testid="publish-time"]')].filter(visible);
    const datePattern = /(?:\d{4}[-年]\d{1,2}[-月]\d{1,2}日?|\d{1,2}月\d{1,2}日|\d{1,2}-\d{1,2}|\d+\s*(?:分钟|小时|天)前|今天|昨天|\d{1,2}月发布)/;
    const date = dateNodes.find(n => n.getAttribute('datetime') || datePattern.test(n.textContent || ''));
    // Only date-labelled metadata; never infer a date from the post's title/body.
    const metadata = [...card.querySelectorAll('.footer, .author-wrapper, .publish-info')].filter(visible);
    const publishedLabel = date?.textContent?.trim() || metadata.map(n => (n.innerText || '').match(datePattern)?.[0]).find(Boolean) || null;
    const summary = [...card.querySelectorAll('.note-desc, .description, [data-testid="note-summary"]')].find(visible);
    const body = [...card.querySelectorAll('[data-testid="note-body"], .note-content')].find(visible);
    const like = [...card.querySelectorAll('.like-wrapper .count, [aria-label="点赞数"]')].find(visible);
    const save = [...card.querySelectorAll('.collect-wrapper .count, [aria-label="收藏数"]')].find(visible);
    const comment = [...card.querySelectorAll('.comment-wrapper .count, [aria-label="评论数"]')].find(visible);
    return { title: (title?.innerText || link?.innerText || '').trim().slice(0,500), summary: (summary?.innerText || '').trim().slice(0,1500), rawBody: body?.innerText?.trim() || null, url: link?.href || null,
      source: location.hostname, platform: location.hostname.includes('goofish') ? 'xianyu' : 'xiaohongshu',
      publishedAt: date?.getAttribute('datetime') || null, publishedLabel,
      retrievedAt: new Date().toISOString(), metrics: { views:null, likes:metric(like?.textContent), comments:metric(comment?.textContent), saves:metric(save?.textContent) } };
  }).filter(row => row.title && row.url);
  const noResults = /没有找到相关|暂无搜索结果|没有相关结果|没有找到你想要/.test(text);
  return { cardCount: cards.length, state: rows.length ? 'results' : noResults ? 'empty' : 'loading', rows };
})()
