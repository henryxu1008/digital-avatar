import type {Store,User} from './identity.ts';
import {activeUser} from './identity.ts';
import {skillsFor} from './student-skills.ts';
export type TrainingProductStatus='草稿'|'待审核'|'已下架';
export type TrainingProduct={id:string;name:string;description:string;avatarId:number;skillId:string;price:string;status:TrainingProductStatus;updatedAt:string};
export type TrainingProductInput=Omit<TrainingProduct,'id'|'status'|'updatedAt'>&{id?:string};
export type TrainingOrder={id:string;productId:string;productName:string;price:string;status:'待确认'|'待执行'|'执行中'|'已交付'|'已退款'|'异常待处理';createdAt:string;result?:string;taskId?:string;refundId?:string};
function own(s:Store,u:User){const a=activeUser(s,u.id);return a?.role==='学生端'?s.personal[a.id]:undefined}
export function productsFor(s:Store,u:User){return own(s,u)?.trainingProducts||[]}
export function ordersFor(s:Store,u:User){return own(s,u)?.trainingOrders||[]}
export function validCapability(s:Store,u:User,p:Pick<TrainingProduct,'avatarId'|'skillId'>){const owner=own(s,u);return !!owner?.avatars.some(a=>a.id===p.avatarId)&&skillsFor(s,u).some(k=>k.id===p.skillId&&k.enabled&&k.avatarIds.includes(p.avatarId)&&(k.kind!=='agent'||owner.avatars.some(a=>String(a.id)===k.config)))}
export function saveTrainingProduct(s:Store,u:User,d:TrainingProductInput):Store{
 const owner=own(s,u),all=productsFor(s,u),old=all.find(x=>x.id===d.id),name=d.name.trim(),description=d.description.trim(),price=d.price.trim();
 if(!owner||d.id&&(!old||old.status==='待审核')||!name||name.length>80||!description||description.length>1000||!/^\d{1,6}(?:\.\d{1,4})?$/.test(price)||Number(price)<=0||!validCapability(s,u,d)||all.some(x=>x.id!==d.id&&x.name===name))return s;
 const item:TrainingProduct={id:old?.id||crypto.randomUUID(),name,description,avatarId:d.avatarId,skillId:d.skillId,price:Number(price).toFixed(4),status:'草稿',updatedAt:new Date().toISOString()};
 return {...s,personal:{...s.personal,[u.id]:{...owner,trainingProducts:old?all.map(x=>x.id===item.id?item:x):[item,...all]}}};
}
export function changeTrainingProduct(s:Store,u:User,id:string,action:'submit'|'withdraw'|'remove'):Store{
 const owner=own(s,u),all=productsFor(s,u),item=all.find(x=>x.id===id);
 if(!owner||!item)return s;
 if(action==='submit'&&(item.status!=='草稿'||!validCapability(s,u,item)))return s;
 if(action==='withdraw'&&item.status!=='待审核')return s;
 if(action==='remove'&&(item.status==='待审核'||ordersFor(s,u).some(o=>o.productId===id)))return s;
 return {...s,personal:{...s.personal,[u.id]:{...owner,trainingProducts:action==='remove'?all.filter(x=>x.id!==id):all.map(x=>x.id===id?{...x,status:action==='submit'?'待审核':'草稿',updatedAt:new Date().toISOString()}:x)}}};
}
