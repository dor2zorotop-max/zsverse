import { Button } from '../../components/GlassControls'
import { PlatformIcon } from '../../components/PlatformIcon'
import { label as uiLabel, useSiteLanguage } from '../../web/siteLocale'
import { useEffect, useRef, useState, type ComponentType } from 'react'
import { ArrowDown, ArrowUp, ClipboardCopy, Download, ExternalLink, Settings, Share2 } from 'lucide-react'
import { copyTransfer, prepareTransfer, type PublishTransfer } from './publishTransfer'
import { downloadCreatorExtension, prefillCreator } from './creatorHandoff'
import './publish.css'
import { Alert, Checkbox, Empty, Tag } from 'antd'
import { mvpApi, type Draft } from '../../mvp/api'
import { libraryApi, type LibraryImage } from '../../mvp/libraryApi'
import { libraryImage } from '../../mvp/imageWorkflow'
import ImageThumbnail from '../../mvp/ImageThumbnail'
import ImageImport from '../../mvp/ImageImport'
import Analysis from './Analysis'
import { platformRequest, publishLabels, platformLabel, date, type PublishRecord, type Platform } from './api'
import { platformBlockMessage, usePlatformAccess } from './PlatformConnections'
import { useAction, Pager } from './shared'

const nextStates: Record<string, string[]> = {
  draft: ['review', 'manual'],
  review: ['ready', 'draft', 'manual'],
  ready: ['publishing', 'manual', 'review'],
  publishing: ['published', 'failed', 'manual'],
  failed: ['review', 'ready'],
  manual: ['review', 'ready'],
  published: [],
}

export type PublishStorage = {
  drafts: Pick<typeof mvpApi, 'list' | 'save'>
  images: Pick<typeof libraryApi, 'images' | 'link' | 'preview' | 'exportPackage' | 'openFolder' | 'openPlatform'>
  Thumbnail: ComponentType<{ image: LibraryImage }>
  Import: ComponentType<{ onImported: (items: LibraryImage[]) => void }>
}

const desktopStorage: PublishStorage = {
  drafts: mvpApi,
  images: libraryApi,
  Thumbnail: ImageThumbnail,
  Import: ImageImport,
}

export default function PublishCenter({
  storage = desktopStorage,
  initialPlatform = 'xiaohongshu',
  onOpenSettings,
}: {
  storage?: PublishStorage
  initialPlatform?: Platform
  onOpenSettings?: () => void
}) {
  const { drafts: mvpApi, images: libraryApi, Thumbnail, Import } = storage
  const platformAccess = usePlatformAccess()
  const { copy } = useSiteLanguage()
  const a = useAction()
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [draft, setDraft] = useState<Draft | null>(null)
  const [platform, setPlatform] = useState<Platform>(initialPlatform)
  const [fields, setFields] = useState({ category: '', price: '', specifications: '', keywords: '' })
  const [images, setImages] = useState<LibraryImage[]>([])
  const [chosen, setChosen] = useState<string[]>([])
  const [sizes, setSizes] = useState<Record<string, string>>({})
  const [records, setRecords] = useState<PublishRecord[]>([])
  const [page, setPage] = useState(0)
  const [record, setRecord] = useState<PublishRecord | null>(null)
  const [bundle, setBundle] = useState<Awaited<ReturnType<typeof libraryApi.exportPackage>> | null>(null)
  const [checked, setChecked] = useState(false)
  const [transfer, setTransfer] = useState<PublishTransfer | null>(null)
  const [url, setUrl] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const key = useRef(crypto.randomUUID())

  const targetAccess = platformAccess.getState(platform)
  const desktop = storage === desktopStorage
  const canPrefill = desktop || document.documentElement.dataset.zsverseCreator === '1'
  const recordAccess = record ? platformAccess.getState(record.document.platform) : null

  async function loadRecords() {
    const r = await platformRequest<{ entries: PublishRecord[] }>({ action: 'publish_list', offset: page * 20 })
    if (!r || !Array.isArray(r.entries)) throw new Error(uiLabel('发布服务响应无效'))
    setRecords(r.entries)
  }

  useEffect(() => {
    void a.run(async () => {
      const d = await mvpApi.list()
      const i = await libraryApi.images()
      setDrafts(d)
      setImages(i.filter(libraryImage))
      await loadRecords()
    })
  }, [page]) // eslint-disable-line react-hooks/exhaustive-deps

  function dirty() {
    setTransfer(null)
    setConfirmed(false)
    setUrl('')
    setRecord(null)
    setBundle(null)
    setChecked(false)
    key.current = crypto.randomUUID()
  }

  function moveImage(id: string, offset: number) {
    setChosen(items => {
      const position = items.indexOf(id)
      const destination = position + offset
      if (position < 0 || destination < 0 || destination >= items.length) return items
      const next = [...items]
      next.splice(position, 1)
      next.splice(destination, 0, id)
      return next
    })
    dirty()
  }

  useEffect(() => {
    let active = true
    for (const id of chosen) {
      if (sizes[id]) continue
      void libraryApi
        .preview(id, false)
        .then(
          src =>
            new Promise<string>(resolve => {
              const im = new Image()
              im.onload = () => resolve(`${im.naturalWidth} × ${im.naturalHeight}`)
              im.onerror = () => resolve('无法读取')
              im.src = src
            }),
        )
        .then(size => {
          if (active) setSizes(s => ({ ...s, [id]: size }))
        })
        .catch(() => {
          if (active) setSizes(s => ({ ...s, [id]: '无法读取' }))
        })
    }
    return () => {
      active = false
    }
  }, [chosen, sizes, libraryApi])

  function assertTargetPlatformAllowed(targetPlatform: Platform) {
    const check = platformAccess.verifyAction(targetPlatform)
    if (!check.allowed) {
      throw new Error(check.message)
    }
  }

  async function save() {
    if (!draft) return
    assertTargetPlatformAllowed(platform)
    const d = { ...draft, platform, updatedAt: new Date().toISOString() }
    await mvpApi.save(d)
    const r = await platformRequest<PublishRecord>({
      action: 'publish_save',
      key: key.current,
      document: {
        draftId: d.id,
        platform,
        title: d.title,
        body: d.body,
        tags: d.tags,
        sellingPoints: d.sellingPoints,
        ...fields,
        imageIds: chosen,
        imageDimensions: chosen.map(id => sizes[id] ?? 'UNKNOWN'),
      },
    })
    setRecord(r)
    setUrl('')
    setConfirmed(false)
    await loadRecords()
    a.setNotice(uiLabel('草稿与发布记录已保存，等待人工发布。'))
  }

  const badImages = chosen.some(id => images.find(i => i.id === id)?.missing || !sizes[id] || sizes[id] === '无法读取')

  return (
    <div className="platform-page publish-center">
      {a.feedback}
      {!targetAccess.allowed && (
        <Alert
          type="warning"
          showIcon
          role="alert"
          title={platformBlockMessage(platform, targetAccess.status)}
          action={
            onOpenSettings ? (
              <Button size="small" type="primary" icon={<Settings size={13} />} onClick={onOpenSettings}>
                前往系统设置确认
              </Button>
            ) : undefined
          }
        />
      )}
      <div className="platform-split">
        <section>
          <h2>{uiLabel('准备内容')}</h2>
          <div className="platform-grid">
            <label>
              {uiLabel('从已有草稿选择')}
              <select
                aria-label={uiLabel('选择发布草稿')}
                value={draft?.id ?? ''}
                onChange={e => {
                  const d = drafts.find(v => v.id === e.target.value)
                  setDraft(d ? { ...d } : null)
                  setFields({ category: '', price: '', specifications: '', keywords: '' })
                  if (d) setPlatform(d.platform)
                  const linked = d ? images.filter(i => i.draftIds.includes(d.id)).map(i => i.id) : []
                  const ordered = d?.cloudAssetIds ?? d?.referenceImages?.map(ref => ref.id) ?? []
                  setChosen([...new Set([...ordered.filter(id => linked.includes(id)), ...linked])])
                  dirty()
                }}
              >
                <option value="">{uiLabel('请选择草稿')}</option>
                {drafts.map(d => (
                  <option key={d.id} value={d.id}>
                    {d.title}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {uiLabel('发布平台')}
              <select
                aria-label={uiLabel('发布平台')}
                value={platform}
                onChange={e => {
                  setPlatform(e.target.value as Platform)
                  dirty()
                }}
              >
                <option value="xiaohongshu">{uiLabel('小红书')}</option>
                <option value="xianyu">{uiLabel('闲鱼')}</option>
                <option value="douyin">{uiLabel('抖音')}</option>
              </select>
            </label>
          </div>
          {!draft ? (
            <Empty description={uiLabel('先在内容创作或模板库准备草稿，再到这里整理发布')} />
          ) : (
            <>
              <label>
                {uiLabel('商品 / 帖子标题')}
                <input
                  aria-label={uiLabel('发布标题')}
                  maxLength={300}
                  value={draft.title}
                  onChange={e => {
                    setDraft({ ...draft, title: e.target.value })
                    dirty()
                  }}
                />
              </label>
              <label>
                {uiLabel('正文 / 商品描述')}
                <textarea
                  rows={8}
                  value={draft.body}
                  onChange={e => {
                    setDraft({ ...draft, body: e.target.value })
                    dirty()
                  }}
                />
              </label>
              <label>
                {uiLabel('话题标签')}
                <input
                  value={draft.tags}
                  onChange={e => {
                    setDraft({ ...draft, tags: e.target.value })
                    dirty()
                  }}
                />
              </label>
              <Button
                onClick={() => {
                  setDraft({
                    ...draft,
                    body: draft.body
                      .split('\n')
                      .map(l => l.trim())
                      .join('\n')
                      .replace(/\n{3,}/g, '\n\n'),
                    tags: draft.tags
                      .split(/[\s,，]+/)
                      .filter(Boolean)
                      .map(s => (s.startsWith('#') ? s : `#${s}`))
                      .join(' '),
                  })
                  dirty()
                }}
              >
                {uiLabel('整理段落与标签格式')}
              </Button>
              {platform === 'xianyu' && (
                <div className="platform-grid">
                  {(['category', 'price', 'specifications', 'keywords'] as const).map((k, i) => (
                    <label key={k}>
                      {['商品分类', '商品价格（元）', '商品规格', '搜索关键词'][i]}
                      <input
                        value={fields[k]}
                        type={k === 'price' ? 'number' : 'text'}
                        min={0}
                        onChange={e => {
                          setFields({ ...fields, [k]: e.target.value })
                          dirty()
                        }}
                      />
                    </label>
                  ))}
                  <label>
                    {uiLabel('商品亮点')}
                    <textarea
                      value={draft.sellingPoints}
                      onChange={e => {
                        setDraft({ ...draft, sellingPoints: e.target.value })
                        dirty()
                      }}
                    />
                  </label>
                </div>
              )}
              <div className="platform-actions">
                <Button
                  type="primary"
                  disabled={a.busy || !targetAccess.allowed || !draft.title.trim() || !draft.body.trim()}
                  onClick={() => void a.run(save)}
                >
                  {uiLabel('保存发布准备')}
                </Button>
              </div>
              {record && <Analysis key={record.id} target={record.id} kinds={['title', 'tags']} />}
              <p className="platform-note">{uiLabel('审核 AI 建议后再发布。')}</p>
            </>
          )}
        </section>
        <section>
          <h2 className="zv-platform-badge is-size-24">
            <PlatformIcon platform={platform} size={24} decorative />
            <span>{uiLabel('{platform}内容预览').replace('{platform}', platformLabel(platform))}</span>
          </h2>
          {draft && (
            <>
              <h3>{draft.title}</h3>
              {chosen[0] && images.find(i => i.id === chosen[0]) && <Thumbnail image={images.find(i => i.id === chosen[0])!} />}
              <div className="platform-preview">{draft.body}</div>
              <p>{draft.tags}</p>
              {platform === 'xianyu' && (
                <p>
                  {fields.category} · ¥{fields.price || '待填写'}
                  <br />
                  {fields.specifications}
                  <br />
                  {draft.sellingPoints}
                  <br />
                  {fields.keywords}
                </p>
              )}
            </>
          )}
          <h3>{uiLabel('图片准备 · {n} 张').replace('{n}', String(chosen.length))}</h3>
          <p className="platform-note">{uiLabel('首张为封面。')}</p>
          <Import
            onImported={items => {
              setImages(old => [...items, ...old.filter(i => !items.some(n => n.id === i.id))])
              dirty()
            }}
          />
          <div className="platform-images">
            {[...chosen.flatMap(id => images.filter(i => i.id === id)), ...images.filter(i => !chosen.includes(i.id))].map(i => (
              <div key={i.id} className="publish-image">
                <Thumbnail image={i} />
                <Checkbox
                  checked={chosen.includes(i.id)}
                  disabled={i.missing}
                  onChange={e => {
                    setChosen(ids => (e.target.checked ? [...ids, i.id] : ids.filter(id => id !== i.id)))
                    dirty()
                  }}
                >
                  {i.name}
                </Checkbox>
                {chosen.includes(i.id) && (
                  <>
                    <small>{sizes[i.id] ?? '读取尺寸中…'}</small>
                    <Button
                      aria-label={`上移 ${i.name}`}
                      title={uiLabel('上移')}
                      icon={<ArrowUp size={15} />}
                      disabled={chosen[0] === i.id}
                      onClick={() => moveImage(i.id, -1)}
                    />
                    <Button
                      aria-label={`下移 ${i.name}`}
                      title={uiLabel('下移')}
                      icon={<ArrowDown size={15} />}
                      disabled={chosen.at(-1) === i.id}
                      onClick={() => moveImage(i.id, 1)}
                    />
                    <Button
                      onClick={() => {
                        setChosen(ids => [i.id, ...ids.filter(id => id !== i.id)])
                        dirty()
                      }}
                    >
                      {uiLabel('设为封面')}
                    </Button>
                  </>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>
      <section className="publish-delivery">
        <h2>{uiLabel('发布前检查与交付')}</h2>
        <details>
        <summary>{copy(['发布检查清单', 'Review checklist'])}</summary>
        <ol>
          <li>{uiLabel('检查标题、正文、话题、商品价格与规格。')}</li>
          <li>{uiLabel('确认图片版权、封面、数量与尺寸，在平台核对最终排版。')}</li>
          <li>{uiLabel('确认生成内容标识、平台规则和事实真实性。')}</li>
          <li>{copy(['在官方平台检查排版、确认发布后，返回记录结果。', 'Review and publish on the official platform, then record the result.'])}</li>
        </ol>
        </details>
        <Checkbox checked={checked} onChange={e => {
          if (!e.target.checked) dirty()
          else setChecked(true)
        }}>
          {uiLabel('我已检查内容和图片，理解仍需在官方平台确认')}
        </Checkbox>
        {(chosen.length > 9 || badImages) && (
          <Alert type="warning" title={uiLabel('图片超过工作台建议数量或尺寸无法读取，请调整后再生成发布包。')} />
        )}
        <div className="platform-actions">
          <Button
            type="primary"
            disabled={a.busy || !targetAccess.allowed || !draft?.title.trim() || !draft.body.trim() || !checked || badImages || chosen.length > 9}
            onClick={() =>
              void a.run(async () => {
                if (!draft) return
                assertTargetPlatformAllowed(platform)
                const revision = key.current
                setBundle(null)
                setTransfer(null)
                await save()
                const body =
                  platform === 'xianyu'
                    ? `${draft.body}\n\n商品分类：${fields.category}\n价格：${fields.price} 元\n规格：${fields.specifications}\n亮点：${draft.sellingPoints}\n关键词：${fields.keywords}`
                    : draft.body
                const exportDraft = { ...draft, id: crypto.randomUUID(), platform, title: draft.title, body }
                await mvpApi.save(exportDraft)
                for (const id of chosen) await libraryApi.link(id, exportDraft.id, true)
                if (revision !== key.current) return
                assertTargetPlatformAllowed(platform)
                const output = await libraryApi.exportPackage(exportDraft.id, platform, chosen)
                if (revision !== key.current) return
                setBundle(output)
                try {
                  const content = await prepareTransfer(draft.title, output.text, chosen, libraryApi.preview)
                  if (revision !== key.current) return
                  setTransfer(content)
                } catch {
                  a.setNotice(copy(['发布包已生成，图片请从发布包上传。', 'Package ready. Upload images from the package.']))
                  return
                }
                a.setNotice(uiLabel('发布包已生成，包含最终文案和选中图片。未向平台提交。'))
              })
            }
          >
            {uiLabel('生成最终发布包')}
          </Button>
          <Button
            disabled={!draft}
            onClick={() =>
              void a.run(async () => {
                await navigator.clipboard.writeText(draft!.title)
                a.setNotice(uiLabel('标题已复制'))
              })
            }
          >
            {uiLabel('复制标题')}
          </Button>
          <Button
            disabled={!bundle}
            onClick={() =>
              void a.run(async () => {
                await navigator.clipboard.writeText(bundle!.text)
                a.setNotice(uiLabel('最终正文已复制'))
              })
            }
          >
            {uiLabel('复制最终文案')}
          </Button>
          <Button disabled={!bundle} onClick={() => void a.run(() => libraryApi.openFolder(bundle!.directory))}>
            {uiLabel('打开发布包')}
          </Button>
          {transfer && canPrefill && (
            <Button
              type="primary"
              data-zsverse-prefill="1"
              icon={<ExternalLink size={15} />}
              disabled={a.busy || !checked || !targetAccess.allowed}
              onClick={() => void a.run(async () => {
                assertTargetPlatformAllowed(platform)
                const revision = key.current
                const result = await prefillCreator(platform, transfer, fields.price, desktop)
                if (revision !== key.current) return
                a.setNotice(result === false
                  ? copy(['预填未完成，请在官方创作页核对登录状态和缺失内容。', 'Check sign-in and incomplete fields on the creator page.'])
                  : copy(['请在官方创作页核对图文和上传结果，手动确认发布。', 'Review the draft and uploads on the creator page before publishing manually.']))
              })}
            >
              {copy(['打开并预填图文', 'Open and prefill'])}
            </Button>
          )}
          {!canPrefill && (
            <Button icon={<Download size={15} />} onClick={downloadCreatorExtension}>
              {copy(['下载图文预填扩展', 'Download prefill extension'])}
            </Button>
          )}
          {transfer && typeof navigator.share === 'function' && navigator.canShare?.(transfer) && (
            <Button
              icon={<Share2 size={15} />}
              disabled={a.busy || !targetAccess.allowed}
              onClick={() => void a.run(async () => {
                assertTargetPlatformAllowed(platform)
                try {
                  await navigator.share(transfer)
                  a.setNotice(copy(['请在目标应用核对内容并手动确认发布。', 'Review and confirm publication in the destination app.']))
                } catch (error) {
                  if (!(error instanceof DOMException && error.name === 'AbortError')) throw error
                }
              })}
            >
              {copy(['分享至创作应用', 'Share to an app'])}
            </Button>
          )}
          {transfer && typeof ClipboardItem !== 'undefined' && typeof navigator.clipboard?.write === 'function' && (
            <Button
              icon={<ClipboardCopy size={15} />}
              disabled={a.busy || !targetAccess.allowed}
              onClick={() => void a.run(async () => {
                assertTargetPlatformAllowed(platform)
                await copyTransfer(transfer)
                a.setNotice(copy(['已复制图文。粘贴后请核对图片，缺失时可从发布包补充。', 'Copied. Check pasted images and add any missing files from the package.']))
              })}
            >
              {copy(['复制图文', 'Copy with images'])}
            </Button>
          )}
          <Button
            icon={<ExternalLink size={15} />}
            disabled={a.busy || !bundle || !targetAccess.allowed}
            onClick={() =>
              void a.run(async () => {
                assertTargetPlatformAllowed(platform)
                await libraryApi.openPlatform(platform)
              })
            }
          >
            {copy(['打开官方创作页', 'Open creator page'])}
          </Button>
        </div>
        {bundle && (
          <p role="status" className="zv-platform-badge">
            <PlatformIcon platform={platform} size={16} decorative />
            <span>
              {platformLabel(platform)} · {bundle.imageCount} 张图片 · {copy(['等待你在官方平台确认发布', 'Awaiting confirmation on the official platform'])}
            </span>
            <small>{bundle.directory}</small>
          </p>
        )}
      </section>
      <section>
        <h2>{uiLabel('发布任务记录')}</h2>
        {!records.length && <Empty description={uiLabel('暂无发布记录')} />}
        {records.map(r => {
          const rAccess = platformAccess.getState(r.document.platform)
          return (
            <article key={r.id}>
              <h3>{r.document.title}</h3>
              <Tag className="zv-platform-tag">
                <PlatformIcon platform={r.document.platform} size={16} decorative />
                <span>{platformLabel(r.document.platform)}</span>
              </Tag>
              <Tag>{publishLabels[r.state]}</Tag>
              {!rAccess.allowed && <Tag color="gold">未确认平台（已拦截变更）</Tag>}
              <small>
                {r.id} · {date(r.created_at)}
              </small>
              <Button
                onClick={() => {
                  setRecord(r)
                  setConfirmed(false)
                  setUrl('')
                }}
              >
                {uiLabel('管理此记录')}
              </Button>
            </article>
          )
        })}
        <Pager page={page} total={page * 20 + records.length + (records.length === 20 ? 1 : 0)} onChange={setPage} />
        {record && (
          <section>
            <h3>
              状态：{publishLabels[record.state]} · {record.document.title}
            </h3>
            {recordAccess && !recordAccess.allowed && (
              <Alert
                type="warning"
                showIcon
                role="alert"
                title={platformBlockMessage(record.document.platform, recordAccess.status)}
                action={
                  onOpenSettings ? (
                    <Button size="small" type="primary" icon={<Settings size={13} />} onClick={onOpenSettings}>
                      前往系统设置确认
                    </Button>
                  ) : undefined
                }
              />
            )}
            <label>
              {uiLabel('官方发布链接（可选）')}
              <input value={url} onChange={e => setUrl(e.target.value)} />
            </label>
            <Checkbox checked={confirmed} onChange={e => setConfirmed(e.target.checked)}>
              {uiLabel('我确认下方结果')}
            </Checkbox>
            <div className="platform-actions">
              {(nextStates[record.state] ?? []).map(state => (
                <Button
                  key={state}
                  disabled={a.busy || !recordAccess?.allowed || (['published', 'failed'].includes(state) && !confirmed)}
                  onClick={() =>
                    void a.run(async () => {
                      assertTargetPlatformAllowed(record.document.platform)
                      await platformRequest({ action: 'publish_state', id: record.id, state, url, confirmed })
                      setRecord({ ...record, state })
                      setConfirmed(false)
                      await loadRecords()
                    })
                  }
                >
                  记录为{publishLabels[state]}
                </Button>
              ))}
            </div>
          </section>
        )}
      </section>
    </div>
  )
}
