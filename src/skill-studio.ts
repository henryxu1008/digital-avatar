import type {Store,Model} from './identity'
import type {PlatformSkill} from './platform-skills'
import {platformSkills} from './platform-skills'
import type {PackageFile} from './skill-package'
import {makeSkillPackage,syncSkillMain,packageRuntimeText} from './skill-package'
import {configuredModel,isLocalConnection,modelConnection,requestModelConnection} from './model-connection'
import {providerKey} from './provider-catalog'

export type Draft={name:string;category:string;desc:string;instruction:string;sample:string;roles:string[];model:string;kind:number;param:string;paramType:string;extras:PackageFile[];slug?:string;main?:PackageFile;fields?:PlatformSkill['fields'];schema?:string}
export type Version={n:number;data:Draft;date:string;note:string}
export type Entry={id:string;data:Draft;history:Version[];draft:boolean;off:boolean;updated:string}
export function blank():Draft{
 return {name:'',category:'教学辅助',desc:'',instruction:'',sample:'',roles:['教师','学生'],model:'',kind:0,param:'material',paramType:'string',extras:[]}
}
export const build=(d:Draft)=>d.main&&d.slug
 ?syncSkillMain({slug:d.slug,files:[d.main,...d.extras]},d.desc,d.instruction)
 :makeSkillPackage(d.slug||d.name,d.desc,d.instruction,d.extras)
export function directory(store:Store):Entry[]{
 const saved=store.skillStudio||[]
 const live=platformSkills(store)
 return [...saved.filter(r=>!r.history.length&&!live.some(k=>k.id===r.id)),...live.map((k,i)=>{
  const old=saved.find(r=>r.id===k.id)
  const data:Draft={...blank(),kind:i%8,name:k.name,category:k.category,desc:k.description,instruction:k.instruction,roles:k.roles.map(r=>r.slice(0,-1)),fields:k.fields,schema:k.outputSchema,param:k.fields[0]?.name||'',paramType:k.fields[0]?.type||'string',slug:k.skillPackage?.slug,main:k.skillPackage?.files.find(f=>f.path==='SKILL.md'),extras:k.skillPackage?.files.filter(f=>f.path!=='SKILL.md')||[]}
  const history=old?.history||[]
  const latest=history[0]
  if(!latest||old?.updated!==k.updatedAt){
   return {id:k.id,data:old?.draft?old.data:data,history:[{n:(latest?.n||0)+1,data,date:k.updatedAt.slice(0,10),note:'平台版本'},...history],draft:!!old?.draft,off:!k.enabled,updated:k.updatedAt}
  }
  return {...old,off:!k.enabled} as Entry
 })]
}
export function platformItem(id:string,d:Draft):PlatformSkill{
 const fields=d.fields?.slice(1)||[]
 if(d.param)fields.unshift({name:d.param,type:d.paramType as 'string'|'number'|'boolean',required:d.fields?.[0]?.required??true})
 return {id,name:d.name,description:d.desc,category:d.category,instruction:d.instruction,skillPackage:build(d),roles:d.roles.map(r=>r==='教师'?'教师端':'学生端'),enabled:true,fields,outputSchema:d.schema||'{"type":"object"}',updatedAt:''}
}
export function ready(owner:string,m:Model){
 return m.enabled&&configuredModel(m)&&(isLocalConnection(modelConnection(m))||!!providerKey(owner,m))
}
export async function invoke(owner:string,m:Model,d:Draft,input:string,create:boolean,signal:AbortSignal){
 if(!ready(owner,m))throw Error('请在模型管理中启用文本模型并配置供应商 Key。')
 const system=create?'你是教学技能设计师。根据需求创建或修订完整技能，保留未要求修改的内容。仅输出 JSON 对象，若明确要求调整开放范围，用 roles 数组表示，元素仅允许“教师”或“学生”，否则省略 roles。其余字段均为字符串： name 技能名最多48字、category 分类最多40字、desc 用途最多500字、instruction 可执行指令最多4000字、sample 测试样例、param 英文参数名。':
 packageRuntimeText(build(d),input)+'\n输出结构：'+(d.schema||'{"type":"object"}')
 const content=create?{需求:input,当前技能:{roles:d.roles,name:d.name,category:d.category,desc:d.desc,instruction:d.instruction,param:d.param,sample:d.sample}}:
 {参数:d.param,输入:input}
 const result=await requestModelConnection(modelConnection(m)!,m.name,providerKey(owner,m),[{role:'system',content:system},{role:'user',content:JSON.stringify(content)}],signal,false)
 if(!result.text.trim())throw Error('模型没有返回有效内容')
 return result.text
}
// Explicit single-role requests take precedence even if the model omits roles.
// The model alone may never add access to a restricted draft.
function requestedRoles(request:string,current:string[],suggestion:unknown):string[]{
 const scope=request.replace(/\s+/g,'')
 const explicit=scope.match(/(?:^|[，。；、,;]|请|改为|设为|调整为)(?:仅限?|只)(?:允许|供|面向|对)?(教师|老师|学生)(?:端)?(?:可用|使用|可见|可使用|开放|访问|可以使用|[，。；、,;]|$)/)
 if(explicit)return [explicit[1]==='学生'?'学生':'教师']
 if(/(?:^|[，。；、,;]|请|改为|设为|调整为)(?:师生|教师和学生|学生和教师)(?:均|都)?(?:可用|可见|可以使用|可使用)/.test(scope))return ['教师','学生']
 if(!Array.isArray(suggestion)||!suggestion.length)return current
 if(!suggestion.every(r=>r==='教师'||r==='学生'))throw Error('模型返回的开放范围无效，请重新生成或手动设置')
 const narrowed=current.filter(r=>suggestion.includes(r))
 return narrowed.length?narrowed:current
}
export function parseDraft(text:string,d:Draft,request:string):Draft{
 let data
 try{data=JSON.parse(text.trim().replace(/^```(json)?\s*/i,'').replace(/\s*```$/,''))}catch{throw Error('模型未返回有效 JSON，请重试或换用其他模型')}
 const next={...d,roles:requestedRoles(request,d.roles,data?.roles)}
 for(const key of ['name','category','desc','instruction','sample','param'] as const){
  const value=data?.[key]
  if(typeof value!=='string'||!value.trim())throw Error('模型返回缺少有效字段 '+key)
  next[key]=value.trim()
 }
 if(next.name.length>48||next.category.length>40||next.desc.length>500||next.instruction.length>4000)throw Error('生成内容过长，请要求模型精简后重试')
 return next
}
