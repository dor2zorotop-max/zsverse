// Shared by the isolated browser extension and the desktop creator window.
async function fillCreatorDraft(draft, expectedOrigin = location.origin) {
  const routes = {
    'https://creator.xiaohongshu.com': /^\/publish\/publish\/?$/,
    'https://creator.douyin.com': /^\/creator-micro\/content\/(upload|publish|post)\/?$/,
    'https://www.goofish.com': /^\/publish\/?$/,
  }
  const target = location.origin
  const allowed = () => window.top === window && location.origin === target && routes[target]?.test(location.pathname)
  if (target !== expectedOrigin || !allowed()) return null

  const titleSelector = 'input[placeholder*="标题"],textarea[placeholder*="标题"],input[name="title"]'
  const bodySelector = [
    'textarea[placeholder*="描述"]', 'textarea[placeholder*="正文"]', 'textarea[name="description"]',
    'textarea[placeholder*="分享"]', '[contenteditable="true"].ProseMirror',
    '[contenteditable="true"].ql-editor', '[contenteditable="true"][data-placeholder*="描述"]',
    '[contenteditable="true"][data-placeholder*="正文"]', '[contenteditable="true"][role="textbox"]',
  ].join(',')
  const priceSelector = 'input[placeholder*="价格"],input[name="price"],input[placeholder*="售价"]'

  function unique(selector) {
    const matches = Array.from(document.querySelectorAll(selector)).filter(field =>
      !field.disabled && !field.readOnly && field.getClientRects().length && !field.closest('[aria-hidden="true"]'))
    return matches.length === 1 ? matches[0] : null
  }

  function fill(field, text) {
    if (!field || !text || !allowed()) return false
    if (field.isContentEditable) {
      if (field.textContent.trim() || field.querySelector('img,video')) return false
      field.innerText = text
    } else {
      if (field.value || (field.maxLength >= 0 && field.maxLength < text.length)) return false
      const proto = field instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(field, text)
    }
    field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }))
    field.dispatchEvent(new Event('change', { bubbles: true }))
    return true
  }

  function upload() {
    const inputs = Array.from(document.querySelectorAll('input[type="file"]')).filter(input =>
      !input.disabled && /image\/|\.(png|jpg|jpeg|webp)/i.test(input.accept) &&
      (input.multiple || draft.images.length === 1))
    if (inputs.length !== 1 || inputs[0].files.length) return false
    const files = new DataTransfer()
    for (const [index, source] of draft.images.entries()) {
      const header = /^data:image\/(png|jpeg|webp);base64,/.exec(source)
      if (!header) return false
      const bytes = Uint8Array.from(atob(source.slice(header[0].length)), char => char.charCodeAt(0))
      files.items.add(new File([bytes], (index + 1) + '.' + header[1], { type: 'image/' + header[1] }))
    }
    inputs[0].files = files.files
    inputs[0].dispatchEvent(new Event('input', { bubbles: true }))
    inputs[0].dispatchEvent(new Event('change', { bubbles: true }))
    return true
  }

  const required = new Set(['正文'])
  if (draft.title) required.add('标题')
  if (draft.price) required.add('价格')
  if (draft.images.length) required.add('图片')
  const deadline = Date.now() + 30000
  let imagesAttempted = false
  while (allowed() && Date.now() < deadline) {
    if (required.has('图片') && !imagesAttempted) {
      try {
        if (upload()) required.delete('图片')
      } catch {
        imagesAttempted = true
      }
    }
    if (!required.has('图片') || Date.now() > deadline - 2000) {
      if (required.has('标题') && fill(unique(titleSelector), draft.title)) required.delete('标题')
      if (required.has('正文') && fill(unique(bodySelector), draft.text)) required.delete('正文')
      if (required.has('价格') && fill(unique(priceSelector), draft.price)) required.delete('价格')
    }
    if (!required.size) break
    await new Promise(resolve => setTimeout(resolve, 400))
  }
  if (!allowed()) return false
  const note = document.createElement('div')
  note.setAttribute('role', 'status')
  note.style.cssText = 'position:fixed;z-index:2147483647;bottom:24px;left:16px;padding:12px;background:#182434;color:white;border-radius:8px;font-size:14px;pointer-events:none'
  note.textContent = required.size ? '智枢万象 · 请手动核对或补充' + Array.from(required).join('、') :
    '智枢万象 · 请核对图文和上传结果，手动确认发布'
  document.body.append(note)
  setTimeout(() => note.remove(), 12000)
  return !required.size
}
