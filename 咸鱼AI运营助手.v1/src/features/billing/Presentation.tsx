import {label as uiLabel} from '../../web/siteLocale'
import type { ReactNode } from 'react'
import type { Product } from './wallet'

const creditFormat = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
export const creditsLabel = (value: number) => creditFormat.format(value)
export function productLabel(version: string | undefined, products: Product[]) {
 return products.find(p => p.skuVersion === version)?.name || (version ? '历史套餐' : '未订阅')
}
export function RecordDetails({ children }: { children: ReactNode }) {
 return <details className="wallet-details"><summary>{uiLabel("查看详情")}</summary><div>{children}</div></details>
}
export function SectionHeading({ title, description }: { title: string; description?: string }) {
 return <div className="wallet-section-title"><div><h3>{title}</h3>{description && <p>{description}</p>}</div></div>
}
export function MetricCard({ label, value, primary = false }: { label: string; value: number | null; primary?: boolean }) {
 return <div className={primary ? 'wallet-card-primary' : ''}><small>{label}</small><strong>{value === null ? uiLabel("待刷新") : creditsLabel(value)}</strong>{value !== null && <span>Credits</span>}</div>
}
