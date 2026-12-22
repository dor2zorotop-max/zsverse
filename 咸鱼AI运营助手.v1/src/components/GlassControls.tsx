import { GlassButton as NativeButton, type GlassButtonProps } from '../leibox/glass-button'
import { GlassTabs as NativeTabs, type GlassTabsProps } from '../leibox/glass-tabs'
import { Switch, type SwitchProps } from '../leibox/controls/Switch'
import { Button as AntButton } from 'antd'
import type { ComponentProps } from 'react'
import './glass-controls.css'

export function canRenderGlass() {
  return typeof Element !== 'undefined' && typeof Element.prototype.getAnimations === 'function' &&
    typeof ResizeObserver !== 'undefined' && typeof IntersectionObserver !== 'undefined' &&
    !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

type ButtonProps = Omit<GlassButtonProps, 'onClick'|'style'> & {
  onClick?: () => void
  style?: React.CSSProperties
}
export function GlassButton(props: ButtonProps) {
  if (canRenderGlass()) return <NativeButton {...props}/>
  const {type, onClick, disabled, children, icon, className, style} = props
  return <button type={type ?? 'button'} className={className} aria-label={props['aria-label']}
    disabled={disabled} onClick={onClick} style={style}>{icon}{children}</button>
}

export function ActionButton(props: ComponentProps<'button'>) {
  return <button {...props} />
}

export function ActionLink(props: ComponentProps<'a'>) {
  return <a {...props} />
}

export { AntButton as Button }

export function GlassTabs<T extends string>({disabled, ...props}:GlassTabsProps<T> & { disabled?: boolean }) {
  if (canRenderGlass()) return <div className="zs-glass-tabs" inert={disabled} aria-disabled={disabled}>
    <NativeTabs {...props} onValueChange={next => { if (!disabled) props.onValueChange(next) }}/>
  </div>
  return <div role="radiogroup" className={props.className} aria-label={props['aria-label']}>
    {props.options.map(item=><label key={item.value}>
      <input type="radio" name={props.name} disabled={disabled} checked={props.value===item.value} onChange={()=>props.onValueChange(item.value)}/>
      {item.icon}{item.label}
    </label>)}
  </div>
}

export function GlassSwitch(props:SwitchProps) {
  if (canRenderGlass()) return <Switch {...props}/>
  return <label><input type="checkbox" disabled={props.disabled} name={props.name} checked={props.checked} onChange={e=>props.onChange?.(e.target.checked)}/>{props.label}</label>
}
