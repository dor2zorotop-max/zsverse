(() => {
  const escapeHtml = (value) => String(value || '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
  const safeText = (value) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const attributes = ['id', 'class', 'type', 'accept', 'role', 'aria-label', 'placeholder', 'name', 'for', 'contenteditable', 'maxlength'];
  const formTerms = ['标题', '描述', '价格', '售价', '图片', '上传', '分类', '成色', '发货', '库存', '标签', '规格', '发布', '确认', 'title', 'description', 'price', 'image', 'upload', 'category', 'delivery', 'publish'];
  const relevantText = (value) => {
    const normalized = safeText(value).toLowerCase();
    return formTerms.some((term) => normalized.includes(term.toLowerCase()));
  };
  const controls = [...document.querySelectorAll('input,textarea,[contenteditable="true"],label,button,[role="button"]')]
    .filter((element) => {
      if (element.matches('input,textarea,[contenteditable="true"]')) return true;
      return relevantText(element.getAttribute('aria-label')) || relevantText(element.textContent);
    })
    .slice(0, 200)
    .map((element) => {
      const tag = element.tagName.toLowerCase();
      const values = attributes.flatMap((name) => {
        const value = element.getAttribute(name);
        return value === null ? [] : [`${name}="${escapeHtml(safeText(value))}"`];
      });
      for (const attribute of element.attributes) {
        if (attribute.name.startsWith('data-') && !/token|account|user|nick|phone/i.test(attribute.name)) {
          values.push(`${attribute.name}="${escapeHtml(safeText(attribute.value))}"`);
        }
      }
      const text = element.matches('label,button,[role="button"]') && relevantText(element.textContent)
        ? escapeHtml(safeText(element.textContent))
        : '';
      const parents = [];
      let parent = element.parentElement;
      for (let depth = 0; parent && depth < 3; depth += 1, parent = parent.parentElement) {
        const id = safeText(parent.id);
        const className = safeText(parent.className);
        parents.push(`${parent.tagName.toLowerCase()}${id ? `#${id}` : ''}${className ? `.${className.replace(/\s+/g, '.')}` : ''}`);
      }
      values.push(`data-parent-path="${escapeHtml(parents.join(' > '))}"`);
      return `<${tag}${values.length ? ` ${values.join(' ')}` : ''}>${text}</${tag}>`;
    });
  return `<!doctype html>\n<html><head><meta charset="utf-8"><title>Sanitized publish form inventory</title></head><body data-url-path="${escapeHtml(location.pathname)}">${controls.join('\n')}</body></html>`;
})()
