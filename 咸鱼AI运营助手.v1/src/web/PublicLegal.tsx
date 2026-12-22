import {supportEmail} from '../components/productInfo'
import {useSiteLanguage} from './siteLocale'

export function PublicLegal({privacy}: {privacy:boolean}) {
  const {copy} = useSiteLanguage()
  return <main className="zv-public-legal">
    <h1>{privacy ? copy(['隐私政策','Privacy policy']) : copy(['用户服务协议','Terms of service'])}</h1>
    <p>{copy(['本页提供当前产品说明，正式文本尚待经营方发布。','This page describes the current product. The operator has yet to publish the formal text.'])}</p>
    {privacy ? <>
      <h2>{copy(['账户与素材','Account and content'])}</h2>
      <p>{copy(['Web 与 Windows 通过同一账户访问已同步的资料。你选择发送的文字、参考图和附件摘录会交给对应的 AI 服务处理。','Web and Windows use the same account for synced content. Text, reference images and attachment excerpts you send are submitted to the relevant AI service.'])}</p>
      <h2>{copy(['订单与使用记录','Orders and usage'])}</h2>
      <p>{copy(['钱包提供订单状态和使用记录。涉及订单的问题，可提供订单号联系支持。','Your wallet shows order status and usage. Include the order number when contacting support about a payment.'])}</p>
    </> : <>
      <h2>{copy(['创作与发布','Creation and publishing'])}</h2>
      <p>{copy(['请上传你有权使用的素材，发布前核对生成内容和目标平台的规则。','Upload material you have permission to use. Review generated content and the destination platform’s rules before publishing.'])}</p>
      <h2>{copy(['购买与消费','Purchases and usage'])}</h2>
      <p>{copy(['请核对订单中的人民币金额和 Credits。多份套餐逐份确认付款，交易状态可在钱包查询。','Review the CNY price and credit amount. Each pack requires separate payment confirmation. Look up the transaction in your wallet.'])}</p>
    </>}
    <a href={'mailto:'+supportEmail}>{supportEmail}</a>
  </main>
}
