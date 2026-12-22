import './zs-plan-ribbon.css'
import { useEffect, useState } from 'react'
import {
  BookOpen, CircleCheck, FileText, Image, MessageSquare,
  Plus, ScanSearch, Send, ShoppingBag, Sparkles,
} from 'lucide-react'
import { http, type Account, type accountApi } from './api'
import type { ZsCardInfo } from '../features/billing/wallet'
import { creditPackMeta as skuLabels } from '../features/billing/creditPacks'
import { PackMotion } from '../features/billing/PackMotion'
import { ZsMemberCard } from '../components/ZsMemberCard'
import { readWelcomeStatus, welcomeTerms } from './WelcomeOffer'
import { useData } from './shared'
import { useSiteLanguage, type Translation } from './siteLocale'

const faq: ReadonlyArray<readonly [Translation, Translation]> = [
  [['需要订阅吗？', 'Do I need a subscription?'], ['按需充值，无自动续费，无隐藏绑定。', 'Top up when you need credits. No automatic renewal.']],
  [['新用户 50 Credits 开放了吗？', 'Are the 50 welcome credits available?'], ['活动尚未开放。开放后，符合条件的新账户完成身份验证并登录，可领取一次。', 'The offer is pending. Once available, eligible new accounts can claim it once after verification and sign-in.']],
  [['如何使用 Credits？', 'How do I use credits?'], ['按任务实际报价计费，消耗随任务、输入和输出而变。', 'Each task is billed at its actual quote. Usage varies by task, input, and output.']],
  [['额度不足怎么办？', 'What if my balance is too low?'], ['先核对任务报价，再充值并重新提交需要的任务。', 'Check the quote, top up, then submit the task when ready.']],
  [['Web 和 Windows 可以共用吗？', 'Can I use the same account on Web and Windows?'], ['同一账户共享额度和已同步资料。本地导出文件保存在原设备。', 'Your account shares credits and synced content. Local exports stay on their device.']],
  [['可以买多份吗？', 'Can I buy multiple packs?'], ['可选择 1–20 份，每份分别在支付宝确认。', 'Choose 1–20 packs and confirm each payment separately in Alipay.']],
  [['失败或退款怎么办？', 'How do failures and refunds work?'], ['在钱包查看原订单或任务的实际状态，并按对应规则联系支持。', 'Check the original payment or task in your wallet and contact support according to its rules.']],
  [['体验额度和充值额度有何区别？', 'How do trial and purchased credits differ?'], ['体验额度来自活动，充值额度来自付款。来源以账户明细为准。', 'Trial credits come from the offer. Purchased credits come from payments. Check your wallet for the source.']],
]

const businessTools = [
  { icon: ShoppingBag, label: ['闲鱼运营', 'Xianyu Ops'] },
  { icon: BookOpen, label: ['小红书运营', 'Xiaohongshu Ops'] },
  { icon: ScanSearch, label: ['市场研究', 'Market Research'] },
  { icon: Sparkles, label: ['内容创作', 'Copywriting'] },
  { icon: MessageSquare, label: ['智枢 AI 助手', 'ZS AI Assistant'] },
  { icon: Image, label: ['Image Studio', 'Image Studio'] },
  { icon: FileText, label: ['内容库', 'Content Library'] },
  { icon: Send, label: ['智能发布', 'Smart Publishing'] },
] as const

type Catalog = Awaited<ReturnType<typeof accountApi.wallet>>['catalog']

const fallbackProducts: Catalog['products'] = [
  { sku: 'ZV-C100', skuVersion: 'ZV-C100-v1', kind: 'credit_pack', name: '体验包', amountMinor: 990, currency: 'CNY', credits: 100, bonusCredits: 0, validityDays: null },
  { sku: 'ZV-C500', skuVersion: 'ZV-C500-v1', kind: 'credit_pack', name: '标准包', amountMinor: 4500, currency: 'CNY', credits: 500, bonusCredits: 0, validityDays: null },
  { sku: 'ZV-C1000', skuVersion: 'ZV-C1000-v1', kind: 'credit_pack', name: '常用包', amountMinor: 8500, currency: 'CNY', credits: 1000, bonusCredits: 0, validityDays: null },
  { sku: 'ZV-C3000', skuVersion: 'ZV-C3000-v1', kind: 'credit_pack', name: '进阶包', amountMinor: 23900, currency: 'CNY', credits: 3000, bonusCredits: 0, validityDays: null },
  { sku: 'ZV-C10000', skuVersion: 'ZV-C10000-v1', kind: 'credit_pack', name: '商业包', amountMinor: 69900, currency: 'CNY', credits: 10000, bonusCredits: 0, validityDays: null },
]

export function ZsPlan({
  checkout,
  user,
  walletBalance,
  zsCard,
  onSignIn,
}: {
  checkout: (sku: string, quantity: number) => void
  user?: Account
  walletBalance?: number | null
  zsCard?: ZsCardInfo | null
  onSignIn?: () => void
}) {
  const { language, copy } = useSiteLanguage()
  const [products, setProducts] = useState<Catalog['products']>()
  const [error, setError] = useState(false)
  const { value: welcomeOpen } = useData(readWelcomeStatus)
  useEffect(() => {
    let active = true
    void http<Pick<Catalog, 'products'>>('/v1/catalog/public')
      .then(result => { if (active) setProducts(result.products) })
      .catch(() => { if (active) { setError(true); setProducts(fallbackProducts) } })
    return () => { active = false }
  }, [])
  const [quantities, setQuantities] = useState<Record<string, string>>({})
  const price = new Intl.NumberFormat(language, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const amount = new Intl.NumberFormat(language)
  const visibleProducts = Object.keys(skuLabels).flatMap(sku =>
    (products ?? []).filter(product => product.sku === sku && product.currency === 'CNY'),
  )

  return (
    <main className="zv-plan">
      <header className="zv-plan-intro">
        <h1>ZS Plan</h1>
        <p>
          {language === 'zh-CN'
            ? <>用 AI <em>研究</em>、<em>创作</em>、<em>做图</em>，按需充值。</>
            : <>AI for <em>research</em>, <em>writing</em>, and <em>images</em>.</>}
        </p>
        <div className="zs-plan-ribbon">
          {[0, 1].map(row => (
            <ul key={row} className="zv-plan-features" aria-hidden={row === 1}>
              {businessTools.map(({ icon: Icon, label }) => (
                <li key={label[1]}><Icon size={14} aria-hidden="true" />{copy(label)}</li>
              ))}
            </ul>
          ))}
        </div>
      </header>

      <section className="zv-plan-grid" aria-label={copy(['充值套餐', 'Credit packs'])}>
        {visibleProducts.map(product => {
          const sku = product.sku!
          const meta = skuLabels[sku]!
          const quantity = quantities[sku] ?? '1'
          const count = Number(quantity)
          const valid = Number.isInteger(count) && count >= 1 && count <= 20
          const featured = meta.featured
          return (
            <article key={product.skuVersion} data-pack={sku} className={featured ? 'featured' : undefined}>
              <PackMotion sku={sku} featured={featured} />
              <div className="zv-plan-card-head">
                <h2>{copy(meta.name)}</h2>
                {meta.tag && <span className="zv-plan-badge">{copy(meta.tag)}</span>}
              </div>
              <strong className="zv-plan-price">
                <small>{language === 'zh-CN' ? '¥' : 'CNY'}</small> {price.format(product.amountMinor / 100)}
              </strong>
              <label className="zv-plan-quantity">
                {copy(['份数', 'Quantity'])}
                <input type="number" min="1" max="20" step="1" value={quantity} onChange={e => setQuantities({ ...quantities, [sku]: e.target.value })} />
              </label>
              {valid && count > 1 && (
                <p className="zv-plan-subtotal">
                  {copy(['合计', 'Total'])} ¥{price.format(product.amountMinor * count / 100)} · {amount.format(product.credits * count)} Credits
                </p>
              )}
              <button className={featured ? 'primary' : undefined} disabled={!valid} onClick={() => checkout(sku, count)}>
                {copy(['选择套餐', 'Choose pack'])}
              </button>
              <div className="zv-plan-entitlement">
                <p>{amount.format(product.credits)} Credits</p>
                <span><CircleCheck size={15} aria-hidden="true" />{copy(['各项 AI 任务通用', 'Use across AI tasks'])}</span>
                <span><CircleCheck size={15} aria-hidden="true" />{copy(['Web 与 Windows 双端共享', 'Synced on Web & Windows'])}</span>
              </div>
            </article>
          )
        })}
        {!products && <p role="status">{copy(['正在加载套餐…', 'Loading credit packs…'])}</p>}
        {error && <p role="status" className="zv-plan-fallback-note">{copy(['当前展示标准参考档位，实际购买以登录后工作台实时目录为准。', 'Showing standard reference packs; live pricing applies after sign-in.'])}</p>}
      </section>

      {/* #5 ZS Card Electronic Membership Showcase */}
      <section className="zv-plan-card-showcase" aria-label={copy(['专有 ZS Card 电子会员卡', 'Exclusive ZS Card'])}>
        <ZsMemberCard
          card={zsCard}
          nickname={user?.displayName}
          account={user?.email}
          balance={walletBalance}
          preview={!user}
          onCta={!user ? onSignIn : undefined}
        />
        <div className="zv-plan-card-copy">
          <h2>{user ? copy(['您的专有 ZS Card', 'Your Exclusive ZS Card']) : copy(['注册即获专有编号 ZS Card', 'Claim Your Numbered ZS Card'])}</h2>
          <p>
            {user
              ? copy(['卡面实时同步您的账号编号与可用 Credits 余额，Web 端与 Windows 客户端通用。移动鼠标可体验金属微倾光影。', 'Live-synced with your account ID and Credits balance across Web and Windows. Tilt with your cursor to explore the metallic finish.'])
              : copy(['每位新用户注册即可自动获得后台唯一绑定的编号电子会员卡（No. | 000001 起），集中管理各项 AI 任务额度。', 'Every new member receives a backend-bound numbered electronic card unifying credits across AI tasks.'])}
          </p>
          <ul className="zv-plan-card-perks">
            <li><CircleCheck size={15} aria-hidden="true" />{copy(['唯一编号与账号深度绑定', 'Unique ID bound to account'])}</li>
            <li><CircleCheck size={15} aria-hidden="true" />{copy(['Web / Windows 双端余额实时同步', 'Real-time Web & Windows sync'])}</li>
            <li><CircleCheck size={15} aria-hidden="true" />{copy(['按实际报价计费，无自动续费', 'Pay per quote, no auto-renewal'])}</li>
            <li><CircleCheck size={15} aria-hidden="true" />{copy(['支付宝官方安全收银台到账', 'Official Alipay checkout'])}</li>
          </ul>
        </div>
      </section>

      <section className="zv-plan-faq">
        <h2>{copy(['常见问题', 'Frequently asked questions'])}</h2>
        {faq.map(([question, answer], index) => (
          <details key={question[1]}>
            <summary>{copy(question)}<Plus size={18} aria-hidden="true" /></summary>
            <p>
              {index === 1 && welcomeOpen !== false
                ? copy(welcomeOpen ? welcomeTerms : ['暂时无法确认活动状态。', 'Offer availability is currently unknown.'])
                : copy(answer)}{' '}
              {index === 2 && <a href="/docs/?chapter=credits">{copy(['查看 Credits 使用说明', 'Read the credits guide'])}</a>}
            </p>
          </details>
        ))}
      </section>
    </main>
  )
}
