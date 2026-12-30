import {label as uiLabel} from '../web/siteLocale'
import { Tag } from 'antd'
import { CheckCircleOutlined, ClockCircleOutlined, LinkOutlined, MailOutlined, SafetyCertificateOutlined } from '@ant-design/icons'
import { BrandMark } from '../components/BrandMark'
import { defaultAboutConfig, aboutValue, type AboutConfig } from './about'
import './about.css'
import { icpRegistry } from '../components/productInfo'

export default function AboutPage({ config = defaultAboutConfig }: { config?: AboutConfig }) {
  return <div className="about-page">
    <section className="about-hero">
      <BrandMark className="about-hero-icon" size={52} />
      <div>
        {config.brandName!==config.productName && <p className="about-eyebrow">{config.brandName}</p>}
        <h2>{config.productName}</h2>
        <p className="about-description">{config.productDescription}</p>
      </div>
    </section>

    <section className="about-section">
      <div className="about-section-heading"><div><h3>{uiLabel("核心功能")}</h3><p>{uiLabel("创作、整理与发布准备，围绕日常运营展开")}</p></div><Tag>{uiLabel("本地优先")}</Tag></div>
      <div className="about-feature-grid">{config.features.map(feature => <article className="about-feature-card" key={feature.name}>
        <div className={`about-feature-status ${feature.available ? 'is-available' : 'is-pending'}`}>{feature.available ? <CheckCircleOutlined /> : <ClockCircleOutlined />}</div>
        <div><strong>{feature.name}</strong><p>{feature.description}</p></div>
        <span className="about-feature-label">{feature.available ? '可用' : '待配置'}</span>
      </article>)}</div>
    </section>

    <section className="about-section about-info-grid">
      <div><h3>{uiLabel("联系我们")}</h3><dl className="about-details">
        <div><dt><LinkOutlined /> {uiLabel("官方网站")}</dt><dd>{aboutValue(config.officialWebsite)}</dd></div>
        <div><dt><MailOutlined /> {uiLabel("客服邮箱")}</dt><dd>{aboutValue(config.supportEmail)}</dd></div>
        <div><dt>{uiLabel("微信客服")}</dt><dd>{aboutValue(config.wechatContact)}</dd></div>
      </dl></div>
      <div><h3>{uiLabel("法律与服务信息")}</h3><dl className="about-details">
        <div><dt><SafetyCertificateOutlined /> {uiLabel("经营主体")}</dt><dd>{aboutValue(config.businessEntity)}</dd></div>
        <div><dt>{uiLabel("用户服务协议")}</dt><dd>{aboutValue(config.termsUrl)}</dd></div>
        <div><dt>{uiLabel("隐私政策")}</dt><dd>{aboutValue(config.privacyPolicyUrl)}</dd></div>
        <div><dt>{uiLabel("退款与 Credits 规则")}</dt><dd>{aboutValue(config.refundPolicyUrl)}</dd></div>
        <div><dt>{uiLabel("ICP备案主体号")}</dt><dd>{config.icpRecord && <a href={icpRegistry} target="_blank" rel="noreferrer">{config.icpRecord}</a>}</dd></div>
      </dl></div>
    </section>

    <section className="about-footer"><span>{config.copyright}</span><span>版本 {config.version}</span></section>
  </div>
}
