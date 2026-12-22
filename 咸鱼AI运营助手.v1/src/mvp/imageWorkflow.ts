import {tx} from './locale'
import type {LibraryImage} from './libraryApi'
export const purposeNames = {product:'产品图',service:'服务截图',reference:'参考图'}
export const imageAspects=['1:1','3:4','4:3','9:16','16:9']
export function imageSource(image:LibraryImage){return tx(image.metadata?.source==='mock'||image.metadata?.prompt?.startsWith('【模拟输出')?'模拟图片（非真实 AI）':image.metadata?.source==='ai'?'AI生成':image.metadata?.source==='imported'?'导入':'历史图片（来源未记录）')}
export function imagesChanged(){window.dispatchEvent(new Event('workflow-images-changed'))}
export const libraryImage = (image: LibraryImage) => !image.metadata?.referenceOnly || image.draftIds.length > 0
