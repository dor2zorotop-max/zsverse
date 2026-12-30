import {invoke} from '@tauri-apps/api/core'
import {openUrl} from '@tauri-apps/plugin-opener'
import {Modal} from 'antd'

export async function desktopCaptcha(email:string, purpose:'register'|'verify'|'reset', language:string) {
  const policy=await invoke<{enabled:boolean}>('billing_email',{input:{action:'registration_policy'}})
  if (policy.enabled===false) return undefined
  const zh=language==='zh-CN'
  if (policy.enabled!==true) throw new Error(zh?'验证服务不可用。':'Verification is unavailable.')
  const receipt=crypto.randomUUID()
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(receipt))
  const binding=Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('')
  const params=new URLSearchParams({email:email.trim(),purpose,language,binding})
  await openUrl('https://zhishuverse.cn/app/#desktop-captcha?'+params)
  await new Promise<void>((resolve,reject)=>{
    const dialog=Modal.confirm({
      centered:true,
      title:zh?'在浏览器完成验证':'Verify in your browser',
      content:zh?'完成滑块后，返回此窗口继续。':'Complete the puzzle, then return to this window.',
      okText:zh?'已完成，继续':'Continue',cancelText:zh?'取消':'Cancel',
      onOk:()=>{clearTimeout(timeout);resolve()},
      onCancel:()=>{clearTimeout(timeout);reject(new Error(zh?'验证已取消。':'Verification canceled.'))},
    })
    const timeout=window.setTimeout(()=>{
      dialog.destroy()
      reject(new Error(zh?'验证已过期，请重试。':'Verification expired. Try again.'))
    },180000)
  })
  return receipt
}
