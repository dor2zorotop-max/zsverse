import { tx } from './locale'
import { invoke } from '@tauri-apps/api/core'
import type { Draft, Platform } from './api'
export interface Template { updatedAt?: string | null; id: string; name: string; platform: Platform; category: string; title: string; body: string; tags: string; imageSuggestion: string }
export interface LibraryImage { id: string; name: string; createdAt: string; sizeBytes: number; missing: boolean; draftIds: string[]; metadata?: { source: string; purpose: string; prompt: string; parentId?: string | null; aspect?: string | null; referenceOnly?: boolean } }
export type ImagePurpose = 'product' | 'service' | 'reference'
export interface ImageReference { id: string; purpose: ImagePurpose }
export interface ImageConfig { endpoint: string; model: string; protocol: 'images' | 'responses_image_tool'; hostModel: string; preferences?: {count: number; aspect: string} | null }
export type ImageAction = 'generate_from_prompt' | 'regenerate_from_prompt' | 'generate_with_reference' | 'edit_existing_image'
export interface ImageCapability { supportsReferenceInput?: boolean; supportsImageEdit?: boolean; available: boolean; channelId: string; channelName: string; model: string; message: string; config?: ImageConfig | null; suggested?: boolean; configToken?: string }
export const libraryApi = {
  referencePreview: (source:string) => invoke<string>('reference_file_preview',{source}),
  downloadName: (id:string) => invoke<string>('image_download_name',{id}),
  downloadImage: (id:string,destination:string) => invoke<void>('download_image',{id,destination}),
  downloadImages: (ids:string[],directory:string) => invoke<{succeeded:number;failures:{id:string;code:string}[]}>('download_images',{ids,directory}),
  templates: () => invoke<Template[]>('list_templates'),
  saveTemplate: (input: Template) => invoke<Template>('save_template', { input }),
  deleteTemplate: (id: string) => invoke<void>('delete_template', { id }),
  toDraft: (id: string) => invoke<Draft>('template_to_draft', { id }),
  images: () => invoke<LibraryImage[]>('list_images'),
  importImage: (source: string) => invoke<LibraryImage[]>('import_image', { source }),
  importImages: (sources: string[], purpose: ImagePurpose, referenceOnly = false) => invoke<LibraryImage[]>('import_workflow_images', { sources, purpose, ...(referenceOnly ? { referenceOnly } : {}) }),
  setPurpose: (id: string, purpose: ImagePurpose) => invoke<void>('set_image_purpose', {id, purpose}),
  saveToLibrary: (id: string) => invoke<void>('save_image_to_library', {id}),
  renameImage: (id:string,name:string) => invoke<void>('rename_workflow_image',{id,name}),
  copyImage: (id:string,draftId:string,prompt:string) => invoke<LibraryImage[]>('copy_workflow_image',{id,draftId,prompt}),
  preview: (id: string, thumbnail = true) => invoke<string>('image_preview', { id, thumbnail }),
  link: (assetId: string, draftId: string, linked: boolean) => invoke<void>('link_image', { assetId, draftId, linked }),
  deleteImage: (id: string) => invoke<void>('delete_image', { id, confirmed: true }),
  imageCapability: () => invoke<ImageCapability>('mvp_image_capability'),
  saveImageConfig: (channelId: string, input: ImageConfig) => invoke<ImageCapability>('mvp_save_image_config', { channelId, input }),
  generateImage: (input: { draftId: string; channelId: string; model: string; prompt: string; confirmed: boolean; configToken?: string; options?: {action?:ImageAction;count:number;aspect:string;quality?:'low'|'medium'|'high';parentId?:string;referenceIds?:string[];referencePaths?:string[];allowWithoutReferences?:boolean;edit?:boolean} }) => invoke<LibraryImage[]>('mvp_generate_image', { input }),
  exportPackage: (draftId:string,platform:Platform,imageIds?:string[]) => invoke<{directory:string;text:string;imageCount:number}>('export_draft_package',{draftId,platform,...(imageIds?{imageIds}:{})}),
  publicationRecords: (draftId:string,record?:{platform:Platform;status:'published'|'failed';url:string}) => invoke<{id:string;status:string;platform:Platform;recordedAt:string;url:string}[]>('draft_publication_records',{draftId,record:record??null}),
  openFolder: (path:string) => invoke<void>('open_local_folder',{path,create:false}),
  openPlatform: (platform:Platform) => invoke<void>('open_publish_platform',{platform}),
}
export function libraryError(error: unknown): string {
    const visionCode = (error as {code?:string})?.code ?? ''
    if(visionCode==='IMAGE_RESOLUTION_MISMATCH')return tx('服务商返回的图片尺寸低于请求；未放大或保存为成功，未自动重试。')
    if(visionCode==='IMAGE_ASPECT_INVALID')return tx('图片比例需为1:1、3:4、4:3、9:16或16:9，且不能相互冲突')
    if(visionCode==='IMAGE_ASPECT_MISMATCH')return tx('服务商返回的图片比例与请求不符；未拉伸、裁切或保存为成功，未自动重试。')
    if(visionCode==='IMAGE_COUNT_INVALID')return tx('图片数量需为1至6张且不能相互冲突')
    if(visionCode==='IMAGE_EDIT_UNCHANGED')return tx('服务商返回的图片与原图相同，未保存为编辑成功，请修改指令后自行重试')
    if(visionCode==='IMAGE_COUNT_MISMATCH'){const detail=(error as {detail?:string}).detail;const match=detail?.match(/^requested=(\d+), received=(\d+)$/);if(match)return tx('请求 {{requested}} 张，实际返回 {{received}} 张；本次未保存，未自动重试。',{requested:match[1],received:match[2]})}
    if(visionCode==='CHAT_CANCELLED')return tx('已停止本地请求；上游可能仍在处理或计费。')
    if(visionCode.startsWith('IMAGE_EDIT_')){const e=error as {httpStatus?:number;providerError?:{message?:string}};return `图片编辑失败（HTTP ${e.httpStatus??'未知'}）：${e.providerError?.message??'未收到有效编辑结果'}。未重试，也未退回文生图。`}
    if (visionCode.startsWith('VISION_')) {
      const e=error as {httpStatus?:number;providerError?:{message?:string}}
      if(visionCode==='VISION_HTTP_ERROR') return tx('图片理解失败（HTTP {{status}}）：{{reason}}。未自动重试。',{status:e.httpStatus??tx('未知'),reason:e.providerError?.message||tx('服务商未返回详细原因')})
      const messages:Record<string,string>={IMAGE_COUNT_INVALID:'图片数量需为1至6张且不能相互冲突',IMAGE_EDIT_UNCHANGED:'服务商返回的图片与原图相同，未保存为编辑成功，请修改指令后自行重试',VISION_UNAVAILABLE:'当前通道尚未启用图片理解',VISION_CONFIRMATION_REQUIRED:'通道已变化，请重新确认图片问答费用',VISION_QUESTION_REQUIRED:'请输入想了解的图片问题',VISION_IMAGE_REQUIRED:'请先上传或选择当前对话中的图片',VISION_IMAGE_FOREIGN:'所选图片不属于当前对话',VISION_IMAGE_LIMIT:'图片问答每次支持一张图片，文件须不超过5 MB',VISION_IMAGE_INVALID:'图片不存在、格式不支持或文件已损坏',VISION_IMAGE_CHANGED:'图片内容已变化，请重新导入后再分析',VISION_CONTEXT_LIMIT:'图片问答内容过长，请缩短问题',VISION_TIMEOUT:'图片理解超时，未自动重试；上游可能已计费，请先核对账单',VISION_NETWORK:'图片理解网络连接失败，未自动重试；请检查网络',VISION_INVALID_RESPONSE:'服务商未返回完整有效的文字回答，未自动重试'}
      return tx(messages[visionCode]??'图片理解失败，未自动重试')
    }
  const failure = error as { httpStatus?: number; providerError?: {message?:string;code?:string;errorType?:string;param?:string;detailsAvailable?:boolean} }
  // Only the backend's allowlisted, redacted provider fields are suitable for display.
  // Never render raw diagnostic/detail/body properties, which may contain sensitive data.
  if (failure?.httpStatus && failure.providerError) {
    const provider = failure.providerError
    const reason = provider.detailsAvailable && provider.message
      ? provider.message
      : tx('服务商未返回可用的详细原因，现有诊断信息不足以确定根因。')
    const fields = [provider.code, provider.errorType, provider.param].filter(Boolean).join(' / ')
    const explanation = (error as {code?:string}).code === 'IMAGE_TEXT_REPLY'
      ? tx('服务商返回了文字回复，没有生成图片。“仅按提示词”不会发送原图；若要生成新图，请描述完整画面。修改原图需要支持图片输入的接口。') + '\n'
      : ''
    return explanation + tx('图片请求失败（HTTP {{status}}）：{{reason}}。未自动重试，也未更换配置。', {status:failure.httpStatus, reason}) + (fields ? ` [${fields}]` : '')
  }
  const code = (error as { code?: string })?.code ?? ''
  if (code === 'BILLING_QUOTE_STALE') return '报价已变化，请核对新报价后确认。'
  if (code === 'BILLING_QUERY_REQUIRED') return '任务已受理，请查询原任务。'
  if (code === 'BILLING_PENDING') return tx('结果待核对，额度仍冻结。请在「AI 使用记录」查询原任务，不会自动重试。')
  if (code === 'BILLING_CONTENT_POLICY') return tx('内容审核未通过，预留额度已退回。请修改描述或更换参考图后重新生成。')
  if (code === 'BILLING_TASK_FAILED') return tx('任务已失败，额度释放情况请查看「AI 使用记录」。未自动重试。')
  if (code === 'BILLING_IDENTITY_CHANGED') return tx('账户已切换，原任务保留在原账户记录中。')
  if (code === 'BILLING_REJECTED') {
    const status = (error as { httpStatus?: number; http_status?: number }).httpStatus ?? (error as { http_status?: number }).http_status
    if (status === 402) return tx('Credits 不足，请到「订阅与 AI 额度」查看余额。本次未创建任务，不会自动充值或重试。')
    if (status === 401) return tx('账户登录已失效，请重新连接账户服务。')
    if (status === 403) return tx('当前账户没有执行此操作的权限。')
    return tx('账户服务拒绝了请求，请查询原任务记录。未自动重试。')
  }
  if (code.startsWith('BILLING_') && code !== 'BILLING_OR_QUOTA') return tx('账户服务暂不可用或结果未确认，请查询原任务记录。未自动重试或切换 API。')
  if (code === 'IMAGE_EXPORT_EXISTS') return tx('目标文件已存在，请换一个文件名。未覆盖任何文件。')
  if (code === 'IMAGE_EXPORT_PROTECTED') return tx('请选择应用数据目录以外的下载位置。')
  if (/IMAGE_EXPORT/.test(code)) return tx('图片下载到本地失败，请检查目录权限和磁盘空间。')
  if (code === 'API_ERROR') {
    const status=(error as {httpStatus?:number})?.httpStatus
    return tx('图片服务拒绝了请求（HTTP {{status}}）。请查看诊断记录；未自动重试，也未更换配置。',{status:status??tx('未知')})
  }
  if (code === 'IMAGE_COUNT_MISMATCH') return tx('图片服务返回的数量与请求不一致，未自动重试。请先检查服务记录，避免重复计费。')
  if (code === 'IMAGE_RESPONSE_CONTENT_TYPE') return tx('图片接口返回了非 JSON 内容，可能是错误页面。请查看诊断记录，未自动重试。')
  if (code === 'IMAGE_DOWNLOAD_CONTENT_TYPE') return tx('图片下载地址返回的不是图片。生成可能已计费，请先检查服务记录。')
  if (code === 'IMAGE_DOWNLOAD_TIMEOUT') return tx('图片已生成，但下载超时。请先检查服务记录，勿重复付费生成。')
  if (code === 'IMAGE_DECODE_FAILED') return tx('图片响应中的 Base64 数据无法解码。未自动重试，请查看诊断记录。')
  if (code === 'IMAGE_CORRUPT') return tx('收到的图片文件损坏或不完整，未保存。未自动重试，请查看诊断记录。')
  if (code === 'IMAGE_REFERENCE_UNVERIFIED') return tx('当前通道尚不支持参考图生成或修改，未发送请求。')
  if (code === 'IMAGE_REFERENCE_UNSUPPORTED') return tx('当前接口不能接收参考图片，请确认仅按提示词生成，或在设置中配置支持参考图的接口。')
  if (code === 'IMAGE_REFERENCE_LIMIT') return tx('参考图片最多9张、总计不超过30 MB，请减少图片后重试。')
  if (code === 'MVP_GENERATION_BUSY') return tx('正在生成，请等待当前请求完成。')
  if (code === 'UPSTREAM_ACCESS_FORBIDDEN' || /UPSTREAM|HTTP_502/.test(code)) return tx("当前图片通道的上游服务暂不可用，请稍后重试。草稿和本地图片不受影响。")
  if (/TIMEOUT/.test(code)) return tx("图片生成超时，已停止等待且未重试。上游可能已计费，请先确认服务记录。")
  if (code === 'IMAGE_CHANNEL_CHANGED') return tx("统一通道已变化，请重新确认图片调用费用。")
  if (code === 'IMAGE_CONFIGURATION_INVALID') return tx("请填写完整的 HTTPS 图片接口地址、准确图片模型，并选择服务商支持的图片协议。工具生图还需填写主模型。")
  if (/INVALID_API_KEY|UNAUTHORIZED|AUTHENTICATION/.test(code)) return tx("图片接口未接受当前通道的凭据，请检查该密钥的图片权限。文字配置不会被修改。")
  if (code === 'FORBIDDEN') return tx("当前账号没有该图片接口的访问权限，请向服务商确认图片权限。")
  if (/BILLING|QUOTA/.test(code)) return tx("图片通道余额或额度不足，请在服务商控制台检查。此次不会重试。")
  if (/RATE_LIMIT/.test(code)) return tx("图片接口请求受限，请稍后再试。此次不会自动重试。")
  if (/NETWORK|HTTP_CLIENT/.test(code)) return tx("无法连接图片服务，请检查网络和图片接口地址。此次不会重试。")
  if (code === 'IMAGE_SAVE_FAILED') return tx("已收到图片，但本地保存或草稿关联失败。请检查 D 盘空间和目录权限，勿重复付费生成。")
  if (/INVALID_RESPONSE|IMAGE_INVALID_RESPONSE|IMAGE_DECODE_FAILED|IMAGE_CORRUPT/.test(code)) return tx("图片服务未返回可解码的完整图片，请核对图片协议与响应格式。未使用占位图，也未自动重试。")
  if (code === 'IMAGE_DOWNLOAD_FAILED') return tx("图片服务已返回下载地址，但下载失败。请检查网络，勿立即重复付费生成。")
  if (code === 'MODEL_NOT_FOUND') return tx('图片服务报告模型不可用，请核对现有模型权限。未自动更换模型。')
  if (code === 'SIZE_MISMATCH') return tx('图片服务不接受本次尺寸，请核对服务商支持的比例。未自动重试。')
  if (/CAPABILITY|CONFIGURATION|API_KEY_NOT_CONFIGURED/.test(code)) return tx("当前统一通道的图片能力尚不可用，可继续使用本地图片。")
  if (code === 'IMAGE_SIZE_LIMIT') return tx("图片需小于 10 MB，且不超过 1600 万像素。")
  if (code === 'IMAGE_MISSING') return tx("托管图片文件已丢失，请重新导入原始图片。")
  if (/CORRUPT|FORMAT|MIME|TYPE_UNSUPPORTED/.test(code)) return tx("图片无法读取，请选择完整的 PNG、JPEG 或 WebP 文件。")
  if (code === 'IMAGE_IN_USE') return tx("图片仍被其他内容引用，请先解除引用。")
  return tx("操作未完成，请检查填写内容和本地文件。原有草稿仍保留。")
}
