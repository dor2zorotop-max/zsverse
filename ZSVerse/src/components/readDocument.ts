import type { AttachedDocument } from './DocumentAttachment'

const maxFileBytes = 8 * 1024 * 1024
const maxExcerpt = 2000
const maxPages = 24

async function pdfText(bytes: ArrayBuffer) {
  const { getDocument, GlobalWorkerOptions } = await import('pdfjs-dist')
  const { default: worker } = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
  GlobalWorkerOptions.workerSrc = worker
  const task = getDocument({
    data: new Uint8Array(bytes), disableFontFace: true, stopAtErrors: true,
    enableXfa: false, isOffscreenCanvasSupported: false, useWorkerFetch: false,
  })
  try {
    const doc = await task.promise
    let text = ''
    let page = 1
    for (; page <= Math.min(doc.numPages,maxPages) && text.length <= maxExcerpt; page++) {
      const content = await (await doc.getPage(page)).getTextContent()
      text += content.items.flatMap(item=>'str' in item ? [item.str+(item.hasEOL?'\n':' ')] : []).join('')+'\n'
    }
    return {text,partial:page<=doc.numPages}
  } finally {
    await task.destroy()
  }
}

async function wordText(bytes: ArrayBuffer) {
  const { unzipSync } = await import('fflate')
  const file = unzipSync(new Uint8Array(bytes), {
    filter: entry => entry.name === 'word/document.xml' && entry.originalSize <= 2 * 1024 * 1024,
  })['word/document.xml']
  if (!file) throw new Error('Word 文档无法读取，或正文尺寸过大。')
  const xml = new DOMParser().parseFromString(new TextDecoder('utf-8',{fatal:true}).decode(file),'application/xml')
  if (xml.querySelector('parsererror') || xml.doctype) throw new Error('Word 文档正文格式无效。')
  const namespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
  return Array.from(xml.getElementsByTagNameNS(namespace,'p'),paragraph=>
    Array.from(paragraph.getElementsByTagNameNS(namespace,'t'),node=>node.textContent??'').join(''),
  ).join('\n')
}

export async function readDocument(file: File): Promise<AttachedDocument> {
  if (!file.size || file.size > maxFileBytes) throw new Error('请选择 8 MB 以内的文档。')
  const extension = file.name.toLowerCase().split('.').at(-1)
  const bytes = await file.arrayBuffer()
  let text: string
  let partial = false
  try {
    if (extension==='pdf') {
      const result = await pdfText(bytes)
      text=result.text
      partial=result.partial
    } else if (extension==='docx') text=await wordText(bytes)
    else if (['txt','md','csv','json'].includes(extension??'')) {
      text=new TextDecoder('utf-8',{fatal:true}).decode(bytes)
      if (text.includes('\0')) throw new Error('invalid text document')
    } else throw new Error('不支持此文件格式。')
  } catch {
    throw new Error('无法提取文档文字。请选择 UTF-8 文本、带可选文字的 PDF 或未加密的 DOCX。')
  }
  text=text.trim()
  if (!text) throw new Error('文档没有可提取的文字。')
  return {name:file.name.slice(0,100),text:text.slice(0,maxExcerpt),truncated:partial||text.length>maxExcerpt}
}
