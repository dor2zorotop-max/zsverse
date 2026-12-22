import { Button } from '../components/GlassControls'
import { Input, Select, Modal, Drawer, Empty, Spin, Form } from 'antd'
import { Children, isValidElement, type ButtonHTMLAttributes, type InputHTMLAttributes, type TextareaHTMLAttributes, type SelectHTMLAttributes, type ChangeEvent, type ReactNode } from 'react'

// Keep existing event payloads and business handlers while changing presentation.
export function UIButton({ className = '', type, ...props }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'color'>) {
  return <Button autoInsertSpace={false} {...props} className={className} htmlType={type ?? 'button'} type={className.split(' ').includes('primary') ? 'primary' : 'default'} danger={className.split(' ').includes('danger')} />
}
export function UIInput(props: InputHTMLAttributes<HTMLInputElement>) {
  if (props.type === 'checkbox') return <input {...props} />
  return <Input {...props} size={undefined} />
}
export function UITextArea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) { return <Input.TextArea {...props} /> }
function options(children: ReactNode): { label: ReactNode; value: string; disabled?: boolean }[] {
  return Children.toArray(children).flatMap(child => {
    if (!isValidElement<{ children?: ReactNode; value?: string | number; disabled?: boolean }>(child)) return []
    if (child.type === 'option') return [{ label: child.props.children, value: String(child.props.value ?? child.props.children), disabled: child.props.disabled }]
    return options(child.props.children)
  })
}
export function UISelect({ children, onChange, value, defaultValue, id, 'aria-label': label, disabled, className, name }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <Select id={id} aria-label={label} disabled={disabled} className={className} value={value === undefined ? undefined : String(value)} defaultValue={defaultValue === undefined ? undefined : String(defaultValue)} options={options(children)} virtual={false} style={{ width: '100%' }} onChange={next => onChange?.({ target: { value: next, name }, currentTarget: { value: next, name } } as ChangeEvent<HTMLSelectElement>)} />
}
export function UIDialog({ title, onClose, children, footer, wide = false, imagePreview = false }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean; imagePreview?: boolean }) {
  return <Modal open centered={!imagePreview} aria-label={typeof title === "string" ? title : undefined} title={title} onCancel={onClose} footer={footer ?? null} width={imagePreview ? "min(1440px, 96vw)" : wide ? 820 : 520} className={imagePreview ? "studio-dialog workflow-preview-dialog" : "studio-dialog"} mask={{ closable: false }} destroyOnHidden>{children}</Modal>
}
export function UIDrawer({ title, onClose, children }: { title: ReactNode; onClose: () => void; children: ReactNode }) {
  return <Drawer open title={title} onClose={onClose} size="large" className="studio-drawer" destroyOnHidden>{children}</Drawer>
}
export function UIEmpty({ children }: { children: ReactNode }) { return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={children} /> }
export function UILoading({ children, active = true }: { children: ReactNode; active?: boolean }) { return <div className="studio-loading" role="status">{active && <Spin size="small" />}<span>{children}</span></div> }
export function UIForm({ children, className }: { children: ReactNode; className?: string }) { return <Form layout="vertical" component="section" className={className}>{children}</Form> }
