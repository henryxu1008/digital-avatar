import type {Pool,PoolClient} from 'pg';
import {toolAck,toolsData,type ToolData,type ToolInput} from '../../shared/school-tools.ts';
import {resourceInputSchema} from '../../shared/resource-api.ts';
import {makeSkillPackage,skillPackageCodec} from '../../shared/skill-package.ts';
import {inTransaction,lockSchool,lockCapability} from './db.ts';
import {fail,type Actor} from './context.ts';
import {requireResourceFile} from './resource-uploads.ts';
import {storeStudioPackage} from './resource-write.ts';
import {avatarMounts} from './resource-read.ts';
import {digest} from './digest.ts';
import type {PublicationPolicy} from './library-graph.ts';
import {services,requireMcpPins,lockToolCatalog} from './school-tool-catalog.ts';

type Entry=ToolData['entries'][number];
type Current=Entry&{fileId?:string;assetRevision:number;deleted?:boolean};
type Section='skill'|'mcp';
const stale=()=>fail(409,'配置已变化，请重新打开后核对。');
const {syncSkillMain}=skillPackageCodec(value=>value);
async function grant(c:PoolClient,a:Actor,section:Section,write:boolean){
 if(a.role==='管理端')await lockCapability(c,a,section==='skill'?'skills:manage':'mcp:manage');
 else{
  if(section!=='mcp'||write)fail(403,'没有此项管理授权。');
  await lockSchool(c,a);
 }
}
async function studio(c:PoolClient,iss:string){
 const {rows}=await c.query<{data:Current}>(`SELECT DISTINCT ON (id) data FROM teaching.capability_versions
  WHERE iss=$1 AND kind='skill' ORDER BY id,revision DESC`,[iss]);
 const {rows:[group]}=await c.query<{revision:number;data:{categories:ToolData['categories']}}>(`
  SELECT revision,data FROM teaching.capability_versions WHERE iss=$1 AND kind='categories'
  ORDER BY revision DESC LIMIT 1`,[iss]);
 return {entries:rows.map(r=>r.data),categories:group?.data.categories,categoryRevision:group?.revision??0};
}
export function readTools(pool:Pool,a:Actor,section:Section){
 return inTransaction(pool,async c=>{
  await grant(c,a,section,false);
  await lockToolCatalog(c,a.iss);
  const result:ToolData={services:[],entries:[],records:[],categoryRevision:0};
  if(section==='mcp'){
   result.services=await services(c,a);
   const logs=await c.query<{data:ToolData['records'][number]}>(`SELECT data FROM teaching.capability_versions
    WHERE iss=$1 AND kind='test' AND revision=2 AND data->>'source'='school-mcp' AND ($2 OR actor=$3 AND role=$4) ORDER BY created_at DESC LIMIT 500`,
    [a.iss,a.role==='管理端',a.sub,a.role]);
   result.records=logs.rows.map(({data:{id,actorId,time,ref,durationMs,status,origin}})=>({id,actorId,time,ref,durationMs,status,origin}));
  }else{
   const {entries,...settings}=await studio(c,a.iss);
   Object.assign(result,settings);
   result.entries=entries.filter(e=>!e.deleted).map(({assetRevision,fileId,...item})=>item);
  }
  return toolsData.parse(result);
 });
}
async function changeSkill(c:PoolClient,a:Actor,requestId:string,v:Extract<ToolInput,{kind:'skill'}>,policy?:PublicationPolicy){
 const {entries,categories}=await studio(c,a.iss);
 const {expectedRevision,id,action}=v,prior=entries.find(e=>e.id===id);
 if(prior?.deleted||(prior?.revision??0)!==expectedRevision)return stale();
 const history=prior?.history??[],published=history[0]?.data;
 const updated=new Date().toISOString(),revision=expectedRevision+1;
 const data=action==='draft'||action==='publish'?v.data:action==='discard'?published:prior?.data;
 if(!data||!prior&&action!=='draft'&&action!=='publish'||action==='discard'&&(!published||!prior?.draft))return stale();
 const next:Current={id,data,updated,revision,history,draft:prior?.draft??true,off:prior?.off??false,
  fileId:prior?.fileId,assetRevision:prior?.assetRevision??0};
 if(action==='draft'){next.draft=true;return next}
 if(action==='discard'){next.draft=false;return next}
 if(action==='delete'){
  if(!prior)return stale();
  next.deleted=true;
  if(!published)return next;
 }else if(action==='publish'){
  if(!v.fileId||!data.desc.trim()||!data.instruction.trim()||!data.roles.length||!data.category.trim()||
    categories&&!categories.some(r=>r.name===data.category&&r.enabled))fail(400,'请核对技能包、开放范围和分类。');
  if(entries.some(r=>!r.deleted&&r.id!==id&&r.history[0]?.data.name===data.name))fail(409,'技能名称已存在。');
  await requireResourceFile(c,a,v.fileId);
  next.fileId=v.fileId;next.draft=false;next.off=false;
  next.history=[{n:(history[0]?.n??0)+1,data,date:updated.slice(0,10),note:v.note??'发布技能'},...history].slice(0,4);
 }else{
  if(!published||next.off===(action==='disable'))return stale();
  next.off=action==='disable';
 }
 const live=next.history[0].data;
 const pkg=live.main&&live.slug?syncSkillMain({slug:live.slug,files:[live.main,...live.extras]},live.desc,live.instruction):
  makeSkillPackage(live.slug||live.name,live.desc,live.instruction,live.extras);
 const fields=live.fields?.slice(1)??[];
 if(live.param)fields.unshift({name:live.param,type:live.paramType,required:live.fields?.[0]?.required??true});
 const enabled=!next.off&&!next.deleted;
 const resourceId=id.slice(8);
 const fieldsForAsset=resourceInputSchema.safeParse({kind:'skill',links:[],title:live.name,text:live.desc,
  fileId:next.fileId,expectedRevision:next.assetRevision,resourceId:next.assetRevision?resourceId:undefined,published:enabled,indexed:false,
  privateMeta:{kind:'skill',category:live.category,roles:live.roles.map(r=>r+'端'),enabled,fields,outputSchema:live.schema||'{"type":"object"}'}});
 if(!fieldsForAsset.success)fail(400,'技能字段无效。');
 await storeStudioPackage(c,a,requestId,{...fieldsForAsset.data,resourceId},!!next.deleted,policy,pkg);
 next.assetRevision++;
 return next;
}

export function writeTool(pool:Pool,a:Actor,requestId:string,v:ToolInput,policy?:PublicationPolicy){
 return inTransaction(pool,async c=>{
  await grant(c,a,v.kind==='skill'||v.kind==='categories'?'skill':'mcp',v.kind!=='test');
  await lockToolCatalog(c,a.iss,true);
  // A browser report cannot attest an external execution, even on replay.
  if(v.kind==='test'){
   await requireMcpPins(c,a,[v.ref]);
   if(a.role!=='管理端'){
    if(!v.avatarId)fail(403,'缺少工具挂载授权。');
    const current=await avatarMounts(c,a,v.avatarId,policy);
    if(!current.mcp?.some(ref=>digest(ref)===digest(v.ref)))fail(403,'工具授权已撤回。');
   }
   return fail(400,'不接受客户端申报的执行结果。请从原页发起服务端调用。');
  }
  const hash=digest(v),key=[a.iss,a.sub,a.role,requestId];
  const {rows:[prior]}=await c.query<{revision:number;digest:string}>(`
   SELECT revision,digest FROM teaching.capability_versions WHERE iss=$1 AND actor=$2 AND role=$3 AND request_id=$4`,key);
  if(prior){
   if(prior.digest!==hash)fail(409,'请求编号已被占用。');
   return toolAck.parse({requestId,revision:prior.revision});
  }
  const id=v.kind==='skill'?v.id:v.kind==='categories'?'categories':v.service.id;
  const revision=v.expectedRevision+1;
  let data:unknown;
  if(v.kind==='skill')data=await changeSkill(c,a,requestId,v,policy);
  else if(v.kind==='categories'){
   const {entries,categoryRevision}=await studio(c,a.iss);
   if(v.expectedRevision!==categoryRevision)return stale();
   const names=v.categories.map(r=>r.name);
   if(entries.some(r=>!r.deleted&&[r.data,...r.history.map(h=>h.data)].some(d=>!!d.category&&!names.includes(d.category))))
    fail(409,'已使用的分类请先在技能中解除引用。');
   data={categories:v.categories};
  }else{
   const current=(await services(c,a)).find(s=>s.id===id);
   if((current?.revision??0)!==v.expectedRevision)return stale();
   if(current&&current.endpoint!==v.service.endpoint&&v.service.tools.some(t=>t.enabled||t.roles.length))
    fail(409,'更改地址后必须重新发现并授权工具。');
   data=v.service;
  }
  await c.query(`INSERT INTO teaching.capability_versions (iss,actor,role,request_id,kind,id,digest,data,revision)
   VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[...key,v.kind,id,hash,data,revision]);
  return toolAck.parse({requestId,revision});
 });
}
