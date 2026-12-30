/* eslint-disable no-unused-expressions */
(expectedTitle, expectedDescription, expectedPrice, expectedImages) => {
  const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const normalizeWhitespace = (value) => String(value || '').replace(/\s+/g, ' ').trim();
  const field = (name) => document.querySelector(`[data-xianyu-ai-field="${name}"]`);
  const valueOf = (element) => element?.isContentEditable ? element.textContent : element?.value;
  const bodyText = document.body?.innerText || '';
  const securityTerms = ['验证码', '安全验证', '滑块', '短信验证', '设备验证', '风控', 'captcha'];
  const securityChallenge = securityTerms.some((term) => bodyText.toLowerCase().includes(term.toLowerCase())) || Boolean(document.querySelector('iframe[src*="captcha"],[id*="captcha"],[class*="captcha"]'));
  const finalSubmitDetected = [...document.querySelectorAll('button,[role="button"],input[type="submit"]')].some((element) => ['发布', '确认发布', '立即发布', '发布商品', 'publish'].includes(normalize(element.getAttribute('aria-label') || element.value || element.textContent)));
  const titleSupported = Boolean(field('title'));
  const selectedFiles = field('images')?.files?.length || 0;
  const imageContainer = field('images')?.closest('.ant-form-item') || field('images')?.parentElement;
  const previewItems = imageContainer ? [...imageContainer.querySelectorAll('.ant-upload-list-item, [class*="upload-item"]')].filter((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return element.querySelector('img') && style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
  }) : [];
  const uploading = previewItems.some((element) => element.className.includes('uploading') || element.querySelector('[class*="progress"]'));
  const imagePreviewCount = previewItems.length;
  return {
    titleSupported,
    titleMatches: titleSupported && valueOf(field('title')) === expectedTitle,
    descriptionMatches: field('description')?.isContentEditable
      ? normalizeWhitespace(field('description').innerText) === normalizeWhitespace(expectedDescription)
      : valueOf(field('description')) === expectedDescription,
    priceMatches: Number.isFinite(Number(valueOf(field('price'))))
      && Number(valueOf(field('price'))) === Number(expectedPrice),
    imagesUploaded: selectedFiles,
    imagePreviewCount,
    imagePreviewDetected: expectedImages === 0 || (imagePreviewCount === expectedImages && !uploading),
    securityChallengeAbsent: !securityChallenge,
    finalSubmitDetected,
    finalSubmitClickCount: 0,
    manualFields: [...(!titleSupported ? ['title'] : []), 'category', 'delivery'],
  };
}
