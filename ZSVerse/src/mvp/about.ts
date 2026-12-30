import { APP_VERSION } from '../appMode'
import { icpSubject, supportEmail, supportWechat } from '../components/productInfo'

export type AboutFeature = {
  name: string
  description: string
  available: boolean
}

export type AboutConfig = {
  brandName: string
  productName: string
  productDescription: string
  features: AboutFeature[]
  officialWebsite: string
  supportEmail: string
  supportPhone: string
  wechatContact: string
  wechatQrCode: string
  businessEntity: string
  serviceHours: string
  privacyPolicyUrl: string
  termsUrl: string
  refundPolicyUrl: string
  icpRecord: string
  telecomLicense: string
  version: string
  backendApiVersion: string
  buildDate: string
  copyright: string
}

const configured = (value: unknown): string => typeof value === 'string' ? value.trim() : ''

export const defaultAboutConfig: AboutConfig = {
  brandName: configured(import.meta.env.VITE_BRAND_NAME) || '智枢万象',
  productName: '智枢万象 ZSVerse',
  productDescription: '面向闲鱼及小红书运营场景的 AI 辅助工具，帮助你整理商品资料、生成内容、理解图片并准备发布素材。自动发布能力仍在后续开发，当前由用户完成最终发布。',
  features: [
    { name: 'AI 文案创作', description: '根据主题生成可编辑的运营文案。', available: true },
    { name: '商品标题与描述生成', description: '辅助整理商品卖点与发布内容。', available: true },
    { name: '商品资料整理', description: '把主题、草稿和素材集中管理。', available: true },
    { name: '图片理解', description: '分析已导入图片并辅助完善内容。', available: true },
    { name: 'AI 图片生成', description: '真实上游通道配置并验证后可用。', available: configured(import.meta.env.VITE_REAL_IMAGE_PROVIDER_ENABLED) === 'true' },
    { name: '图文编辑与图片管理', description: '编辑内容、管理图片和图片草稿。', available: true },
    { name: '内容草稿管理', description: '保存、检索和继续编辑本地草稿。', available: true },
    { name: '发布准备工作台', description: '整理发布所需内容，最终发布由用户确认。', available: true },
    { name: 'Credits 钱包', description: '查看账户服务状态、额度和使用记录。', available: true },
  ],
  officialWebsite: configured(import.meta.env.VITE_OFFICIAL_WEBSITE) || 'https://zhishuverse.cn',
  supportEmail: configured(import.meta.env.VITE_SUPPORT_EMAIL) || supportEmail,
  supportPhone: configured(import.meta.env.VITE_SUPPORT_PHONE),
  wechatContact: configured(import.meta.env.VITE_WECHAT_CONTACT) || supportWechat,
  wechatQrCode: configured(import.meta.env.VITE_WECHAT_QR_CODE),
  businessEntity: configured(import.meta.env.VITE_BUSINESS_ENTITY),
  serviceHours: configured(import.meta.env.VITE_SERVICE_HOURS),
  privacyPolicyUrl: configured(import.meta.env.VITE_PRIVACY_POLICY_URL),
  termsUrl: configured(import.meta.env.VITE_TERMS_URL),
  refundPolicyUrl: configured(import.meta.env.VITE_REFUND_POLICY_URL),
  icpRecord: configured(import.meta.env.VITE_ICP_RECORD) || icpSubject,
  telecomLicense: configured(import.meta.env.VITE_TELECOM_LICENSE),
  version: APP_VERSION,
  backendApiVersion: configured(import.meta.env.VITE_BACKEND_API_VERSION) || '未连接',
  buildDate: configured(import.meta.env.VITE_BUILD_DATE) || '待构建',
  copyright: configured(import.meta.env.VITE_COPYRIGHT).replace(/\bZhishuVerse\b/g, 'ZSVerse') || '© 智枢万象 ZSVerse · 版权信息待配置',
}

export const aboutValue = (value: string): string => value || '待配置'
