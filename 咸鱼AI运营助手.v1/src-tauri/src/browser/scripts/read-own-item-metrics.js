(() => {
  const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();
  const bodyText = normalize(document.body?.innerText);
  const securityTerms = ['验证码', '安全验证', '设备验证', '滑块验证'];
  const unavailableTerms = ['商品不存在', '宝贝不存在', '商品已删除', '页面不存在'];
  const hasTerm = (terms) => terms.some((term) => bodyText.includes(term));
  const securityChallenge = hasTerm(securityTerms)
    || Boolean(document.querySelector("iframe[src*='captcha'], [id*='captcha'], [class*='captcha']"));
  const pageUnavailable = hasTerm(unavailableTerms);
  const parsed = new URL(location.href);
  const rawItemId = parsed.searchParams.get('id') || '';
  const itemId = /^\d+$/.test(rawItemId) ? rawItemId : null;
  const trustedItemPage = parsed.protocol === 'https:'
    && ['www.goofish.com', 'goofish.com'].includes(parsed.hostname)
    && parsed.pathname === '/item'
    && Boolean(itemId);
  const sellerControls = bodyText.includes('下架') && bodyText.includes('删除');

  let views = null;
  let viewsSignal = null;
  const patterns = [
    /(?:^|\s)浏览(?:量)?\s*([0-9][0-9,]*)\b/,
    /(?:^|\s)([0-9][0-9,]*)\s*(?:次)?浏览\b/,
  ];
  for (const pattern of patterns) {
    const match = bodyText.match(pattern);
    if (!match) continue;
    const parsedCount = Number(match[1].replace(/,/g, ''));
    if (Number.isSafeInteger(parsedCount) && parsedCount >= 0) {
      views = parsedCount;
      viewsSignal = 'visible_text_views';
      break;
    }
  }

  let listingStatus = 'unknown';
  if (pageUnavailable) listingStatus = 'deleted';
  else if (bodyText.includes('已下架')) listingStatus = 'delisted';
  else if (bodyText.includes('已卖出') || bodyText.includes('交易成功')) listingStatus = 'sold';
  else if (sellerControls) listingStatus = 'active';

  return {
    pageUrl: location.href,
    itemId,
    trustedItemPage,
    ownItemPage: trustedItemPage && sellerControls && !securityChallenge,
    sellerControls,
    securityChallenge,
    pageUnavailable,
    listingStatus,
    views,
    viewsSignal,
  };
})()
