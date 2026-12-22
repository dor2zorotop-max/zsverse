import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AssistantComposer } from '../components/AssistantComposer'
import { LibraryAccount, useLibraryFolders } from '../components/LibraryFolders'
import { AiGenerationState } from '../components/AiGenerationState'
import { ThemeProvider, WaveThemeToggle } from '../theme/ThemeProvider'
import { NowPay } from '../features/billing/NowPay'
import ResearchCenter from '../features/platform/ResearchCenter'
import {
  PLATFORM_CONFIRM_TTL_MS,
  PlatformAccessGate,
  PlatformLoginSettingsPanel,
} from '../features/platform/PlatformConnections'
import PublishCenter, { type PublishStorage } from '../features/platform/PublishCenter'
import { configurePlatformTransport } from '../features/platform/api'
import { UnifiedContentLibrary, type ContentLibraryBackend } from './UnifiedContentLibrary'
import { BillingView } from './Billing'
import { wheelTarget } from '../features/billing/wheelGeometry'
import * as webApi from './api'
import { SaveToCloudFolderModal } from '../components/SaveToCloudFolderModal'
import { ATTACHMENT_CACHE_TTL_MS, uploadAttachmentChunks, type UploadedAttachment } from './attachments'
import type { Asset, WorkspaceEntry } from './api'

afterEach(() => {
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
  vi.restoreAllMocks()
})

const emptyModel = {
  models: ['gpt-test'],
  selectedModel: 'gpt-test',
  onModelChange: vi.fn(),
  efforts: [{ id: 'medium', label: '中度' }],
  value: 'medium',
  onValueChange: vi.fn(),
}

describe('V1.0.0 Core Functional Fixes (item 87)', () => {
  it('P0 IME: buffers composition input without premature controlled rewrites or Enter submit', () => {
    const onTextChange = vi.fn()
    const onSubmit = vi.fn()
    render(
      <AssistantComposer
        model={emptyModel}
        text=""
        placeholder="输入消息"
        maxLength={2000}
        sendDisabled={false}
        busy={false}
        onTextChange={onTextChange}
        onSubmit={onSubmit}
        onFiles={vi.fn()}
      />,
    )
    const box = screen.getByPlaceholderText('输入消息') as HTMLTextAreaElement
    fireEvent.compositionStart(box)
    fireEvent.change(box, { target: { value: 'bang' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(onTextChange).not.toHaveBeenCalled()
    expect(onSubmit).not.toHaveBeenCalled()

    fireEvent.compositionEnd(box, { target: { value: '帮我写文案' } })
    expect(onTextChange).toHaveBeenCalledTimes(1)
    expect(onTextChange).toHaveBeenLastCalledWith('帮我写文案')
  })

  it('#12 Composer renders Codex-style inline attachments up to 15 and disables attach at limit', () => {
    const onRemove = vi.fn()
    const attachments = Array.from({ length: 15 }, (_, i) => ({
      id: `f-${i}`,
      name: `very-long-attachment-name-${i}.png`,
      kind: 'image' as const,
    }))
    render(
      <AssistantComposer
        model={emptyModel}
        text="hello"
        placeholder="主题或商品要点"
        maxLength={2000}
        sendDisabled={false}
        busy={false}
        onTextChange={vi.fn()}
        onSubmit={vi.fn()}
        onFiles={vi.fn()}
        attachments={attachments}
        maxAttachments={15}
        onRemoveAttachment={onRemove}
      />,
    )
    expect(screen.getByText('15/15')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '添加附件' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '移除 very-long-attachment-name-0.png' }))
    expect(onRemove).toHaveBeenCalledWith('f-0')
  })

  it('#6 & #18 NowPay keeps retry on catalog 503 error and supports tester simulated recharge', async () => {
    const failingOverview = vi.fn().mockRejectedValue({ status: 503, code: 'catalog_unavailable' })
    const { unmount } = render(
      <NowPay
        scope="u-503"
        overview={failingOverview}
        create={vi.fn()}
        refresh={vi.fn()}
        fallback={<p>fallback</p>}
      />,
    )
    await waitFor(() => expect(screen.getByRole('button', { name: /重试加载充值通道/ })).toBeInTheDocument())
    expect(screen.queryByText('当前购买未开放。')).not.toBeInTheDocument()
    unmount()

    const onTestRecharge = vi.fn()
      .mockRejectedValueOnce(new Error('network timeout'))
      .mockResolvedValueOnce({ simulated: true, credits: 1000, tickets: 2, orderId: 'ord-1' })
    const testerOverview = vi.fn().mockResolvedValue({
      enabled: false,
      reason: 'tester',
      catalog: [{ sku: 'starter', skuVersion: 'ZV-C100-v1', amountMinor: 990, credits: 1000 }],
      orders: [],
    })
    render(
      <NowPay
        scope="u-tester"
        overview={testerOverview}
        create={vi.fn()}
        refresh={vi.fn()}
        onTestRecharge={onTestRecharge}
        fallback={<p>fallback</p>}
      />,
    )
    const packBtn = await screen.findByRole('button', { name: /选择 starter/ })
    fireEvent.click(packBtn)
    const simBtn = await screen.findByRole('button', { name: /确认模拟充值/ })
    // First click hits unknown/network error -> must preserve idempotencyKey for retry
    fireEvent.click(simBtn)
    await waitFor(() => expect(onTestRecharge).toHaveBeenCalledTimes(1))
    const firstKey = onTestRecharge.mock.calls[0]?.[1]
    expect(onTestRecharge.mock.calls[0]?.[0]).toBe('ZV-C100-v1')
    expect(typeof firstKey).toBe('string')
    // Retry click must reuse the EXACT same idempotencyKey
    await waitFor(() => expect(simBtn).not.toHaveClass('ant-btn-loading'))
    fireEvent.click(simBtn)
    await waitFor(() => expect(onTestRecharge).toHaveBeenCalledTimes(2))
    expect(onTestRecharge.mock.calls[1]?.[0]).toBe('ZV-C100-v1')
    expect(onTestRecharge.mock.calls[1]?.[1]).toBe(firstKey)
  })

  it('#13 ResearchCenter enforces max date/time and surfaces source_unconfigured notice on search', async () => {
    configurePlatformTransport({
      requestScope: async () => 'u-1',
      wallet: vi.fn(),
      cancel: vi.fn(),
      open: vi.fn(),
      request: vi.fn(async (input: Record<string, unknown>) => {
        if (input.action === 'posts') return { entries: [], total: 0 }
        if (input.action === 'jobs') return { entries: [] }
        if (input.action === 'search') {
          return { id: 'job-1', state: 'completed', result_ids: [], created_at: new Date().toISOString(), criteria: input.criteria, source: 'local', error_code: 'source_unconfigured' }
        }
        return {}
      }) as never,
    })

    const { container } = render(<ResearchCenter />)
    const dateInputs = container.querySelectorAll('input[type="date"]')
    expect(dateInputs.length).toBe(2)
    for (const input of dateInputs) {
      expect(input.getAttribute('max')).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    }
    const searchBtn = await screen.findByRole('button', { name: /检索已录入帖子/ })
    await waitFor(() => expect(searchBtn).not.toHaveClass('ant-btn-loading'))
    fireEvent.click(searchBtn)
    await waitFor(() => expect(screen.getByText(/当前未配置外部实时采集源/)).toBeInTheDocument())
  })

  it('#10 LibraryFolders enters folder breadcrumb view when clicked', () => {
    localStorage.setItem(
      'zs.library.v1:' + JSON.stringify(['u-lib', 'cloud-unified']),
      JSON.stringify({ folders: [{ id: 'f-art', name: '艺术' }], placements: [] }),
    )
    function Harness() {
      const folders = useLibraryFolders('cloud-unified')
      return <>{folders.bar([], (x: { id: string }) => x.id)}</>
    }
    render(
      <LibraryAccount.Provider value="u-lib">
        <Harness />
      </LibraryAccount.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: /艺术/ }))
    expect(screen.getByText('/ 艺术')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /返回全部/ })).toBeInTheDocument()
  })

  it('#8/#9 AiGenerationState renders borderless GPT-style inline progress with live percentage', () => {
    const { container } = render(<AiGenerationState progress={42} />)
    expect(container.querySelector('.zs-gpt-inline')).not.toBeNull()
    expect(screen.getByText('42%')).toBeInTheDocument()
  })

  it('#19 WaveThemeToggle renders sleek liquid-glass theme switch and toggles light/dark cleanly', () => {
    render(
      <ThemeProvider>
        <WaveThemeToggle />
      </ThemeProvider>,
    )
    const toggle = screen.getByRole('button', { name: '切换暗色模式' })
    expect(toggle).toHaveClass('zs-glass-theme-switch')
    fireEvent.click(toggle)
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    expect(screen.getByRole('button', { name: '切换明亮模式' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('#18 NowPay blocks simulated recharge when sessionStorage is unavailable/full to prevent double-credit', async () => {
    const onTestRecharge = vi.fn().mockResolvedValue({ simulated: true, credits: 1000, tickets: 2, orderId: 'ord-x' })
    const testerOverview = vi.fn().mockResolvedValue({
      enabled: false,
      reason: 'tester',
      catalog: [{ sku: 'starter', skuVersion: 'ZV-C100-v1', amountMinor: 990, credits: 1000 }],
      orders: [],
    })
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError', 'QuotaExceededError')
    })
    try {
      render(
        <NowPay
          scope="u-quota"
          overview={testerOverview}
          create={vi.fn()}
          refresh={vi.fn()}
          onTestRecharge={onTestRecharge}
          fallback={<p>fallback</p>}
        />,
      )
      fireEvent.click(await screen.findByRole('button', { name: /选择 starter/ }))
      fireEvent.click(await screen.findByRole('button', { name: /确认模拟充值/ }))
      expect(await screen.findByRole('alert')).toHaveTextContent(/会话存储不可用或已满/)
      expect(onTestRecharge).not.toHaveBeenCalled()
    } finally {
      setItemSpy.mockRestore()
    }
  })

  it('#12 Web attachments validates final chunk complete=true and expires cache before 24h TTL', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ id: undefined, complete: false }))
      .mockResolvedValueOnce(Response.json({ complete: true }))
      .mockResolvedValueOnce(Response.json({ complete: true }))
    vi.stubGlobal('fetch', fetchMock)
    try {
      const item: UploadedAttachment = {
        id: 'att-1',
        file: new File(['hello'], 'note.txt', { type: 'text/plain' }),
        name: 'note.txt',
        kind: 'document',
        contentType: 'text/plain',
        sizeBytes: 5,
        bytes: new TextEncoder().encode('hello'),
      }
      await expect(uploadAttachmentChunks(item, 1000)).rejects.toThrow(/complete != true/)
      const firstId = await uploadAttachmentChunks(item, 2000)
      expect(await uploadAttachmentChunks(item, 2000 + 60_000)).toBe(firstId)
      expect(fetchMock).toHaveBeenCalledTimes(2)
      const renewedId = await uploadAttachmentChunks(item, 2000 + ATTACHMENT_CACHE_TTL_MS + 1)
      expect(renewedId).not.toBe(firstId)
      expect(fetchMock).toHaveBeenCalledTimes(3)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('#15 PlatformAccessGate blocks unconfirmed connected=null per account+platform, unlocks after Settings confirm, and supports revoke', async () => {
    let activeScope = 'acct-A'
    const openMock = vi.fn(async () => {})
    configurePlatformTransport({
      requestScope: async () => activeScope,
      wallet: vi.fn(),
      cancel: vi.fn(),
      open: openMock,
      request: vi.fn(async () => ({
        entries: [
          { platform: 'xiaohongshu', loginUrl: 'https://www.xiaohongshu.com/explore', connected: null },
          { platform: 'xianyu', loginUrl: 'https://www.goofish.com/', connected: null },
          { platform: 'douyin', loginUrl: 'https://www.douyin.com/', connected: null },
        ],
      })) as never,
    })

    const { rerender } = render(
      <div>
        <PlatformAccessGate platform="douyin" onOpenSettings={vi.fn()}>
          <div data-testid="douyin-ops-body">DOUYIN_OPS_ACTIVE</div>
        </PlatformAccessGate>
        <PlatformLoginSettingsPanel />
      </div>,
    )

    // Blocked initially when connected=null
    await waitFor(() => expect(screen.getByText(/请先在系统设置确认「抖音」官网登录/)).toBeInTheDocument())
    expect(document.body).not.toHaveTextContent(/connected\s*=\s*(null|false)/i)
    expect(screen.getByText(/登录「抖音」官网后，请返回系统设置确认/)).toBeInTheDocument()
    expect(screen.queryByTestId('douyin-ops-body')).not.toBeInTheDocument()

    // Open official Douyin site in Settings, then explicitly confirm
    fireEvent.click(screen.getByRole('button', { name: /打开抖音官网登录/ }))
    await waitFor(() => expect(openMock).toHaveBeenCalledWith('https://www.douyin.com/'))
    const douyinConfirm = await waitFor(() => {
      const btn = screen.getAllByRole('button', { name: /我已在官网完成登录/ }).find(b => !b.hasAttribute('disabled'))
      expect(btn).toBeTruthy()
      return btn!
    })
    fireEvent.click(douyinConfirm)

    // Unlocked for account A + Douyin, clearly labelled non-OAuth user confirmation
    await waitFor(() => expect(screen.getByTestId('douyin-ops-body')).toBeInTheDocument())
    expect(screen.getByText(/用户已确认官网登录（非 OAuth 授权）/)).toBeInTheDocument()

    // Switch to account B -> MUST remain blocked (strict per-account isolation)
    activeScope = 'acct-B'
    window.dispatchEvent(new Event('zs-account-updated'))
    await waitFor(() => expect(screen.queryByTestId('douyin-ops-body')).not.toBeInTheDocument())

    // Switch back to account A and revoke -> immediately re-blocked
    activeScope = 'acct-A'
    window.dispatchEvent(new Event('zs-account-updated'))
    await waitFor(() => expect(screen.getByTestId('douyin-ops-body')).toBeInTheDocument())
    fireEvent.click(screen.getAllByRole('button', { name: /撤销确认 \/ 标记失效/ })[0]!)
    await waitFor(() => expect(screen.queryByTestId('douyin-ops-body')).not.toBeInTheDocument())
    rerender(<div />)
  })

  it('#10 UnifiedContentLibrary enforces strict workspace.rs contract (mandatory valid folderId, guided non-empty folder migration with partial failure refresh & retry)', async () => {
    const store: WorkspaceEntry<unknown>[] = [
      {
        kind: 'draft',
        id: 'legacy-1',
        revision: 1,
        updatedAt: '2026-12-20T00:00:00Z',
        value: { title: '旧版草稿', body: '旧正文', platform: 'xiaohongshu', tags: '#旧' },
      },
    ]
    const savedCalls: Array<{ kind: string; id: string; baseRevision: number; value: unknown }> = []
    let failOncePostId: string | null = null

    // Strict backend mirror of backend/src/workspace.rs:191-212 (rejects null/invalid folderId & non-empty folder delete!)
    const strictBackend: ContentLibraryBackend = {
      listWorkspace: async () => ({ entries: structuredClone(store) }),
      saveWorkspace: async (kind, id, baseRevision, value) => {
        savedCalls.push({ kind, id, baseRevision, value })
        const isDeleted = value == null || (typeof value === 'object' && (value as { deleted?: boolean }).deleted === true)
        if (kind === 'post' && !isDeleted) {
          const post = value as { folderId?: unknown; title?: string; text?: string; assetIds?: unknown[] }
          if (typeof post.folderId !== 'string' || !post.folderId.trim()) {
            throw new Error('400 invalid: folder required')
          }
          const folderExists = store.some(
            e =>
              e.kind === 'folder' &&
              e.id === post.folderId &&
              e.value != null &&
              (e.value as { deleted?: boolean }).deleted !== true,
          )
          if (!folderExists) throw new Error('404 not found: folder does not exist')
          if (failOncePostId && id === failOncePostId) {
            failOncePostId = null
            throw new Error('503 transient migration error')
          }
        }
        if (kind === 'folder' && isDeleted) {
          const hasPosts = store.some(
            e =>
              e.kind === 'post' &&
              e.value != null &&
              (e.value as { deleted?: boolean }).deleted !== true &&
              (e.value as { folderId?: string }).folderId === id,
          )
          if (hasPosts) throw new Error('409 conflict: folder contains posts')
        }
        const idx = store.findIndex(e => e.kind === kind && e.id === id)
        const currentRev = idx >= 0 ? store[idx]!.revision : 0
        if (baseRevision !== currentRev) throw new Error(`409 revision conflict (${baseRevision} != ${currentRev})`)
        const nextRev = baseRevision + 1
        const entry: WorkspaceEntry<unknown> = { kind, id, revision: nextRev, updatedAt: new Date().toISOString(), value }
        if (idx >= 0) store[idx] = entry
        else store.push(entry)
        return { revision: nextRev }
      },
      listAssets: async () => ({ entries: [] }),
    }

    render(<UnifiedContentLibrary backend={strictBackend} />)
    expect(await screen.findByText('旧版草稿')).toBeInTheDocument()

    // 1. Root-level New Post with 0 folders -> Save is blocked until a valid folder is created inline (never sends folderId=null)
    fireEvent.click(screen.getByRole('button', { name: /新建文案/ }))
    const rootPostDialog = within(await screen.findByRole('dialog'))
    expect(rootPostDialog.getByText(/云端帖子必须归属一个有效文件夹/)).toBeInTheDocument()
    fireEvent.change(rootPostDialog.getByLabelText('快速新建文件夹'), { target: { value: '爆款合集' } })
    fireEvent.click(rootPostDialog.getByRole('button', { name: /新建并选中/ }))
    await waitFor(() => expect(savedCalls.some(c => c.kind === 'folder' && (c.value as { name: string }).name === '爆款合集')).toBe(true))
    const sourceFolderId = savedCalls.find(c => c.kind === 'folder')!.id

    // Save 1st text-only post (assetIds: []) into 爆款合集
    fireEvent.change(rootPostDialog.getByLabelText('标题'), { target: { value: '无图纯文案帖子1' } })
    fireEvent.change(rootPostDialog.getByLabelText('正文'), { target: { value: '第一篇归档在有效云端目录的正文' } })
    fireEvent.click(rootPostDialog.getByRole('button', { name: /^保\s*存$/ }))
    await waitFor(() => expect(savedCalls.filter(c => c.kind === 'post')).toHaveLength(1))

    // Seed a 2nd post in 爆款合集 so we can prove partial migration failure + refresh + retry!
    const post2Id = 'post-2-id'
    store.push({
      kind: 'post',
      id: post2Id,
      revision: 1,
      updatedAt: '2026-12-21T00:00:00Z',
      value: { folderId: sourceFolderId, title: '待迁移帖子2', text: '第二篇正文', assetIds: [] },
    })

    // 2. Enter 爆款合集 and remove non-empty folder -> must guide creating a new destination folder (备选归档)
    fireEvent.click(await screen.findByRole('button', { name: /爆款合集 ·/ }))
    fireEvent.click(screen.getByRole('button', { name: /移除文件夹/ }))
    const rmDialog = within(await waitFor(() => {
      const match = screen.getAllByRole('dialog').find(d => within(d).queryByLabelText('新目标文件夹名称'))
      expect(match).toBeTruthy()
      return match!
    }))
    // Inject failure on 2nd post migration
    failOncePostId = post2Id
    fireEvent.change(rmDialog.getByLabelText('新目标文件夹名称'), { target: { value: '备选归档' } })
    fireEvent.click(rmDialog.getByRole('button', { name: /迁移帖子并移除文件夹/ }))

    // Partial failure: 1st post moved to 备选归档, 2nd post failed, source folder MUST NOT be deleted yet, retry CTA shown!
    expect(await rmDialog.findByText(/部分帖子迁移失败/)).toBeInTheDocument()
    expect(savedCalls.some(c => c.kind === 'folder' && c.id === sourceFolderId && (c.value as { deleted?: boolean }).deleted === true)).toBe(false)

    // 3. Click "刷新并重试迁移" -> reuses 备选归档 (no duplicate folder), migrates remaining post 2, deletes source folder cleanly!
    fireEvent.click(rmDialog.getByRole('button', { name: /刷新并重试迁移/ }))
    await waitFor(() =>
      expect(
        savedCalls.some(c => c.kind === 'folder' && c.id === sourceFolderId && (c.value as { deleted?: boolean }).deleted === true),
      ).toBe(true),
    )
    const destFolderCreates = savedCalls.filter(c => c.kind === 'folder' && (c.value as { name?: string }).name === '备选归档')
    expect(destFolderCreates).toHaveLength(1)
    const destFolderId = destFolderCreates[0]!.id
    // Strict invariant: NEVER sent folderId: null for any kind='post'
    expect(savedCalls.filter(c => c.kind === 'post').every(c => typeof (c.value as { folderId?: string }).folderId === 'string')).toBe(true)
    const migratedPosts = store.filter(e => e.kind === 'post')
    expect(migratedPosts.every(e => (e.value as { folderId: string }).folderId === destFolderId)).toBe(true)
  })

  it('#10 SaveToCloudFolderModal archives image+text and text-only results into strict cloud folder & reopens cross-end with real asset bytes', async () => {
    const store: WorkspaceEntry<unknown>[] = []
    const assetsStore: Asset[] = []
    const assetBlobs = new Map<string, Blob>()
    const readAssetSpy = vi.fn(async (id: string) => {
      const blob = assetBlobs.get(id)
      if (!blob) throw new Error('404 asset not found')
      return blob
    })

    const sharedCloudBackend: ContentLibraryBackend = {
      listWorkspace: async () => ({ entries: structuredClone(store) }),
      saveWorkspace: async (kind, id, baseRevision, value) => {
        if (kind === 'post') {
          const post = value as { folderId?: unknown; assetIds?: string[] }
          if (typeof post.folderId !== 'string' || !store.some(e => e.kind === 'folder' && e.id === post.folderId)) {
            throw new Error('400/404 invalid folderId')
          }
          for (const aid of post.assetIds ?? []) {
            if (!assetsStore.some(a => a.id === aid)) throw new Error('404 unknown assetId')
          }
        }
        const entry: WorkspaceEntry<unknown> = { kind, id, revision: baseRevision + 1, updatedAt: new Date().toISOString(), value }
        const idx = store.findIndex(e => e.kind === kind && e.id === id)
        if (idx >= 0) store[idx] = entry
        else store.push(entry)
        return { revision: entry.revision }
      },
      listAssets: async () => ({ entries: structuredClone(assetsStore) }),
      readAsset: readAssetSpy,
      uploadAsset: async (blob: Blob, name: string) => {
        const id = '11111111-1111-4111-8111-111111111111'
        const asset: Asset = { id, name, contentType: blob.type || 'image/png', sizeBytes: blob.size, createdAt: new Date().toISOString() }
        assetsStore.push(asset)
        assetBlobs.set(id, blob)
        return asset
      },
    }

    const onClose = vi.fn()
    const { unmount } = render(
      <SaveToCloudFolderModal
        open
        onClose={onClose}
        backend={sharedCloudBackend}
        initialTitle="生图结果图文帖"
        initialText="从 Image Studio / 助手直接归档的图文内容"
        initialImages={[
          {
            id: 'gen-1',
            name: '主图01.png',
            getBlob: async () => new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }),
          },
        ]}
      />,
    )

    // Create valid destination folder inside modal and archive image+text post
    const modal = within(await screen.findByRole('dialog'))
    fireEvent.change(modal.getByLabelText('新建目标文件夹名称'), { target: { value: '跨端图文目录' } })
    fireEvent.click(modal.getByRole('button', { name: /新建并选中/ }))
    await waitFor(() => expect(store.some(e => e.kind === 'folder')).toBe(true))
    fireEvent.click(modal.getByRole('button', { name: /确认归档保存/ }))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))

    const savedPost = store.find(e => e.kind === 'post')
    expect(savedPost?.value).toMatchObject({
      title: '生图结果图文帖',
      text: '从 Image Studio / 助手直接归档的图文内容',
      assetIds: ['11111111-1111-4111-8111-111111111111'],
    })
    unmount()

    // Reopen on the other end (UnifiedContentLibrary using native/shared cloud backend) -> renders folder, post, and reads real asset bytes!
    const origCreateObjectURL = URL.createObjectURL
    const origRevokeObjectURL = URL.revokeObjectURL
    URL.createObjectURL = vi.fn(() => 'blob:mock-cross-end')
    URL.revokeObjectURL = vi.fn()
    try {
      render(<UnifiedContentLibrary backend={sharedCloudBackend} />)
      expect(await screen.findByText('生图结果图文帖')).toBeInTheDocument()
      expect(screen.getByText('主图01.png')).toBeInTheDocument()
      await waitFor(() => expect(readAssetSpy).toHaveBeenCalledWith('11111111-1111-4111-8111-111111111111', expect.any(AbortSignal)))
    } finally {
      URL.createObjectURL = origCreateObjectURL
      URL.revokeObjectURL = origRevokeObjectURL
    }
  })

  it('#15 PublishCenter validates actual target platform across dropdown, draft load, history record, account switch, and confirmation expiry', async () => {
    let activeScope = 'acct-xhs-only'
    const platformCalls: Array<Record<string, unknown>> = []
    const exportCalls: string[] = []
    const openPlatformCalls: string[] = []
    const nowBase = Date.now()
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(nowBase)

    // Pre-confirm ONLY xiaohongshu for acct-xhs-only; douyin & xianyu remain unconfirmed.
    localStorage.setItem(
      'zs.platform.confirm.v1:acct-xhs-only',
      JSON.stringify({
        xiaohongshu: {
          openedAt: new Date(nowBase - 10_000).toISOString(),
          confirmedAt: new Date(nowBase - 5_000).toISOString(),
        },
      }),
    )

    configurePlatformTransport({
      requestScope: async () => activeScope,
      wallet: async () => ({} as never),
      cancel: async () => ({} as never),
      open: async () => undefined,
      request: async <T,>(input: Record<string, unknown>) => {
        platformCalls.push(input)
        if (input.action === 'connections') {
          return {
            entries: [
              { platform: 'xiaohongshu', loginUrl: 'https://www.xiaohongshu.com/explore', connected: null },
              { platform: 'xianyu', loginUrl: 'https://www.goofish.com/', connected: null },
              { platform: 'douyin', loginUrl: 'https://www.douyin.com/', connected: null },
            ],
          } as T
        }
        if (input.action === 'publish_list') {
          return {
            entries: [
              {
                id: 'rec-xhs',
                state: 'draft',
                manual_confirmation: true,
                created_at: new Date(nowBase).toISOString(),
                document: { title: '小红书历史帖', body: '正文', platform: 'xiaohongshu', draftId: 'd-xhs', tags: '#xhs' },
              },
              {
                id: 'rec-xy',
                state: 'draft',
                manual_confirmation: true,
                created_at: new Date(nowBase).toISOString(),
                document: { title: '闲鱼历史商品', body: '商品描述', platform: 'xianyu', draftId: 'd-xy', tags: '#xy' },
              },
            ],
          } as T
        }
        if (input.action === 'analyses') {
          return { entries: [] } as T
        }
        if (input.action === 'publish_save') {
          return { id: 'saved-1', state: 'draft', manual_confirmation: true, created_at: new Date(nowBase).toISOString(), document: input.document } as T
        }
        return { ok: true } as T
      },
    })

    const xhsDraft = {
      id: 'd-xhs',
      platform: 'xiaohongshu' as const,
      title: '小红书草稿',
      body: '小红书正文',
      tags: '#种草',
      sellingPoints: '',
      topic: '种草',
      createdAt: '2026-12-22',
      updatedAt: '2026-12-22',
      imageSuggestion: '',
    }
    const xyDraft = {
      id: 'd-xy',
      platform: 'xianyu' as const,
      title: '闲鱼草稿',
      body: '闲鱼商品描述',
      tags: '#闲置',
      sellingPoints: '成色新',
      topic: '闲置',
      createdAt: '2026-12-22',
      updatedAt: '2026-12-22',
      imageSuggestion: '',
    }

    const storage: PublishStorage = {
      drafts: {
        list: async () => [xhsDraft, xyDraft],
        save: async d => d,
      },
      images: {
        images: async () => [],
        link: async () => undefined,
        preview: async () => '',
        exportPackage: async (_id, plat) => {
          exportCalls.push(plat)
          return { directory: 'D:/pkg', text: 'txt', imageCount: 0 }
        },
        openFolder: async () => undefined,
        openPlatform: async plat => {
          openPlatformCalls.push(plat)
        },
      },
      Thumbnail: () => null,
      Import: () => null,
    }

    render(<PublishCenter storage={storage} initialPlatform="xiaohongshu" onOpenSettings={vi.fn()} />)
    await waitFor(() => expect(screen.getByLabelText('选择发布草稿').querySelectorAll('option')).toHaveLength(3))

    // 1. Select xiaohongshu draft -> save succeeds
    fireEvent.change(screen.getByLabelText('选择发布草稿'), { target: { value: 'd-xhs' } })
    const saveBtn = screen.getByRole('button', { name: '保存发布准备' })
    expect(saveBtn).not.toBeDisabled()
    fireEvent.click(saveBtn)
    await waitFor(() => expect(platformCalls.some(c => c.action === 'publish_save' && (c.document as { platform: string }).platform === 'xiaohongshu')).toBe(true))

    // 2. Switch dropdown to unconfirmed douyin -> save & export blocked (0 douyin calls)
    fireEvent.change(screen.getByLabelText('发布平台'), { target: { value: 'douyin' } })
    expect(await screen.findByText(/当前账号尚未确认「抖音」官网登录/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '保存发布准备' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '生成最终发布包' })).toBeDisabled()
    expect(platformCalls.some(c => c.action === 'publish_save' && (c.document as { platform: string }).platform === 'douyin')).toBe(false)

    // 3. Load xianyu draft -> switches target platform to xianyu and blocks save & export (0 xianyu calls)
    fireEvent.change(screen.getByLabelText('选择发布草稿'), { target: { value: 'd-xy' } })
    expect(await screen.findByText(/当前账号尚未确认「闲鱼」官网登录/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '保存发布准备' })).toBeDisabled()
    expect(platformCalls.some(c => c.action === 'publish_save' && (c.document as { platform: string }).platform === 'xianyu')).toBe(false)

    // 4. Manage cross-platform xianyu history record -> state buttons disabled & 0 publish_state calls
    const manageButtons = screen.getAllByRole('button', { name: '管理此记录' })
    fireEvent.click(manageButtons[1]!) // rec-xy (xianyu)
    const toReviewBtn = screen.getByRole('button', { name: '记录为待审核' })
    expect(toReviewBtn).toBeDisabled()
    expect(platformCalls.some(c => c.action === 'publish_state' && c.id === 'rec-xy')).toBe(false)

    // Manage confirmed xiaohongshu history record -> state transition allowed
    fireEvent.click(manageButtons[0]!) // rec-xhs (xiaohongshu)
    expect(screen.getByRole('button', { name: '记录为待审核' })).not.toBeDisabled()

    // 5. Confirmation expiry (> 12h TTL) -> action-time verifyAction blocks xiaohongshu publish_state with 0 requests
    nowSpy.mockReturnValue(nowBase + PLATFORM_CONFIRM_TTL_MS + 60_000)
    fireEvent.click(screen.getByRole('button', { name: '记录为待审核' }))
    expect(await screen.findByText(/小红书官网登录确认已过期/)).toBeInTheDocument()
    expect(platformCalls.some(c => c.action === 'publish_state' && c.id === 'rec-xhs')).toBe(false)

    // 6. Account switch -> fresh valid confirmation on acct-xhs-only does NOT leak to acct-other
    nowSpy.mockReturnValue(nowBase)
    localStorage.setItem(
      'zs.platform.confirm.v1:acct-xhs-only',
      JSON.stringify({ xiaohongshu: { openedAt: new Date(nowBase).toISOString(), confirmedAt: new Date(nowBase).toISOString() } }),
    )
    activeScope = 'acct-other'
    window.dispatchEvent(new Event('zs-account-updated'))
    fireEvent.change(screen.getByLabelText('选择发布草稿'), { target: { value: 'd-xhs' } })
    expect(await screen.findByText(/当前账号尚未确认「小红书」官网登录/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '保存发布准备' })).toBeDisabled()
    expect(exportCalls).toHaveLength(0)
    expect(openPlatformCalls).toHaveLength(0)
  })

  it('#18 Web BillingView lottery restores latest valid prizeCode on cold open, handles empty history, account switch, refresh, and draw animation', async () => {
    const prizes = [
      { code: 'p5', name: '5 Credits', credits: 5, weight: 50 },
      { code: 'p1', name: '1 Credit', credits: 1, weight: 30 },
      { code: 'p20', name: '20 Credits', credits: 20, weight: 20 },
    ]
    const makeWallet = (
      userId: string,
      entries: Array<{ id: string; prizeCode?: string; prizeName: string; credits: number; status: string; rewardStatus: string; createdAt: string; expiresAt: string }>,
      drawsRemaining = 2,
    ) => ({
      userId,
      email: `${userId}@example.test`,
      displayName: userId,
      credits: { available: 100, frozen: 0, consumed: 0, expiringSoon: 0, expiringAt: null },
      subscription: { status: 'none' },
      catalog: { products: [], pricing: [] },
      ledger: { entries: [] },
      orders: { entries: [] },
      tasks: { entries: [] },
      lottery: { available: true, drawsRemaining, drawsUsed: entries.length, drawsExpired: 0, prizes },
      lotteryHistory: { entries },
    })

    const draw20 = {
      id: 'draw-20',
      prizeCode: 'p20',
      prizeName: '20 Credits',
      credits: 20,
      status: 'awarded',
      rewardStatus: 'posted',
      createdAt: '2026-12-22T01:00:00Z',
      expiresAt: '2027-01-21T01:00:00Z',
    }
    const draw1 = {
      id: 'draw-1',
      prizeCode: 'p1',
      prizeName: '1 Credit',
      credits: 1,
      status: 'awarded',
      rewardStatus: 'posted',
      createdAt: '2026-12-22T02:00:00Z',
      expiresAt: '2027-01-21T02:00:00Z',
    }
    const draw5 = {
      id: 'draw-5',
      prizeCode: 'p5',
      prizeName: '5 Credits',
      credits: 5,
      status: 'awarded',
      rewardStatus: 'posted',
      createdAt: '2026-12-22T03:00:00Z',
      expiresAt: '2027-01-21T03:00:00Z',
    }

    const postSpy = vi.spyOn(webApi, 'post').mockResolvedValue(draw5 as never)
    const reload = vi.fn(async () => undefined)
    const wheelDisc = () => screen.getByRole('region', { name: 'Credits 幸运转盘' }).querySelector('.zv-wheel-disc')!

    // 1. Cold open with persisted latest prizeCode 'p20' -> immediately aligned to p20 midpoint, not spinning, 0 draw calls
    const restored20 = wheelTarget(prizes, 'p20', 0)
    const { rerender } = render(
      <BillingView
        page="lottery"
        data={{ value: makeWallet('user-a', [draw20]) as never, busy: false, error: '', reload }}
      />,
    )
    expect(wheelDisc()).toHaveStyle({ transform: `rotate(${restored20}deg)` })
    expect(wheelDisc()).not.toHaveClass('spinning')
    expect(postSpy).not.toHaveBeenCalled()

    // 2. Refresh returns a new external draw (e.g. drawn on Desktop) -> updates pointer to 'p1' without spinning
    const restored1 = wheelTarget(prizes, 'p1', 0)
    rerender(
      <BillingView
        page="lottery"
        data={{ value: makeWallet('user-a', [draw1, draw20]) as never, busy: false, error: '', reload }}
      />,
    )
    expect(wheelDisc()).toHaveStyle({ transform: `rotate(${restored1}deg)` })
    expect(wheelDisc()).not.toHaveClass('spinning')

    // 3. On-page draw -> rotates clockwise from current angle (restored1 -> wheelTarget('p5', restored1)), spins across refresh, stops on transitionEnd
    const expectedAfterSpin = wheelTarget(prizes, 'p5', restored1)
    expect(expectedAfterSpin).toBeGreaterThan(restored1)
    reload.mockImplementationOnce(async () => {
      rerender(
        <BillingView
          page="lottery"
          data={{ value: makeWallet('user-a', [draw5, draw1, draw20], 1) as never, busy: false, error: '', reload }}
        />,
      )
    })
    fireEvent.click(screen.getByRole('button', { name: '抽奖' }))
    await waitFor(() => expect(wheelDisc()).toHaveStyle({ transform: `rotate(${expectedAfterSpin}deg)` }))
    expect(wheelDisc()).toHaveClass('spinning')
    fireEvent.transitionEnd(wheelDisc())
    await waitFor(() => expect(wheelDisc()).not.toHaveClass('spinning'))

    // 4. Switch to account B with no history -> resets cleanly to 0deg (no leftover user-a angle or spin)
    rerender(
      <BillingView
        page="lottery"
        data={{ value: makeWallet('user-b', []) as never, busy: false, error: '', reload }}
      />,
    )
    expect(wheelDisc()).toHaveStyle({ transform: 'rotate(0deg)' })
    expect(wheelDisc()).not.toHaveClass('spinning')

    // 5. Switch to account C with unknown/retired prizeCode -> stays safely at 0deg without throwing
    rerender(
      <BillingView
        page="lottery"
        data={{
          value: makeWallet('user-c', [{ ...draw20, id: 'legacy-unknown', prizeCode: 'retired_code' }]) as never,
          busy: false,
          error: '',
          reload,
        }}
      />,
    )
    expect(wheelDisc()).toHaveStyle({ transform: 'rotate(0deg)' })

    // 6. Delayed GET (>2100ms) after POST draw succeeds: spin finishes while wallet still holds old draw20 -> MUST stay on new draw5 & angle until new snapshot arrives!
    let resolveDelayedRefresh!: () => void
    const delayedRefresh = vi.fn(
      () =>
        new Promise<void>(resolve => {
          resolveDelayedRefresh = resolve
        }),
    )
    const restoredDelay20 = wheelTarget(prizes, 'p20', 0)
    const expectedDelayedSpin = wheelTarget(prizes, 'p5', restoredDelay20)
    rerender(
      <BillingView
        page="lottery"
        data={{ value: makeWallet('user-delay', [draw20], 2) as never, busy: false, error: '', reload: delayedRefresh }}
      />,
    )
    expect(wheelDisc()).toHaveStyle({ transform: `rotate(${restoredDelay20}deg)` })
    fireEvent.click(screen.getByRole('button', { name: '抽奖' }))
    await waitFor(() => expect(wheelDisc()).toHaveStyle({ transform: `rotate(${expectedDelayedSpin}deg)` }))
    expect(wheelDisc()).toHaveClass('spinning')
    // Spin ends BEFORE delayed GET finishes (wallet still holds old draw20): MUST NOT revert to draw20 or clear draw5!
    fireEvent.transitionEnd(wheelDisc())
    await waitFor(() => expect(wheelDisc()).not.toHaveClass('spinning'))
    expect(wheelDisc()).toHaveStyle({ transform: `rotate(${expectedDelayedSpin}deg)` })
    expect(screen.getByRole('status')).toHaveTextContent('5 Credits')

    // Now delayed GET finally arrives with [draw5, draw20] -> syncs smoothly without jumping or clearing result
    resolveDelayedRefresh()
    rerender(
      <BillingView
        page="lottery"
        data={{ value: makeWallet('user-delay', [draw5, draw20], 1) as never, busy: false, error: '', reload: delayedRefresh }}
      />,
    )
    expect(wheelDisc()).toHaveStyle({ transform: `rotate(${expectedDelayedSpin}deg)` })
    expect(screen.getByRole('status')).toHaveTextContent('5 Credits')

    // 7. Failed GET (both thrown AND useData-style swallowed data.error='当前 AI 服务不可用') after POST draw succeeds:
    //    MUST NOT display misleading AI error, MUST show wallet-refresh-pending notice, MUST block drawing again on stale tickets (4 -> 3), and recover once refresh succeeds!
    const postCountBeforeFail = postSpy.mock.calls.length
    const staleWalletFail = makeWallet('user-fail', [draw20], 4)
    const failingRefresh = vi.fn(async () => {
      // Simulate real useData behavior: sets data.error (503 provider_unavailable) and keeps old wallet (4 tickets) without throwing.
      rerender(
        <BillingView
          page="lottery"
          data={{ value: staleWalletFail as never, busy: false, error: '当前 AI 服务不可用，请查看任务记录。', reload: failingRefresh }}
        />,
      )
    })
    const expectedFailSpin = wheelTarget(prizes, 'p5', restoredDelay20)
    rerender(
      <BillingView
        page="lottery"
        data={{ value: staleWalletFail as never, busy: false, error: '', reload: failingRefresh }}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '抽奖' }))
    await waitFor(() => expect(wheelDisc()).toHaveStyle({ transform: `rotate(${expectedFailSpin}deg)` }))
    fireEvent.transitionEnd(wheelDisc())
    await waitFor(() => expect(wheelDisc()).not.toHaveClass('spinning'))
    expect(wheelDisc()).toHaveStyle({ transform: `rotate(${expectedFailSpin}deg)` })
    expect(screen.getByRole('status')).toHaveTextContent('5 Credits')
    // Must show truthful wallet-refresh-pending warning (NOT misleading AI error) and disable draw on stale tickets!
    expect(screen.queryByText(/当前 AI 服务不可用/)).not.toBeInTheDocument()
    expect(screen.getByText(/本次抽奖已成功，但钱包余额与剩余抽奖券待刷新/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '抽奖' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '抽奖' }))
    expect(postSpy.mock.calls.length).toBe(postCountBeforeFail + 1)

    // Click 刷新钱包 -> fresh snapshot arrives (drawsRemaining=3, draw5 in history, error='') -> warning clears and draw re-enables!
    failingRefresh.mockImplementationOnce(async () => {
      rerender(
        <BillingView
          page="lottery"
          data={{ value: makeWallet('user-fail', [draw5, draw20], 3) as never, busy: false, error: '', reload: failingRefresh }}
        />,
      )
    })
    const retryWalletBtn = await screen.findByRole('button', { name: /刷新钱包/ })
    fireEvent.click(retryWalletBtn)
    await waitFor(() => expect(screen.queryByText(/本次抽奖已成功，但钱包余额与剩余抽奖券待刷新/)).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: '抽奖' })).not.toBeDisabled()
    expect(wheelDisc()).toHaveStyle({ transform: `rotate(${expectedFailSpin}deg)` })
  })
})
