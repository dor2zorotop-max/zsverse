import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { LibraryAccount, useLibraryFolders } from './LibraryFolders'

vi.mock('../web/siteLocale', () => ({ useSiteLanguage: () => ({language:'zh-CN'}) }))

const rows = [{id:'__proto__', title:'旧稿'}, {id:'B', title:'新稿'}]
function Shelf({cloud}:{cloud:boolean}) {
  const folders = useLibraryFolders(cloud ? 'cloud-draft' : 'local-draft')
  return <>
    {folders.bar(rows, row => row.title)}
    {folders.filter(rows).map(row => <article key={row.id}>{row.title}{folders.move(row.id,row.title)}</article>)}
  </>
}

it('preserves original ids across reload, separates accounts and sources and keeps content after removal', async () => {
  const ui = (account:string, cloud=false) => <LibraryAccount.Provider value={account}><Shelf cloud={cloud}/></LibraryAccount.Provider>
  const first = render(ui('a'))
  const click = (name:string) => fireEvent.click(screen.getByRole('button',{name}))
  const confirm = async (name:string | RegExp) => {
    const dialog = within(await screen.findByRole('dialog'))
    fireEvent.click(dialog.getByRole('button',{name}))
  }
  click('移至文件夹 · 旧稿')
  await confirm('新建文件夹')
  fireEvent.change(screen.getByLabelText('文件夹名称'),{target:{value:'作品'}})
  await confirm(/保\s*存/)
  first.unmount()
  const next = render(ui('b'))
  expect(screen.queryByTitle('作品')).toBeNull()
  next.rerender(ui('a',true))
  expect(screen.queryByTitle('作品')).toBeNull()
  next.rerender(ui('a'))
  fireEvent.click(screen.getByTitle('作品'))
  expect(screen.getAllByRole('article')).toHaveLength(1)
  expect(screen.getByRole('article')).toHaveTextContent('旧稿')
  click('重命名')
  fireEvent.change(screen.getByLabelText('文件夹名称'),{target:{value:'备份'}})
  await confirm(/保\s*存/)
  expect(screen.getByTitle('备份')).toHaveAttribute('aria-pressed','true')
  click('移除文件夹')
  await confirm('移除文件夹')
  click('未分类')
  expect(screen.getAllByRole('article')).toHaveLength(2)
})
