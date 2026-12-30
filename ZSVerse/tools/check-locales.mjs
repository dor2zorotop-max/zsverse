import {readdirSync,readFileSync} from 'node:fs'
const root=new URL('../src/locales/',import.meta.url)
const read=name=>JSON.parse(readFileSync(new URL(name,root),'utf8'))
const keys=(object,path='')=>Object.entries(object).flatMap(([name,value])=>{
  const key=path?path+'.'+name:name
  return value && typeof value==='object'?keys(value,key):[key]
})
const names=readdirSync(root)
for(const zh of names.filter(name=>name.endsWith('zh-CN.json'))){
  const en=zh.replace('zh-CN.json','en-US.json')
  const left=new Set(keys(read(zh))),right=new Set(keys(read(en)))
  const missing=[...left].filter(key=>!right.has(key)).concat([...right].filter(key=>!left.has(key)))
  if(missing.length)throw new Error(zh+' / '+en+' translation keys differ: '+missing.join(', '))
}
for(const en of names.filter(name=>name.endsWith('en-US.json'))){
  if(!names.includes(en.replace('en-US.json','zh-CN.json')))throw new Error('Missing Chinese resource for '+en)
}
