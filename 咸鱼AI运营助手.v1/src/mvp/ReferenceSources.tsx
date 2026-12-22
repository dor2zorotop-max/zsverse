import { tx, displayDate } from './locale'
import { UIButton } from './ui'
import { openPostUrl, validPostUrl } from './discoveryLinks'
import { notify } from './toast'
import { readReferences } from './referenceParsing'

export default function ReferenceSources({ context }: { context: string }) {
  const references = readReferences(context)
  if (!context) return null
  return <details className="mvp-reference-details"><summary>{tx("参考选题来源（")}{references.length}{tx("）")}</summary>
    {references.length ? references.map((reference, index) => <section key={`${reference.runId}-${reference.postIndex}`}>
      <h4>{index + 1}. {reference.post.title}</h4>
      <p>{reference.post.platform === 'xiaohongshu' ? tx("小红书") : tx("闲鱼")} · {reference.post.source}</p>
      <p>{tx("发布时间：")}{reference.post.publishedAt ? displayDate(reference.post.publishedAt) : tx("待确认")}</p>
      {reference.post.summary && reference.post.summary !== reference.post.title && <p>{reference.post.summary}</p>}
      {reference.post.rawBody ? <p>{reference.post.rawBody}</p> : <p>{tx("该参考选题暂无可读取正文，将基于标题与主题创作。")}</p>}
      {validPostUrl(reference.post.url) ? <UIButton onClick={() => { void openPostUrl(reference.post.url!).then(() => notify(tx("已在系统浏览器打开原帖"))).catch(() => notify(tx("无法打开原帖，请复制下方链接后手动打开"), 'error')) }}>{tx("打开参考原帖")}</UIButton> : <p>{tx("暂无原文链接")}</p>}
      {validPostUrl(reference.post.url) && <p className="mvp-reference-url">{reference.post.url}</p>}
    </section>) : <p>{tx("参考信息无法读取。")}</p>}
  </details>
}
