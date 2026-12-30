import { Dropdown } from 'antd'
import { ChevronDown } from 'lucide-react'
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
      items: (Object.entries(labels) as [Platform, string][]).map(([key, label]) => ({ key, label })),
      onClick: ({ key }) => {
        if (key === 'xianyu' || key === 'xiaohongshu' || key === 'douyin') onChange(key)
      },
    }}>
      <button type="button" disabled={disabled} aria-haspopup="menu"
        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, font: 'inherit',
          color: 'inherit', background: 'transparent', border: 0, padding: 0, cursor: 'pointer' }}>
        {labels[value]} <ChevronDown size={16} aria-hidden="true" />
      </button>
    </Dropdown>
  )
}
