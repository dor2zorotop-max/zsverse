// Only accept an explicit user action in the official ZSVerse workspace.
document.documentElement.dataset.zsverseCreator = '1'
let expires = 0
document.addEventListener('click', event => {
  if (event.isTrusted && event.target.closest('[data-zsverse-prefill]')) expires = Date.now() + 15000
}, true)
window.addEventListener('message', async event => {
  if (event.source !== window || event.origin !== location.origin || event.data?.type !== 'zsverse:prefill') return
  if (Date.now() > expires) return
  expires = 0
  const { id, platform, draft } = event.data
  let result = false
  try {
    result = await chrome.runtime.sendMessage({ platform, draft })
  } catch {
    result = false
  } finally {
    window.postMessage({ type: 'zsverse:result', id, result }, location.origin)
  }
})
