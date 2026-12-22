(() => {
  const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const includesAny = (value, names) => names.some((name) => normalize(value).includes(normalize(name)));
  const labelControl = (names, selector) => {
    for (const label of document.querySelectorAll('label')) {
      if (!includesAny(label.textContent, names)) continue;
      const target = label.htmlFor ? document.getElementById(label.htmlFor) : null;
      const control = target?.matches(selector) ? target : label.closest('.ant-form-item')?.querySelector(selector) || label.querySelector(selector);
      if (control) return control;
    }
    return null;
  };
  document.querySelectorAll('[data-xianyu-ai-field]').forEach((element) => element.removeAttribute('data-xianyu-ai-field'));
  const fields = {
    title: labelControl(['标题', '商品标题'], 'input'),
    description: labelControl(['宝贝描述', '商品描述'], 'textarea,[contenteditable="true"]'),
    price: labelControl(['价格', '售价'], 'input[type="text"],input[type="number"]'),
    images: labelControl(['宝贝图片', '商品图片', '图片上传'], 'input[type="file"]'),
  };
  for (const [name, element] of Object.entries(fields)) {
    if (element) element.setAttribute('data-xianyu-ai-field', name);
  }
  const finalSubmitDetected = [...document.querySelectorAll('button,[role="button"],input[type="submit"]')].some((element) => ['发布', '确认发布', '立即发布', '发布商品', 'publish'].includes(normalize(element.getAttribute('aria-label') || element.value || element.textContent)));
  return {
    ready: Boolean(fields.description && fields.price && fields.images && finalSubmitDetected),
    titleSupported: Boolean(fields.title),
  };
})()
