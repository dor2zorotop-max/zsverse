/* oxlint-disable no-unused-vars -- invoked after Rust embeds this function expression */
function detectPublishResult(expectedTitle, expectedDescription, expectedPrice) {
  const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const visible = (element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
  };
  const rawBodyText = String(document.body?.innerText || '');
  const bodyText = normalize(rawBodyText);
  const securityTerms = ['验证码', '安全验证', '滑块', '短信验证', '设备验证', '风险验证', 'captcha'];
  const failureTerms = ['发布失败', '发布未成功', '发布遇到问题', '请完善必填项', '网络异常', '操作失败', '平台限制'];
  const successTerms = ['发布成功', '发布完成', '商品已发布'];
  const securityChallenge = securityTerms.some((term) => bodyText.includes(normalize(term)))
    || Boolean(document.querySelector('iframe[src*="captcha"],[id*="captcha"],[class*="captcha"]'));
  const visibleTexts = (terms) => [...document.querySelectorAll('h1,h2,h3,[role="alert"],[role="status"],.ant-message-notice-content,.ant-result-title')]
    .filter(visible)
    .map((element) => normalize(element.textContent))
    .find((text) => terms.some((term) => text.includes(normalize(term)))) || null;
  const successSignal = visibleTexts(successTerms);
  const failureSignal = visibleTexts(failureTerms);
  const url = new URL(location.href);
  const trustedHost = location.protocol === 'https:' && (location.hostname === 'www.goofish.com' || location.hostname === 'goofish.com');
  const queryItemId = location.pathname === '/item' ? url.searchParams.get('id') : null;
  const pathItemId = location.pathname.match(/^\/(?:item|item2)\/([A-Za-z0-9_-]+)\/?$/)?.[1] || null;
  const itemId = queryItemId || pathItemId;
  const validItemId = Boolean(itemId && /^[A-Za-z0-9_-]+$/.test(itemId));
  const itemLinks = [...document.querySelectorAll('a[href]')].filter(visible).flatMap((element) => {
    try {
      const url = new URL(element.href, location.href);
      const trusted = url.protocol === 'https:' && (url.hostname === 'www.goofish.com' || url.hostname === 'goofish.com');
      const itemPath = /^\/(item|item2)\/[A-Za-z0-9_-]+\/?$/.test(url.pathname) || (url.pathname === '/item' && url.searchParams.has('id'));
      return trusted && itemPath ? [url.href] : [];
    } catch { return []; }
  });
  const currentIsItem = trustedHost && validItemId;
  const sellerControlTexts = [...document.querySelectorAll('button,a,[role="button"],[role="menuitem"],body *')]
    .filter(visible)
    .map((element) => normalize(element.getAttribute('aria-label') || element.textContent))
    .filter((text) => text.length <= 24);
  const sellerControls = sellerControlTexts.some((text) => text === '下架' || text.includes('下架商品'))
    && sellerControlTexts.some((text) => text === '删除' || text.includes('删除商品'));
  const normalizedTitle = normalize(expectedTitle);
  const normalizedDescription = normalize(expectedDescription);
  const titleMatches = normalizedTitle.length > 0
    && (normalize(document.title).includes(normalizedTitle) || bodyText.includes(normalizedTitle));
  const descriptionMatches = normalizedDescription.length > 0 && bodyText.includes(normalizedDescription);
  const expectedPriceNumber = Number(expectedPrice);
  const pagePrices = [...rawBodyText.matchAll(/(?:¥|￥)\s*(\d+(?:\.\d{1,2})?)/g)].map((match) => Number(match[1]));
  const priceMatches = Number.isFinite(expectedPriceNumber)
    && pagePrices.some((value) => Math.abs(value - expectedPriceNumber) < 0.005);
  const visibleImageCount = [...document.images].filter((image) => {
    const rect = image.getBoundingClientRect();
    return visible(image) && image.complete && image.naturalWidth > 0 && rect.width >= 80 && rect.height >= 80;
  }).length;
  const detailLoaded = currentIsItem && document.readyState !== 'loading' && visibleImageCount > 0;
  const publishSource = normalize(url.searchParams.get('spm')).includes('publish');
  const snapshotMatches = descriptionMatches && priceMatches && detailLoaded;
  const reliableItemEvidence = currentIsItem && snapshotMatches && (sellerControls || publishSource);
  const state = securityChallenge ? 'security_verification_required'
    : failureSignal ? 'failure'
      : (successSignal && (currentIsItem || itemLinks.length === 1)) || reliableItemEvidence ? 'success'
        : 'ambiguous';
  return {
    state,
    pageUrl: location.href,
    publishedUrl: state === 'success' ? (currentIsItem ? location.href : itemLinks[0]) : null,
    signal: securityChallenge ? 'security_verification'
      : failureSignal
        ? 'platform_failure'
        : sellerControls && reliableItemEvidence
          ? 'seller_item_snapshot_match'
          : reliableItemEvidence
            ? 'published_item_snapshot_match'
            : successSignal
              ? 'platform_success'
              : null,
    securityChallenge,
    trustedItemPage: currentIsItem,
    detailLoaded,
    snapshotMatches,
    titleMatches,
    descriptionMatches,
    priceMatches,
    sellerControls,
    publishSource,
  };
}
