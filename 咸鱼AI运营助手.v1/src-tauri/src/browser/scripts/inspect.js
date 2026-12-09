(() => {
  const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const includesAny = (value, names) => names.some((name) => normalize(value).includes(normalize(name)));
  const visible = (element) => {
    const style = window.getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return style.visibility !== 'hidden' && style.display !== 'none' && rect.width > 0 && rect.height > 0;
  };
  const nameOf = (element) => element.getAttribute('aria-label') || element.getAttribute('placeholder') || element.getAttribute('name') || element.textContent || '';
  const labelControl = (names, selector, requireVisibleControl = true) => {
    for (const label of document.querySelectorAll('label')) {
      if (!visible(label) || !includesAny(label.textContent, names)) continue;
      const target = label.htmlFor ? document.getElementById(label.htmlFor) : null;
      const control = target?.matches(selector) ? target : label.closest('.ant-form-item')?.querySelector(selector) || label.querySelector(selector);
      if (control && (!requireVisibleControl || visible(control))) return { label, control };
    }
    return null;
  };
  const detectField = (names, selector) => {
    const associated = labelControl(names, selector);
    if (associated) return { detected: true, selectorType: 'form_item_label', accessibleName: normalize(associated.label.textContent).slice(0, 80) };
    for (const element of document.querySelectorAll(selector)) {
      if (visible(element) && includesAny(nameOf(element), names)) {
        const selectorType = element.getAttribute('aria-label') ? 'aria_label' : element.getAttribute('placeholder') ? 'placeholder' : 'name';
        return { detected: true, selectorType, accessibleName: normalize(nameOf(element)).slice(0, 80) };
      }
    }
    return { detected: false, selectorType: null, accessibleName: null };
  };
  const titleField = detectField(['标题', '商品标题', 'title'], 'input');
  const descriptionField = detectField(['宝贝描述', '商品描述', 'description'], 'textarea,[contenteditable="true"]');
  const priceField = detectField(['价格', '售价', 'price'], 'input[type="text"],input[type="number"]');
  const imageAssociation = labelControl(['宝贝图片', '商品图片', '图片上传'], 'input[type="file"]', false);
  const imageInput = imageAssociation?.control || [...document.querySelectorAll('input[type="file"]')].find((element) => !element.accept || element.accept.includes('image'));
  const imageUpload = imageInput ? { detected: true, selectorType: imageAssociation ? 'form_item_label' : 'input_type', accessibleName: imageAssociation ? normalize(imageAssociation.label.textContent).slice(0, 80) : 'image upload' } : { detected: false, selectorType: null, accessibleName: null };
  const finalButton = [...document.querySelectorAll('button,[role="button"],input[type="submit"]')].find((element) => visible(element) && ['发布', '确认发布', '立即发布', '发布商品', 'publish'].includes(normalize(nameOf(element))));
  const finalSubmit = finalButton ? { detected: true, selectorType: 'accessible_name', accessibleName: normalize(nameOf(finalButton)).slice(0, 80) } : { detected: false, selectorType: null, accessibleName: null };
  const bodyText = document.body?.innerText || '';
  const securityChallenge = includesAny(bodyText, ['验证码', '安全验证', '滑块', '短信验证', '设备验证', '风控', 'captcha']) || Boolean(document.querySelector('iframe[src*="captcha"],[id*="captcha"],[class*="captcha"]'));
  const fingerprint = {
    pathMatches: location.hostname.endsWith('goofish.com') && location.pathname === '/publish',
    imageSignal: Boolean(imageAssociation && imageInput),
    descriptionSignal: descriptionField.detected,
    priceSignal: priceField.detected,
    finalSubmitSignal: finalSubmit.detected,
  };
  fingerprint.matched = Object.values(fingerprint).every(Boolean);
  const legacyForm = titleField.detected && descriptionField.detected && priceField.detected && imageUpload.detected;
  const hasForm = fingerprint.matched || legacyForm;
  const structureChanged = fingerprint.pathMatches && !securityChallenge && !fingerprint.matched;
  const loginPage = Boolean(document.querySelector('input[type="password"]')) || (includesAny(bodyText, ['登录', '扫码登录', '短信登录', 'login']) && !hasForm);
  const success = includesAny(bodyText, ['发布成功', '发布完成', '商品已发布']);
  const networkError = location.protocol === 'chrome-error:' || document.documentElement.getAttribute('class') === 'neterror';
  const visibleGoofishPath = (path) => [...document.querySelectorAll('a[href]')].some((element) => {
    if (!visible(element)) return false;
    try {
      const url = new URL(element.href, location.href);
      return url.hostname.endsWith('goofish.com') && url.pathname === path;
    } catch { return false; }
  });
  const authenticatedNavigation = visibleGoofishPath('/publish') && visibleGoofishPath('/im');
  const pageState = securityChallenge ? 'security_verification' : success ? 'publish_success' : hasForm ? 'publish_form' : loginPage ? 'login' : networkError ? 'network_error' : structureChanged ? 'unsupported' : location.hostname.endsWith('goofish.com') ? 'home' : 'unsupported';
  const loginState = securityChallenge ? 'security_verification_required' : loginPage ? 'login_required' : hasForm || success || authenticatedNavigation ? 'logged_in' : 'unknown';
  return { adapterVersion: 'xianyu-web.v1', pageState, loginState, url: location.href, title: document.title, titleField, descriptionField, priceField, imageUpload, finalSubmit, fingerprint, structureChanged, securityChallenge };
})()
