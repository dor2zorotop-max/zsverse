import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Asset, ReferenceImageInput } from '../../types'
import { ReferenceImageManager } from './ReferenceImageManager'

const mocks = vi.hoisted(() => ({
  listAssets: vi.fn(),
  readAssetPreview: vi.fn().mockResolvedValue('data:image/png;base64,AA=='),
  importAssets: vi.fn(),
}))

const assets: Asset[] = Array.from({ length: 8 }, (_, index) => ({
  id: `asset-${index}`,
  productId: null,
  productSku: null,
  productTitle: null,
  localPath: `D:\\data\\assets\\参考图-${index}.png`,
  originalName: `参考图-${index}.png`,
  assetType: 'image',
  mimeType: 'image/png',
  origin: 'imported',
  sizeBytes: 100,
  createdAt: '2026-08-12T00:00:00Z',
  provider: null,
  model: null,
  productImageRole: null,
  actualSize: null,
  finalSize: null,
  rawPath: null,
  finalPath: null,
  postProcessed: false,
}))

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('../../components/ToastContext', () => ({ useToast: () => ({ notify: vi.fn() }) }))
vi.mock('../../services/ipc', () => ({ api: mocks, asAppError: (error: unknown) => error }))
vi.mock('@tauri-apps/plugin-opener', () => ({ openPath: vi.fn() }))
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }))

describe('ReferenceImageManager', () => {
  it('edits roles and notes, reorders, and unlinks without deleting assets', async () => {
    mocks.listAssets.mockResolvedValue(assets)
    const onChange = vi.fn()
    const value: ReferenceImageInput[] = [
      { assetId: 'asset-0', role: 'product', sortOrder: 0, note: '' },
      { assetId: 'asset-1', role: 'style', sortOrder: 1, note: '' },
    ]
    render(<ReferenceImageManager value={value} onChange={onChange} />)
    expect(await screen.findByText('参考图-0.png')).toBeInTheDocument()
    fireEvent.change(screen.getAllByRole('combobox')[0]!, { target: { value: 'subject' } })
    expect(onChange).toHaveBeenLastCalledWith(expect.arrayContaining([expect.objectContaining({ assetId: 'asset-0', role: 'subject' })]))
    fireEvent.change(screen.getAllByPlaceholderText('m3e.references.notePlaceholder')[0]!, { target: { value: 'main dish' } })
    expect(onChange).toHaveBeenLastCalledWith(expect.arrayContaining([expect.objectContaining({ note: 'main dish' })]))
    fireEvent.click(screen.getAllByTitle('m3e.references.moveDown')[0]!)
    expect(onChange.mock.calls.at(-1)?.[0][0].assetId).toBe('asset-1')
    fireEvent.click(screen.getAllByTitle('m3e.references.remove')[0]!)
    expect(onChange).toHaveBeenLastCalledWith([{ assetId: 'asset-1', role: 'style', sortOrder: 0, note: '' }])
  })

  it('disables add actions at the eight-reference limit', async () => {
    mocks.listAssets.mockResolvedValue(assets)
    const value = assets.map((asset, index) => ({ assetId: asset.id, role: 'other' as const, sortOrder: index, note: '' }))
    render(<ReferenceImageManager value={value} onChange={vi.fn()} />)
    expect(await screen.findByText('8 / 8')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'm3e.references.addComputer' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'm3e.references.addAssets' })).toBeDisabled()
  })

  it('imports dropped image files into the managed asset collection', async () => {
    mocks.listAssets.mockResolvedValue([])
    mocks.importAssets.mockResolvedValue([assets[0]])
    const onChange = vi.fn()
    render(<ReferenceImageManager value={[]} onChange={onChange} />)
    const dropzone = await screen.findByRole('generic', { name: 'm3e.references.dropHint' })
    const file = new File(['image'], 'drop.png', { type: 'image/png' })
    Object.defineProperty(file, 'path', { value: 'D:\\drop.png' })
    fireEvent.drop(dropzone, { dataTransfer: { files: [file] } })
    await vi.waitFor(() => expect(mocks.importAssets).toHaveBeenCalledWith(['D:\\drop.png']))
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledWith([expect.objectContaining({ assetId: 'asset-0', sortOrder: 0 })]))
  })
})
