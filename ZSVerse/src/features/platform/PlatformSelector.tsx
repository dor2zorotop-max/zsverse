import { Dropdown } from 'antd'
import { ChevronDown } from 'lucide-react'
import { PlatformIcon } from '../../components/PlatformIcon'
import { useSiteLanguage } from '../../web/siteLocale'
import type { Platform } from './api'

export function PlatformSelector({ value, onChange, disabled }: {
  value: Platform
  onChange: (platform: Platform) => void
  disabled?: boolean
}) {
  const { copy } = useSiteLanguage()
  const labels: Record<Platform, string> = {
    xiaohongshu: copy(['小红书运营', 'Xiaohongshu']),
    xianyu: copy(['闲鱼运营', 'Xianyu']),
    douyin: copy(['抖音运营', 'Douyin']),
  }
  return (
    <Dropdown trigger={['click']} disabled={disabled} menu={{
      selectable: true,
      selectedKeys: [value],
      items: (Object.entries(labels) as [Platform, string][]).map(([key, label]) => ({
        key,
        label: (
          <span className="zv-platform-badge">
            <PlatformIcon platform={key} size={20} decorative />
            <span>{label}</span>
          </span>
        ),
      })),
      onClick: ({ key }) => {
        if (key === 'xianyu' || key === 'xiaohongshu' || key === 'douyin') onChange(key)
      },
    }}>
      <button type="button" disabled={disabled} aria-haspopup="menu"
        style={{ display: 'inline-flex', alignItems: 'center', gap: 8, font: 'inherit',
          color: 'inherit', background: 'transparent', border: 0, padding: 0, cursor: 'pointer' }}>
        <PlatformIcon platform={value} size={24} decorative />
        <span>{labels[value]}</span>
        <ChevronDown size={16} aria-hidden="true" />
      </button>
    </Dropdown>
  )
}
