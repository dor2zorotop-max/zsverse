import {useEffect, useState} from 'react'
import {Plus} from 'lucide-react'
import {accountApi, http} from './api'
import {useSiteLanguage, type Translation} from './siteLocale'

const faq: ReadonlyArray<readonly [Translation, Translation]> = [
  [['需要订阅吗？','Do I need a subscription?'],['按需充值，无自动续费。','Top up when you need credits. There is no automatic renewal.']],
  [['如何领取新用户 50 Credits？','How do I receive 50 welcome credits?'],['活动开放后，符合条件的新账户完成身份验证并登录，领取一次。','When the offer is available, eligible new accounts receive a one-time grant after verification and sign-in.']],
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
type Catalog = Awaited<ReturnType<typeof accountApi.wallet>>['catalog']

export function ZsPlan({checkout}: {checkout:(sku:string)=>void}) {
  const {language,copy} = useSiteLanguage()
  const [products,setProducts] = useState<Catalog['products']>()
  const [error,setError] = useState(false)
  useEffect(()=>{
    let active = true
    void http<Pick<Catalog,'products'>>('/v1/catalog/public').then(result=>{
      if (active) setProducts(result.products)
    }).catch(()=>{ if (active) setError(true) })
    return ()=>{active=false}
  },[])
  const currency = new Intl.NumberFormat(language,{style:'currency',currency:'CNY',currencyDisplay:'code'})
  const amount = new Intl.NumberFormat(language)
  return <main className="zv-plan">
    <header className="zv-plan-intro">
      <h1>ZS Plan</h1>
      <p>{copy(['为创作充值，按需使用。','Top up for your next project.'])}</p>
      <span>{copy(['同一套 AI 功能 · 按需充值','The same AI tools with every pack'])}</span>
    </header>
    <section className="zv-plan-grid" aria-label={copy(['充值套餐','Credit packs'])}>
      {products?.filter(p=>p.sku && skuLabels[p.sku] && p.currency==='CNY').map(product=><article key={product.skuVersion}>
        <h2>{copy(skuLabels[product.sku!]!)}</h2>
        <p>{amount.format(product.credits)} Credits</p>
        <strong>{currency.format(product.amountMinor/100)}</strong>
        <button onClick={()=>checkout(product.sku!)}>{copy(['选择套餐','Choose pack'])}</button>
      </article>)}
      {!products && <p role="status">{error ? copy(['暂时无法加载套餐。','Credit packs are temporarily unavailable.']) : copy(['正在加载套餐…','Loading credit packs…'])}</p>}
    </section>
    <section className="zv-plan-faq">
      <h2>{copy(['常见问题','Frequently asked questions'])}</h2>
      {faq.map(([question,answer])=><details key={question[1]}><summary>{copy(question)}<Plus size={18} aria-hidden="true"/></summary><p>{copy(answer)}</p></details>)}
    </section>
  </main>
}
