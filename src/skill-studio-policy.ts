import type {Draft,Version} from './skill-studio.ts'

export const audiences=['教师','学生'] as const
const fields={
 name:{label:'技能名称',limit:48},category:{label:'能力分类',limit:40},
 desc:{label:'用途说明',limit:500},instruction:{label:'执行指令',limit:4000},
 sample:{label:'测试样例',limit:4000},param:{label:'输入参数名',limit:40}
}
type Field=keyof typeof fields
const keys=Object.keys(fields) as Field[]
export const draftPrompt=[
 '你是教学技能设计师。根据本轮需求和当前技能生成增量修改，只返回 JSON 对象，必须有 changes 和 roles 两个键。',
 'changes 是对象，只写实际要修改的字段，值为非空字符串。新建时补全空缺的名称、分类、用途、指令、测试样例和英文参数名。只改范围时 changes 为空对象。',
 keys.map(k=>k+' '+fields[k].label+'最多'+fields[k].limit+'字').join('、'),
 'roles 表示平台开放范围。只有明确要求变更权限时才返回完整角色数组，可选值为'+JSON.stringify(audiences)+'。未指定、否定变更、只提到教学对象或意图不明确时必须返回 null，保持原范围。'
].join('\n')

function isObject(v:unknown):v is Record<string,unknown>{
 return !!v&&typeof v==='object'&&!Array.isArray(v)
}
export function parseDraft(text:string,d:Draft){
 let data:unknown
 try{data=JSON.parse(text.trim().replace(/^```(json)?\s*/i,'').replace(/\s*```$/,''))}
 catch{throw Error('模型未返回有效 JSON，草稿未更改')}
 if(!isObject(data)||Object.keys(data).length!==2||!isObject(data.changes)||!Object.hasOwn(data,'roles'))
  throw Error('模型必须返回 changes 和 roles，草稿未更改')
 const next={...d},changed:string[]=[]
 for(const [key,value] of Object.entries(data.changes)){
  if(!Object.hasOwn(fields,key))throw Error('模型返回了不支持的字段，草稿未更改')
  const k=key as Field,field=fields[k]
  if(typeof value!=='string'||!value.trim()||value.trim().length>field.limit)throw Error(field.label+'无效，草稿未更改')
  if(k==='param'&&(!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(value.trim())||['constructor','prototype','__proto__'].includes(value.trim())))throw Error('输入参数名无效')
  next[k]=value.trim()
  if(next[k]!==d[k])changed.push(field.label)
 }
 if(data.roles!==null){
  const roles=data.roles
  if(!Array.isArray(roles)||!roles.length||new Set(roles).size!==roles.length||!roles.every(r=>audiences.includes(r)))
   throw Error('模型返回的开放范围无效，草稿未更改')
  next.roles=audiences.filter(r=>roles.includes(r))
  if(next.roles.length!==d.roles.length||next.roles.some(r=>!d.roles.includes(r)))changed.push('开放范围')
 }
 return {next,changed}
}

// Always keep the latest release. Large attachments may reduce the number of older snapshots.
export const historyLimit=4
export function recentVersions(history:Version[]){
 const retained:Version[]=[]
 let remaining=512*1024
 for(const version of history.slice(0,historyLimit)){
  remaining-=new TextEncoder().encode(JSON.stringify(version)).length
  if(remaining<0&&retained.length)break
  retained.push(version)
 }
 return retained
}
