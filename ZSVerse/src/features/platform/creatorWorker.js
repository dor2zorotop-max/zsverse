const pages = {
  xiaohongshu: 'https://creator.xiaohongshu.com/publish/publish?target=image',
  xianyu: 'https://www.goofish.com/publish',
  douyin: 'https://creator.douyin.com/creator-micro/content/upload',
}

async function openEditor(platform, draft) {
  if (!Object.hasOwn(pages, platform) || !draft?.title || !draft.text ||
      !Array.isArray(draft.images) || draft.images.length > 9) return false
  const url = pages[platform]
  const { id } = await chrome.tabs.create({ url })
  const until = Date.now() + 60000
  while (Date.now() < until) {
    await new Promise(resolve => setTimeout(resolve, 400))
    const tab = await chrome.tabs.get(id)
    if (tab.status !== 'complete' || !tab.url || new URL(tab.url).origin !== new URL(url).origin) continue
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: id },
      func: fillCreatorDraft,
      args: [draft, new URL(url).origin],
    })
    if (result !== null) return result
  }
  return false
}

chrome.runtime.onMessage.addListener(({ platform, draft }, sender, respond) => {
  if (sender.frameId !== 0 || sender.origin !== 'https://zhishuverse.cn') return false
  openEditor(platform, draft).then(respond, () => respond(false))
  return true
})
