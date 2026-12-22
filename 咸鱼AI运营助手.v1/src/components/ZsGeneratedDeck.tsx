import { useState, type SyntheticEvent } from 'react'
import { Download, ImagePlus, Pencil } from 'lucide-react'
import { PokerImageDeck, type PokerImageItem } from './PokerImageDeck'
import { AiImageReveal } from './AiGenerationState'
import { useSiteLanguage } from '../web/siteLocale'
import { notify } from '../mvp/toast'

export function ZsGeneratedDeck({ items, align, groupLabel }: {
  items: PokerImageItem[]
  align: 'left' | 'right'
  groupLabel: string
}) {
  const { copy } = useSiteLanguage()
  const [index, setIndex] = useState(items.length - 1)
  const [saving, setSaving] = useState(false)
  const item = items[index] ?? items.at(-1)
  if (!item) return null
  const select = (event: SyntheticEvent) => {
    const card = (event.target as HTMLElement).closest('.zv-poker-card')
    if (card?.parentElement) setIndex(Array.from(card.parentElement.children).indexOf(card))
  }
  const save = async () => {
    if (!item.onSaveToLibrary || saving) return
    setSaving(true)
    try {
      await item.onSaveToLibrary()
      notify(copy(['已保存到素材库', 'Saved to library']), 'success')
    } catch {
      notify(copy(['保存到素材库失败', 'Could not save to library']), 'error')
    } finally {
      setSaving(false)
    }
  }
  const download = copy(['下载图片', 'Download image'])
  const library = copy(['保存至素材库', 'Save to library'])
  const edit = copy(['作为参考图', 'Use as reference'])
  return <AiImageReveal>
    <div className="zs-result-deck" onPointerOver={select} onFocus={select}>
      <PokerImageDeck items={items} align={align} groupLabel={groupLabel}/>
      <div className="zs-result-actions">
        <a download={item.name} href={item.src} title={download} aria-label={download}><Download size={17}/></a>
        <button type="button" disabled={saving} onClick={() => void save()} title={library} aria-label={library}><ImagePlus size={17}/></button>
        <button type="button" onClick={item.onUseAsReference} title={edit} aria-label={edit}><Pencil size={17}/></button>
      </div>
    </div>
  </AiImageReveal>
}
