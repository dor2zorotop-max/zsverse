import { useEffect, useState } from 'react'
import { useSiteLanguage } from './siteLocale'
import { SailingToc } from '../byunie/sailing-toc/SailingToc'
import './zs-sailing.css'

const sections = [
  ['steps', ['操作步骤', 'Step-by-Step Guide']],
  ['tips', ['实用提示', 'Pro Tip']],
  ['help', ['常见问题与排查', 'Troubleshooting']],
] as const

export function ZsSailingOutline() {
  const { copy, language } = useSiteLanguage()
  const [active, setActive] = useState(0)
  useEffect(() => {
    const targets = sections.map(([id]) => document.getElementById(id))
    function update() {
      const boundary = Math.max(150, window.innerHeight * .32)
      const atEnd = window.scrollY > 0 && window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2
      const index = targets.reduce((current, section, i) =>
        section && section.getBoundingClientRect().top <= boundary ? i : current, 0)
      const requested = sections.findIndex(([id]) => location.hash === '#' + id)
      const section = targets[requested]
      if (section) {
        const top = section.getBoundingClientRect().top
        const anchor = parseFloat(getComputedStyle(section).scrollMarginTop) || 0
        if (top >= anchor - 2 && (atEnd || top <= anchor + 2)) {
          setActive(requested)
          return
        }
      }
      setActive(atEnd ? sections.length - 1 : index)
    }
    update()
    window.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    window.addEventListener('hashchange', update)
    return () => {
      window.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
      window.removeEventListener('hashchange', update)
    }
  }, [language])

  const title = copy(['本页目录', 'On this page'])
  return (
    <nav className="zv-docs-outline zs-sailing" aria-label={title}>
      {typeof FontFace !== 'undefined' && <SailingToc key={language} className="zs-sailing-ship" options={{
        title, active, entries: sections.map(([id, label]) => ({ id, label: copy(label) })),
      }} />}
      <div className="zs-sailing-links">
        {sections.map(([id, label], i) => (
          <a key={id} href={`#${id}`} aria-current={active === i ? 'location' : undefined}>
            {copy(label)}
          </a>
        ))}
      </div>
    </nav>
  )
}
