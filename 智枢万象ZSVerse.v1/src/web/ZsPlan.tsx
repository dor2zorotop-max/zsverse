import {useEffect, useState} from 'react'
import {CircleCheck, Image, MessageSquare, Plus, Search} from 'lucide-react'
import {http, type accountApi} from './api'
import {readWelcomeStatus, welcomeTerms} from './WelcomeOffer'
import {useData} from './shared'
import {useSiteLanguage, type Translation} from './siteLocale'

const faq: ReadonlyArray<readonly [Translation, Translation]> = [
  [['需要订阅吗？','Do I need a subscription?'],['按需充值，无自动续费。','Top up when you need credits. There is no automatic renewal.']],
  [['新用户 50 Credits 开放了吗？','Are the 50 welcome credits available?'],['活动尚未开放。开放后，符合条件的新账户完成身份验证并登录，可领取一次。','The offer is pending. Once available, eligible new accounts can claim it once after verification and sign-in.']],
  [['如何使用 Credits？','How do I use credits?'],['按任务实际报价计费，消耗随任务、输入和输出而变。','Each task is billed at its actual quote. Usage varies by task, input, and output.']],
  [['额度不足怎么办？','What if my balance is too low?'],['先核对任务报价，再充值并重新提交需要的任务。','Check the quote, top up, then submit the task when ready.']],
  [['Web 和 Windows 可以共用吗？','Can I use the same account on Web and Windows?'],['同一账户共享额度和已同步资料。本地导出文件保存在原设备。','Your account shares credits and synced content. Local exports stay on their device.']],
  [['可以买多份吗？','Can I buy multiple packs?'],['可选择 1–20 份，每份分别在支付宝确认。','Choose 1–20 packs and confirm each payment separately in Alipay.']],
  [['失败或退款怎么办？','How do failures and refunds work?'],['在钱包查看原订单或任务的实际状态，并按对应规则联系支持。','Check the original payment or task in your wallet and contact support according to its rules.']],
  [['体验额度和充值额度有何区别？','How do trial and purchased credits differ?'],['体验额度来自活动，充值额度来自付款。来源以账户明细为准。','Trial credits come from the offer. Purchased credits come from payments. Check your wallet for the source.']],
]
const skuLabels: Record<string,Translation> = {
  'ZV-C100':['体验包','Starter'], 'ZV-C500':['标准包','Standard'],
  'ZV-C1000':['常用包','Plus'], 'ZV-C3000':['进阶包','Pro'], 'ZV-C10000':['商业包','Business'],
}
const planFeatures = [
  {icon: MessageSquare, label: ['智枢 AI 助手','AI Assistant']},
  {icon: Image, label: ['Image Studio','Image Studio']},
  {icon: Search, label: ['市场研究','Market research']},
] as const
type Catalog = Awaited<ReturnType<typeof accountApi.wallet>>['catalog']

export function ZsPlan({checkout}: {checkout:(sku:string,quantity:number)=>void}) {
  const {language,copy} = useSiteLanguage()
  const [products,setProducts] = useState<Catalog['products']>()
  const [error,setError] = useState(false)
  const {value:welcomeOpen} = useData(readWelcomeStatus)
  useEffect(()=>{
    let active = true
    void http<Pick<Catalog,'products'>>('/v1/catalog/public').then(result=>{
      if (active) setProducts(result.products)
    }).catch(()=>{ if (active) setError(true) })
    return ()=>{active=false}
  },[])
  const [quantities,setQuantities] = useState<Record<string,string>>({})
  const price = new Intl.NumberFormat(language,{minimumFractionDigits:2,maximumFractionDigits:2})
  const amount = new Intl.NumberFormat(language)
  return <main className="zv-plan">
    <header className="zv-plan-intro">
      <h1>ZS Plan</h1>
      <p>{language==='zh-CN' ? <>用 AI <em>研究</em>、<em>创作</em>、<em>做图</em>，按需充值。</> : <>AI for <em>research</em>, <em>writing</em>, and <em>images</em>.</>}</p>
      <ul className="zv-plan-features">
        {planFeatures.map(({icon:Icon,label})=><li key={label[1]}><Icon size={15} aria-hidden="true"/>{copy(label)}</li>)}
      </ul>
    </header>
    <section className="zv-plan-grid" aria-label={copy(['充值套餐','Credit packs'])}>
      {products?.filter(p=>p.sku && skuLabels[p.sku] && p.currency==='CNY').map(product=>{
        const sku = product.sku!
        const quantity = quantities[sku] ?? '1'
        const count = Number(quantity)
        const valid = Number.isInteger(count) && count>=1 && count<=20
        return <article key={product.skuVersion}>
        <h2>{copy(skuLabels[product.sku!]!)}</h2>
        <strong className="zv-plan-price"><small>{language==='zh-CN'?'¥':'CNY'}</small> {price.format(product.amountMinor/100)}</strong>
        <label className="zv-plan-quantity">{copy(['份数','Quantity'])}
          <input type="number" min="1" max="20" step="1" value={quantity} onChange={e=>setQuantities({...quantities,[sku]:e.target.value})}/>
        </label>
        {valid && count>1 && <p>{copy(['合计','Total'])} CNY {price.format(product.amountMinor*count/100)} · {amount.format(product.credits*count)} Credits</p>}
        <button disabled={!valid} onClick={()=>checkout(sku,count)}>{copy(['选择套餐','Choose pack'])}</button>
        <div className="zv-plan-entitlement"><p>{amount.format(product.credits)} Credits</p><span><CircleCheck size={15} aria-hidden="true"/>{copy(['使用全套 AI 功能','Access to all AI tools'])}</span></div>
      </article>})}
      {!products && <p role="status">{error ? copy(['暂时无法加载套餐。','Credit packs are temporarily unavailable.']) : copy(['正在加载套餐…','Loading credit packs…'])}</p>}
    </section>
    <section className="zv-plan-faq">
      <h2>{copy(['常见问题','Frequently asked questions'])}</h2>
      {faq.map(([question,answer],index)=><details key={question[1]}><summary>{copy(question)}<Plus size={18} aria-hidden="true"/></summary>
        <p>{index===1 && welcomeOpen !== false ? copy(welcomeOpen ? welcomeTerms : ['暂时无法确认活动状态。','Offer availability is currently unknown.']) : copy(answer)} {index===2 && <a href="/docs/?chapter=credits">{copy(['查看 Credits 使用说明','Read the credits guide'])}</a>}</p>
      </details>)}
    </section>
  </main>
}
