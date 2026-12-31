import {audiences,draftPrompt,recentVersions} from './skill-studio-policy'
import type {Store,Model} from './identity'
import type {PlatformSkill} from './platform-skills'
import {platformSkills} from './platform-skills'
import type {PackageFile} from './skill-package'
import {makeSkillPackage,syncSkillMain,packageRuntimeText} from './skill-package'
import {configuredModel,isLocalConnection,modelConnection,requestModelConnection} from './model-connection'
import {supportsText,declaredTasks} from './model-capabilities'
import {providerKey,providerFor,serverChat,serverModel} from './provider-catalog'
import {automaticTextModels} from './smart-model-routing'

export type Draft={name:string;category:string;desc:string;instruction:string;sample:string;roles:string[];model:string;kind:number;param:string;paramType:string;extras:PackageFile[];slug?:string;main?:PackageFile;fields?:PlatformSkill['fields'];schema?:string}
export type Version={n:number;data:Draft;date:string;note:string}
export type Entry={id:string;data:Draft;history:Version[];draft:boolean;off:boolean;updated:string}
export function blank():Draft{
 return {name:'',category:'教学辅助',desc:'',instruction:'',sample:'',roles:[],model:'',kind:0,param:'material',paramType:'string',extras:[]}
}
export const build=(d:Draft)=>d.main&&d.slug
 ?syncSkillMain({slug:d.slug,files:[d.main,...d.extras]},d.desc,d.instruction)
 :makeSkillPackage(d.slug||d.name,d.desc,d.instruction,d.extras)
export function directory(store:Store):Entry[]{
 const saved=store.skillStudio||[]
 const live=platformSkills(store)
 return [...saved.filter(r=>!r.history.length&&!live.some(k=>k.id===r.id)),...live.map((k,i)=>{
  const old=saved.find(r=>r.id===k.id)
  const settings=old?.draft?old.history[0]?.data:old?.data
  const data:Draft={...blank(),model:settings?.model??'',sample:settings?.sample??'',kind:settings?.kind??i%8,name:k.name,category:k.category,desc:k.description,instruction:k.instruction,roles:k.roles.map(r=>r.slice(0,-1)),fields:k.fields,schema:k.outputSchema,param:k.fields[0]?.name||'',paramType:k.fields[0]?.type||'string',slug:k.skillPackage?.slug,main:k.skillPackage?.files.find(f=>f.path==='SKILL.md'),extras:k.skillPackage?.files.filter(f=>f.path!=='SKILL.md')||[]}
  const history=recentVersions(old?.history||[])
  const latest=history[0]
  if(!latest||old?.updated!==k.updatedAt){
   return {id:k.id,data:old?.draft?old.data:data,history:recentVersions([{n:(latest?.n||0)+1,data,date:k.updatedAt.slice(0,10),note:'平台版本'},...history]),draft:!!old?.draft,off:!k.enabled,updated:k.updatedAt}
  }
  return {...old!,history,off:!k.enabled}
 })]
}
export function platformItem(id:string,d:Draft):PlatformSkill{
 const fields=d.fields?.slice(1)||[]
 if(d.param)fields.unshift({name:d.param,type:d.paramType as 'string'|'number'|'boolean',required:d.fields?.[0]?.required??true})
 return {id,name:d.name,description:d.desc,category:d.category,instruction:d.instruction,skillPackage:build(d),roles:d.roles.map(r=>{if(audiences.some(role=>role===r))return (r+'端') as PlatformSkill['roles'][number];throw Error('开放范围无效')}),enabled:true,fields,outputSchema:d.schema||'{"type":"object"}',updatedAt:''}
}
export function modelBlock(m:Model){
 if(!m.enabled)return '已停用'
 if(!declaredTasks(m).length)return '待确认能力'
 if(!supportsText(m))return '不支持文本对话'
 if(!configuredModel(m))return '接入配置不完整'
 if(!isLocalConnection(modelConnection(m))&&!providerFor(m))return '供应商未匹配'
 return ''
}
export function ready(owner:string,m:Model){
 return !modelBlock(m)&&(isLocalConnection(modelConnection(m))||!!providerKey(owner,m)||!!serverModel(owner,m))
}
export function automaticStudioModel(store:Store,owner:string){
 return automaticTextModels(store,'general',false,true,store.modelRouting?.smartRouting?.preferLowCost??true)
  .find(m=>ready(owner,m));
}
export async function invoke(owner:string,m:Model,d:Draft,input:string,create:boolean,signal:AbortSignal,school?:string){
 if(!ready(owner,m))throw Error('请在模型管理中启用文本模型并配置供应商 Key。')
 const system=create?draftPrompt:
 packageRuntimeText(build(d),input)+'\n输出结构：'+(d.schema||'{"type":"object"}')
 const content=create?{需求:input,当前技能:{roles:d.roles,name:d.name,category:d.category,desc:d.desc,instruction:d.instruction,param:d.param,sample:d.sample}}:
 {参数:d.param,输入:input}
 if(school){
  if(!serverModel(owner,m))throw Error('校方调试需要已授权的服务端模型。')
  const {fingerprintOf,reserveOperation}=await import('./operation-receipt.ts')
  const started=Date.now()
  const key='studio-invoke/'+await fingerprintOf([school,owner,m.id,m.provider,m.name,system,content])
  const operation=await reserveOperation(key,started)
  const reply=await serverChat(owner,m,system,JSON.stringify(content),signal,undefined,operation.id)
  await operation.confirm()
  return reply.text
 }
 if(serverModel(owner,m))return (await serverChat(owner,m,system,JSON.stringify(content),signal)).text
 const result=await requestModelConnection(modelConnection(m)!,m.name,providerKey(owner,m),[{role:'system',content:system},{role:'user',content:JSON.stringify(content)}],signal,false)
 if(!result.text.trim())throw Error('模型没有返回有效内容')
 return result.text
}
