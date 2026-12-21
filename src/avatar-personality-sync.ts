import type {Store,User} from './identity.ts';
import {activeUser,audit} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';
import {ownAvatar,saveSoul} from './personal-avatar.ts';
import {personalitySnapshot,productPersonality,samePersonality,validPersonality} from './avatar-personality.ts';
import type {AvatarPersonality,PersonalitySnapshot} from './avatar-personality.ts';
import {contentBlocked} from './content-safety.ts';

export type PersonalityChange={id:string;ownerId:string;avatarId:number;time:string;actorId:string;before:PersonalitySnapshot;after:PersonalitySnapshot;products:{id:string;before:PersonalitySnapshot;afterVersion:string}[];rolledBackAt?:string};
export type PersonalityReview={id:string;ownerId:string;avatarId:number;candidate:PersonalitySnapshot;baseVersion:string;products:{id:string;updatedAt:string}[];createdAt:string;status:'待处理'|'已通过'|'已驳回'|'已撤回';reviewerId?:string;reviewNote?:string;reviewedAt?:string};
const timeAfter=(previous:string)=>new Date(Math.max(Date.now(),(Date.parse(previous)||0)+1)).toISOString();
function validInput(p:AvatarPersonality){
 return (['identity','values','style','boundaries'] as const).every(k=>typeof p[k]==='string'&&!!p[k].trim()&&p[k].length<=1000);
}
export function personalityRisk(s:Store,p:AvatarPersonality){
 const text=[p.identity,p.values,p.style,p.boundaries].join('\n');
 return (['公开发布','对话输入','对话输出'] as const).some(scope=>contentBlocked(s,text,scope));
}
export function personalityProducts(s:Store,ownerId:string,avatarId:number){
 return (s.personal[ownerId]?.trainingProducts||[]).filter(p=>p.avatarId===avatarId&&p.status==='已发布');
}
function selection(s:Store,ownerId:string,avatarId:number,ids:string[]){
 const products=personalityProducts(s,ownerId,avatarId);
 return new Set(ids).size===ids.length&&ids.every(id=>products.some(p=>p.id===id))?products.filter(p=>ids.includes(p.id)):undefined;
}
export function syncAvatarPersonality(s:Store,u:User,avatarId:number,input:AvatarPersonality,ids:string[],expectedVersion:string):Store{
 const actor=activeUser(s,u.id),avatar=ownAvatar(s,u,avatarId),selected=selection(s,u.id,avatarId,ids);
 if(!actor||!avatar||!selected||!validInput(input))return s;
 const before=personalitySnapshot(avatar),after=personalitySnapshot(input);
 if(before.version!==expectedVersion||!validPersonality(after)||personalityRisk(s,after)||samePersonality(before,after)&&!selected.some(p=>!samePersonality(productPersonality(s,u.id,p),after)))return s;
 const next=saveSoul(s,actor,avatarId,after);if(next===s)return s;
 const p=next.personal[u.id],affected:PersonalityChange['products']=[];
 const trainingProducts=p.trainingProducts?.map(product=>{
  if(!selected.some(x=>x.id===product.id)||samePersonality(productPersonality(s,u.id,product),after))return product;
  const old=productPersonality(s,u.id,product),updatedAt=timeAfter(product.updatedAt);
  const {versions,...previous}=product;
  affected.push({id:product.id,before:old,afterVersion:updatedAt});
  return {...product,personality:after,updatedAt,versions:[{...previous,personality:old},...(versions||[])]};
 });
 const change:PersonalityChange={id:crypto.randomUUID(),ownerId:u.id,avatarId,time:new Date().toISOString(),actorId:actor.id,before,after,products:affected};
 return audit({...next,personal:{...next.personal,[u.id]:{...p,trainingProducts}},personalityChanges:[change,...(s.personalityChanges||[])]},actor,'同步分身人格 '+avatarId+' · '+after.version+' · '+affected.length+' 件商品');
}
export function rollbackAvatarPersonality(s:Store,u:User,id:string):Store{
 const change=s.personalityChanges?.find(c=>c.id===id&&c.ownerId===u.id),avatar=change&&ownAvatar(s,u,change.avatarId);
 if(!change||!avatar||personalityRollbackIssue(s,u,id))return s;
 const owner=s.personal[u.id],products=owner.trainingProducts||[];
 if(change.products.some(ref=>!products.some(p=>p.id===ref.id&&p.avatarId===change.avatarId&&p.status==='已发布'&&p.updatedAt===ref.afterVersion)))return s;
 const next=saveSoul(s,u,change.avatarId,change.before);if(next===s)return s;
 const restored=next.personal[u.id],trainingProducts=restored.trainingProducts?.map(p=>{
  const ref=change.products.find(r=>r.id===p.id);if(!ref)return p;
  const {versions,...prior}=p;
  return {...p,personality:ref.before,updatedAt:timeAfter(p.updatedAt),versions:[prior,...(versions||[])]};
 });
 const personalityChanges=s.personalityChanges!.map(c=>c.id===id?{...c,rolledBackAt:new Date().toISOString()}:c);
 return audit({...next,personal:{...next.personal,[u.id]:{...restored,trainingProducts}},personalityChanges},u,'回退分身人格 '+change.avatarId+' · '+change.before.version);
}
export function personalityRollbackIssue(s:Store,u:User,id:string):string|undefined{
 const change=s.personalityChanges?.find(c=>c.id===id&&c.ownerId===u.id),avatar=change&&ownAvatar(s,u,change.avatarId);
 if(!change||!avatar)return '记录不存在或无权操作。';
 if(change.rolledBackAt)return '此记录已经回退。';
 const index=(s.personalityChanges||[]).findIndex(c=>c.id===id);
 if((s.personalityChanges||[]).slice(0,index).some(c=>c.ownerId===u.id&&c.avatarId===change.avatarId&&!c.rolledBackAt))return '分身已有后续同步记录，请先处理最新记录。';
 if(!samePersonality(personalitySnapshot(avatar),change.after))return '分身人格已有后续修改。';
 if(personalityRisk(s,change.before))return '原版本已触发当前安全规则。';
 if(change.products.some(ref=>!(s.personal[u.id]?.trainingProducts||[]).some(p=>p.id===ref.id&&p.avatarId===change.avatarId&&p.status==='已发布'&&p.updatedAt===ref.afterVersion)))return '关联服务状态或版本已有变化。';
}
export function personalityReviewIssue(s:Store,row:PersonalityReview):string|undefined{
 const owner=activeUser(s,row.ownerId),avatar=owner&&ownAvatar(s,owner,row.avatarId);
 if(row.status!=='待处理')return '复核已结束。';
 if(!avatar)return '提交人或分身已不可用。';
 if(personalitySnapshot(avatar).version!==row.baseVersion)return '分身人格已有后续修改，请重新提交。';
 if(row.products.some(r=>!personalityProducts(s,row.ownerId,row.avatarId).some(p=>p.id===r.id&&p.updatedAt===r.updatedAt)))return '关联服务已有变更，请重新提交。';
 if(personalityRisk(s,row.candidate))return '当前仍触发安全规则，暂不可通过。';
 if(samePersonality(personalitySnapshot(avatar),row.candidate)&&!row.products.some(r=>personalityProducts(s,row.ownerId,row.avatarId).some(p=>p.id===r.id&&!samePersonality(productPersonality(s,row.ownerId,p),row.candidate))))return '配置已经一致，无需重复同步。';
}
export function cancelPersonalityReview(s:Store,u:User,id:string):Store{
 const actor=activeUser(s,u.id),row=s.personalityReviews?.find(r=>r.id===id&&r.ownerId===u.id&&r.status==='待处理');
 if(!actor||!row)return s;
 return audit({...s,personalityReviews:(s.personalityReviews||[]).map(r=>r.id===id?{...r,status:'已撤回',reviewedAt:new Date().toISOString()}:r)},actor,'撤回人格安全复核 '+id);
}
export function requestPersonalityReview(s:Store,u:User,avatarId:number,input:AvatarPersonality,ids:string[],baseVersion:string):Store{
 const actor=activeUser(s,u.id),avatar=ownAvatar(s,u,avatarId),selected=selection(s,u.id,avatarId,ids);
 if(!actor||!avatar||!selected||Object.keys(input).some(k=>!['identity','values','style','boundaries'].includes(k))||!validInput(input))return s;
 const candidate=personalitySnapshot(input);
 if(personalitySnapshot(avatar).version!==baseVersion||!personalityRisk(s,candidate)||(s.personalityReviews||[]).some(r=>r.ownerId===u.id&&r.avatarId===avatarId&&r.status==='待处理'&&samePersonality(r.candidate,candidate)))return s;
 const row:PersonalityReview={id:crypto.randomUUID(),ownerId:u.id,avatarId,candidate,baseVersion,products:selected.map(p=>({id:p.id,updatedAt:p.updatedAt})),createdAt:new Date().toISOString(),status:'待处理'};
 return audit({...s,personalityReviews:[row,...(s.personalityReviews||[])]},actor,'提交人格安全复核 '+row.id);
}
export function reviewPersonality(s:Store,admin:User,id:string,approve:boolean,note:string):Store{
 const actor=activeUser(s,admin.id),row=s.personalityReviews?.find(r=>r.id===id&&r.status==='待处理');
 if(!actor||!canManageAdminPage(s,actor,'内容审核')||!row||!note.trim()||note.length>1000)return s;
 let next=s;
 if(approve){
  if(personalityReviewIssue(s,row))return s;
  const owner=activeUser(s,row.ownerId),products=personalityProducts(s,row.ownerId,row.avatarId);
  if(!owner||personalityRisk(s,row.candidate)||row.products.some(r=>!products.some(p=>p.id===r.id&&p.updatedAt===r.updatedAt)))return s;
  next=syncAvatarPersonality(s,owner,row.avatarId,row.candidate,row.products.map(p=>p.id),row.baseVersion);
  if(next===s)return s;
 }
 return audit({...next,personalityReviews:(next.personalityReviews||[]).map(r=>r.id===id?{...r,status:approve?'已通过':'已驳回',reviewerId:actor.id,reviewNote:note.trim(),reviewedAt:new Date().toISOString()}:r)},actor,'处理人格安全复核 '+id+' · '+(approve?'通过':'驳回'));
}
