import type {PoolClient} from 'pg';
import {TeachingError,fail,type Actor} from './context.ts';
import {authorizedCourses,rosterCourseIds} from './db.ts';
import {marketActor} from './market-actor.ts';
import {intact,type Copies,type Product,type Spec} from './market-publication.ts';
import type {PublicationPolicy} from './library-graph.ts';
import {resolveMaterials} from './agent-materials.ts';
import {avatarMounts,visible} from './resource-read.ts';
import {parseSkill} from './resource-write.ts';
import type {ConversationGateway} from './conversation-tasks.ts';
import {digest} from './digest.ts';
import {marketVersionCapabilityNotice} from '../../shared/market-media-intent.ts';

export type Visitor={iss:string;sub:string;role:'访客端';courseIds:number[];permissions?:string[];visitorRef:string;exp?:number};
export type Principal=Actor|Visitor;
export type MarketConfig={
 issuer:string;oidc:boolean;paused:boolean;dispatch:boolean;open:boolean;copies:Copies;
 settlementEnabled?:boolean;
 models:ConversationGateway['models'];policy?:PublicationPolicy;commissionRate:number;commissionVersion:string;
 authorized:(ref:string,id:string,version:number,buyer:string,c:PoolClient,role:string)=>Promise<boolean>;
};
export const unavailable=():never=>fail(404,'商品已下架、版本已变化或当前无权使用。');
export const changed=():never=>fail(409,'版本已变化，请重新核对后提交。');
export function checkText(check:Awaited<ReturnType<PublicationPolicy>>,text:string){
 if(check?.(text))fail(403,'内容未通过公开发布审核。');
}
export function product(p:Product,privateView=false){
 const {id,version,revision,name,description,owner_id:ownerId,state,spec:s}=p;
 const {audience,courseId,model:{modelId,model,revision:modelRevision},inputRate,outputRate,commissionRate,avatarName,allowOpen}=s;
 return {id,version,revision,name,description,category:s.category,ownerId:s.official?'platform':ownerId,ownerRole:p.owner_role,state,audience,courseId,modelId,model,modelRevision,inputRate,
  outputRate,commissionRate,avatarName,allowOpen,capabilityNotice:marketVersionCapabilityNotice,...(privateView?{...s.selection.avatar,resources:s.resources,reason:p.reason,updatedAt:p.updated_at}: {})};
}
export function service(p:Product){
 const {commissionRate,commissionVersion,inputRate,outputRate,model}=p.spec;
 return {id:p.id,version:String(p.version),modelId:model.modelId,inputRate,outputRate,pricingMode:'product',
  accrual:{ownerId:p.spec.official?'platform':p.owner_id,pricingMode:'product',commissionRate,commissionVersion}};
}
export const eligible=(a?:Principal):a is Actor=>a?.role==='学生端'||a?.role==='教师端';
async function course(c:PoolClient,a:Actor,id?:number){
 if(!id||!(await authorizedCourses(c,a,id)).length)unavailable();
}
export async function material(c:PoolClient,a:Actor,s:Spec,config:MarketConfig,review:boolean){
 if(s.audience==='course')await course(c,a,s.courseId);
 const checks=await config.policy?.(c);
 // One locked policy throughout validation of this item and its materials.
 const policy=()=>checks;
 if(checks?.fingerprint!==s.policy)changed();
 if(s.official){
  if(a.role!=='管理端'||Object.keys(s.selection).length||s.allowOpen||s.audience!=='public')changed();
  return {avatarName:s.avatarName,resources:[]};
 }
 const {avatarId}=s.selection.avatar!;
 // Serialize final authorization with mount replacement and resource archive.
 const mounts=await avatarMounts(c,a,avatarId,policy,'share');
 const {persona,sources,skills}=await resolveMaterials(c,a,s.selection,policy);
 const inputs=[...sources,...skills];
 if(inputs.some(r=>r.runId))fail(403,'实验实训资料不能通过个人商品发布。');
 if(inputs.length){
  const pinned=await visible(c,a,policy,{ids:inputs.map(r=>r.resourceId),detail:review,lock:true});
  if(inputs.some(r=>!pinned.some(v=>v.available&&v.resourceId===r.resourceId&&r.revision===v.revision)))changed();
  if(review&&checks){
   for(const r of pinned){
    for(const part of [r.title,r.text,r.file?.name??''])checkText(checks,part);
    if(r.kind==='skill'){
     const pkg=await parseSkill(c,a,r.file!);
     for(const file of pkg.files)if(file.encoding==='utf8')checkText(checks,file.content);
    }
    if(r.fragmentCount){
     const {rows}=await c.query(`SELECT fragment->>'text' AS text FROM teaching.asset_fragments
      WHERE iss=$1 AND resource_id=$2 AND revision=$3 ORDER BY ordinal`,[a.iss,r.resourceId,r.revision]);
     if(rows.length!==r.fragmentCount)changed();
     checkText(checks,rows.map(r=>r.text).join('\n'));
    }
   }
  }
 }
 if(mounts.unavailable)changed();
 if(review)for(const value of Object.values(persona!))checkText(checks,value);
 return {avatarName:persona!.name,resources:inputs.map(r=>r.title)};
}
export async function approved(c:PoolClient,p:Product,config:MarketConfig,review=false){
 const seller:Actor={iss:p.iss,sub:p.owner_id,role:p.owner_role,courseIds:[]};
 if(p.spec.official){
  if(!p.id.startsWith('official-')||seller.role!=='管理端')changed();
  seller.permissions=['products:manage'];
 }
 await marketActor(c,seller,p.spec.official?'products:manage':undefined,config.oidc);
 seller.courseIds=await rosterCourseIds(c,seller);
 if(p.spec.allowOpen&&!config.open)unavailable();
 if(review){
  const checks=await config.policy?.(c);
  checkText(checks,p.name);checkText(checks,p.description);
 }
 const models=await config.models(seller);
 const model=models.find(m=>m.modelId===p.spec.model.modelId);
 if(!model||digest(model)!==digest(p.spec.model))changed();
 await material(c,seller,p.spec,config,review);
 return seller;
}
export async function live(c:PoolClient,a:Principal|undefined,p:Product|undefined,config:MarketConfig){
 if(!p||config.paused||p.state!=='live')return unavailable();
 if(p.spec.audience!=='public'){
  if(!eligible(a))return unavailable();
  if(p.spec.audience==='course')await course(c,a,p.spec.courseId);
 }
 try{
  const seller=await approved(c,p,config);
  if(!await intact(p,config.copies,c))fail(503,'正在核对发布副本，请稍后重试。');
  return seller;
 }catch(e){
  if(e instanceof TeachingError&&e.status===503)throw e;
  if(!(e instanceof Error&&'status' in e))throw e;
  if(Number(e.status)>=500)fail(503,'暂时无法核对服务配置，请稍后重试。');
  return unavailable();
 }
}
