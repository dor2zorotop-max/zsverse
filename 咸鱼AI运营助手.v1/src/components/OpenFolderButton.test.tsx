import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { OpenFolderButton } from './OpenFolderButton'
const open = vi.hoisted(() => vi.fn())
vi.mock('../services/ipc', () => ({ api: { openLocalFolder: open }, asAppError: (error: unknown) => error }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => ({ 'folders.notFound': '该文件夹尚不存在。', 'folders.openFailed': '无法打开该文件夹，请确认路径是否存在或稍后重试。' }[key] ?? key) }) }))
describe('Open folder', () => {
  it('passes Chinese paths with spaces as a literal IPC argument', async () => {
    open.mockResolvedValue(undefined)
    render(<OpenFolderButton path="D:/数据/with spaces" />)
    fireEvent.click(screen.getByRole('button'))
    await waitFor(() => expect(open).toHaveBeenCalledWith('D:/数据/with spaces', false))
  })
  it('shows a missing folder and creates it only after a second click', async () => {
    open.mockRejectedValueOnce({ code: 'FOLDER_NOT_FOUND', messageKey: 'folders.notFound', detail: 'D:/数据/exports' }).mockResolvedValueOnce(undefined)
    render(<OpenFolderButton path="D:/数据/exports" />)
    fireEvent.click(screen.getByRole('button'))
    expect(await screen.findByText('该文件夹尚不存在。')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'folders.createAndOpen' }))
    await waitFor(() => expect(open).toHaveBeenLastCalledWith('D:/数据/exports', true))
  })
  it('shows a friendly error with collapsed technical details', async () => {
    open.mockRejectedValueOnce({ code: 'FOLDER_OPEN_FAILED', messageKey: 'folders.openFailed', detail: 'D:/数据' })
    render(<OpenFolderButton path="D:/数据" />)
    fireEvent.click(screen.getByRole('button'))
    await screen.findByText('无法打开该文件夹，请确认路径是否存在或稍后重试。')
    expect(document.querySelector('details')).not.toHaveAttribute('open')
  })
})
