import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown } from 'lucide-react'
import { useSiteLanguage } from '../web/siteLocale'
import './ai-generation-state.css'

export function ZsAssistantMenu({ open, onOpen, children }: {
  open: boolean
  onOpen: (open: boolean) => void
  children: ReactNode
}) {
  const { copy } = useSiteLanguage()
  const [host, setHost] = useState<HTMLElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null)

  // Re-check host so route switches or header remounts always bind reliably.
  useLayoutEffect(() => {
    setHost(document.getElementById('zs-assistant-menu'))
  })

  const updatePosition = useCallback(() => {
    const rect = triggerRef.current?.getBoundingClientRect()
    if (!rect) return
    const maxLeft = Math.max(12, window.innerWidth - 404)
    setCoords({
      top: Math.round(rect.bottom + 8),
      left: Math.round(Math.min(Math.max(12, rect.left), maxLeft)),
    })
  }, [])

  useLayoutEffect(() => {
    if (!open || !host) return
    updatePosition()
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [open, host, updatePosition])

  useEffect(() => {
    if (!open || !host) return
    const outside = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null
      if (!target) return
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) return
      // Never auto-close while an Ant Design modal (e.g. rename/delete confirmation) is interacted with.
      if (target.closest('.ant-modal-root, .ant-modal-wrap, .ant-modal')) return
      onOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onOpen(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open, host, onOpen])

  // Standalone workbenches can also be mounted without the application header.
  if (!host) return <div className="zs-inline-history">{children}</div>

  return (
    <>
      {createPortal(
        <span className="zs-chat-menu">
          <button
            ref={triggerRef}
            type="button"
            aria-expanded={open}
            onClick={() => onOpen(!open)}
          >
            {copy(['智枢 AI 助手', 'ZSVerse assistant'])}
            <ChevronDown size={17} aria-hidden="true" />
          </button>
        </span>,
        host,
      )}
      {open && createPortal(
        <div
          ref={panelRef}
          className="zs-chat-panel zs-chat-panel-portal"
          style={coords ? { position: 'fixed', top: coords.top, left: coords.left, zIndex: 1200 } : { position: 'fixed', top: 64, left: 24, zIndex: 1200 }}
        >
          {children}
        </div>,
        document.body,
      )}
    </>
  )
}
