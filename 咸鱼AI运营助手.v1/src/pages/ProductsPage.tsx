import { ActionButton } from '../components/GlassControls'
import { ExternalLink, Eye, Plus, Search, PackageOpen, Pencil } from 'lucide-react'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '../components/EmptyState'
import { Modal } from '../components/Modal'
import { PageHeader } from '../components/PageHeader'
import { useToast } from '../components/ToastContext'
import { SocialPostDetails } from '../features/research/SocialPostDetails'
import type { AcquisitionContentItem, TargetPlatform } from '../types'
import { ProductDetailsModal } from '../features/products/ProductDetailsModal'
import { api, asAppError } from '../services/ipc'
import type { ImageStudioSeed, Product, ProductDetail, ProductInput, ProductStatus } from '../types'
import { formatDate } from '../utils/format'

const emptyForm: ProductInput = {
  id: null,
  sku: '',
  category: '',
  title: '',
  description: '',
  price: 0,
  status: 'draft',
}

export function ProductsPage({ openProductId = null, onGenerateImage, openSocialId = null, onOpenPublish }: { openSocialId?: string | null; onOpenPublish?: (id: string) => void; openProductId?: string | null; onGenerateImage?: (seed: ImageStudioSeed) => void }) {
  const { t, i18n } = useTranslation()
  const { notify } = useToast()
  const [products, setProducts] = useState<Product[]>([])
  const [items, setItems] = useState<AcquisitionContentItem[]>([])
  const [tab, setTab] = useState<'all' | TargetPlatform>('all')
  const [socialId, setSocialId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [form, setForm] = useState<ProductInput | null>(null)
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)
  const [detail, setDetail] = useState<ProductDetail | null>(null)

  useEffect(() => { if (openSocialId) setSocialId(openSocialId) }, [openSocialId])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [nextProducts, nextItems] = await Promise.all([api.listProducts(), api.listAcquisitionContentItems()])
      setProducts(nextProducts); setItems(nextItems)
    } catch (error) {
      const parsed = asAppError(error)
      notify(t(parsed.messageKey), 'error')
    } finally {
      setLoading(false)
    }
  }, [notify, t])

  useEffect(() => { void load() }, [load])

  const openDetail = useCallback(async (id: string) => {
    try {
      setDetail(await api.getProductDetail(id))
    } catch (error) {
      notify(t(asAppError(error).messageKey), 'error')
    }
  }, [notify, t])

  useEffect(() => {
    if (openProductId) void openDetail(openProductId)
  }, [openDetail, openProductId])

  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase()
    if (!query) return products
    return products.filter((product) =>
      [product.sku, product.title, product.category]
        .some((value) => value.toLocaleLowerCase().includes(query)),
    )
  }, [products, search])

  const visibleItems = items.filter(item => (tab === 'all' || item.platform === tab) && [item.title, item.topic, item.serviceType].some(value => value?.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())))
  const edit = (product: Product) => {
    setForm({
      id: product.id,
      sku: product.sku,
      category: product.category,
      title: product.title,
      description: product.description,
      price: product.price,
      status: product.status,
    })
  }

  const save = async () => {
    if (!form) return
    if (!form.sku.trim() || !form.title.trim()) {
      notify(t('errors.requiredFields'), 'error')
      return
    }
    setSaving(true)
    try {
      await api.saveProduct(form)
      notify(t('products.saveSuccess'), 'success')
      setForm(null)
      await load()
    } catch (error) {
      const parsed = asAppError(error)
      notify(`${t(parsed.messageKey)}${parsed.detail ? ` ${parsed.detail}` : ''}`, 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="page">
      <PageHeader
        title={t('c1.library')}
        subtitle={t('c1.librarySubtitle')}
        actions={
          <ActionButton className="button button-primary" type="button" onClick={() => setForm({ ...emptyForm })}>
            <Plus size={16} /> {t('products.new')}
          </ActionButton>
        }
      />
      <div className="ai-mode-tabs" role="tablist">{(['all', 'xianyu', 'xiaohongshu'] as const).map(value => <ActionButton key={value} type="button" role="tab" aria-selected={tab === value} className={tab === value ? 'active' : ''} onClick={() => setTab(value)}>{t('c1.libraryTabs.' + value)}</ActionButton>)}</div>
      <label className="search-field"><Search size={16} /><input aria-label={t('c1.searchContent')} placeholder={t('c1.searchContent')} value={search} onChange={e => setSearch(e.target.value)} /></label>
      {!loading && tab !== 'xianyu' ? <div className="table-wrap"><table><thead><tr><th>{t('products.titleField')}</th><th>{t('researchWorkspace.platform')}</th><th>{t('researchWorkspace.topic')}</th><th>{t('c1.source')}</th><th>{t('products.status')}</th><th>{t('products.updated')}</th></tr></thead><tbody>{visibleItems.map(item => <tr key={item.contentKind + item.id}><td><ActionButton className="link-button" onClick={() => item.contentKind === 'product' ? void openDetail(item.id) : setSocialId(item.id)}>{item.title}</ActionButton></td><td>{t('researchWorkspace.platforms.' + item.platform)}</td><td>{item.topic || (item.serviceType ? t('c1.services.' + item.serviceType, { defaultValue: item.serviceType }) : '—')}</td><td>{t('c1.sources.' + item.sourceType)}</td><td>{t('c2.statuses.' + item.status, { defaultValue: item.status })}</td><td>{formatDate(item.updatedAt, i18n.language)}</td></tr>)}</tbody></table>{!visibleItems.length ? <p>{t('c1.noContent')}</p> : null}</div> : null}
      {tab === 'xianyu' && products.length > 0 ? (
        <div className="toolbar-row">
          <label className="search-field">
            <Search size={16} />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t('products.search')} />
          </label>
          <span className="record-count">{filtered.length}</span>
        </div>
      ) : null}

      {loading ? <div className="loading-row">{t('common.loading')}</div> : null}
      {!loading && tab === 'xianyu' && products.length === 0 ? (
        <EmptyState
          icon={PackageOpen}
          title={t('products.emptyTitle')}
          body={t('products.emptyBody')}
          action={<ActionButton className="button button-primary" type="button" onClick={() => setForm({ ...emptyForm })}><Plus size={16} /> {t('products.new')}</ActionButton>}
        />
      ) : null}
      {!loading && tab === 'xianyu' && products.length > 0 ? (
        <div className="table-wrap">
          <table>
            <thead><tr><th>{t('products.sku')}</th><th>{t('products.titleField')}</th><th>{t('products.category')}</th><th>{t('products.price')}</th><th>{t('products.contentStatus')}</th><th>{t('products.publishStatus')}</th><th>{t('products.updated')}</th><th><span className="sr-only">{t('common.edit')}</span></th></tr></thead>
            <tbody>
              {filtered.map((product) => (
                <tr key={product.id}>
                  <td className="mono-cell">{product.sku}</td>
                  <td className="title-cell">{product.title}</td>
                  <td>{product.category || '—'}</td>
                  <td>¥ {product.price.toFixed(2)}</td>
                  <td><span className={`status status-${product.status}`}>{t(`products.${product.status}`)}</span></td>
                  <td><div className="product-publish-cell"><span className={`status ${product.publishStatus === 'published' ? 'status-active' : 'status-draft'}`}>{product.publishStatus === 'published' ? t('products.published') : t('products.notPublished')}</span>{product.publishedAt ? <small>{formatDate(product.publishedAt, i18n.language)}</small> : null}{product.publishedUrl ? <ActionButton className="link-button" type="button" onClick={() => void openUrl(product.publishedUrl!).catch(() => notify(t('errors.openExternalFailed'), 'error'))}><ExternalLink size={13} />{t('products.openPublished')}</ActionButton> : null}</div></td>
                  <td>{formatDate(product.updatedAt, i18n.language)}</td>
                  <td><div className="table-actions"><ActionButton className="icon-button" type="button" onClick={() => void openDetail(product.id)} title={t('m2.products.openDetails')}><Eye size={16} /></ActionButton><ActionButton className="icon-button" type="button" onClick={() => edit(product)} title={t('common.edit')}><Pencil size={16} /></ActionButton></div></td>
                </tr>
              ))}
            </tbody>
          </table>
          {filtered.length === 0 ? <p className="no-results">{t('products.search')}</p> : null}
        </div>
      ) : null}

      {form ? (
        <Modal
          title={form.id ? t('products.editTitle') : t('products.createTitle')}
          onClose={() => setForm(null)}
          footer={
            <><ActionButton className="button button-secondary" type="button" onClick={() => setForm(null)}>{t('common.cancel')}</ActionButton><ActionButton className="button button-primary" type="button" disabled={saving} onClick={() => void save()}>{saving ? t('common.saving') : t('common.save')}</ActionButton></>
          }
        >
          <form className="form-grid" onSubmit={(event) => { event.preventDefault(); void save() }}>
            <label><span>{t('products.sku')} *</span><input autoFocus value={form.sku} maxLength={80} onChange={(event) => setForm({ ...form, sku: event.target.value })} /></label>
            <label><span>{t('products.category')}</span><input value={form.category} maxLength={120} onChange={(event) => setForm({ ...form, category: event.target.value })} /></label>
            <label className="field-wide"><span>{t('products.titleField')} *</span><input value={form.title} maxLength={240} onChange={(event) => setForm({ ...form, title: event.target.value })} /></label>
            <label className="field-wide"><span>{t('products.description')}</span><textarea rows={6} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></label>
            <label><span>{t('products.price')}</span><input type="number" min="0" step="0.01" value={form.price} onChange={(event) => setForm({ ...form, price: Number(event.target.value) })} /></label>
            <label><span>{t('products.status')}</span><select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value as ProductStatus })}><option value="draft">{t('products.draft')}</option><option value="active">{t('products.active')}</option><option value="archived">{t('products.archived')}</option></select></label>
          </form>
        </Modal>
      ) : null}
      {socialId ? <SocialPostDetails onOpenPublish={onOpenPublish} id={socialId} onClose={() => setSocialId(null)} onChanged={load} onGenerateImage={onGenerateImage} /> : null}
      {detail ? <ProductDetailsModal detail={detail} onClose={() => setDetail(null)} onGenerateImage={onGenerateImage} /> : null}
    </div>
  )
}
