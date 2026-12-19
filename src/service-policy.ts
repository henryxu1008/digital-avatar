import type {Store,User} from './identity.ts';
import {activeUser,courseIds} from './identity.ts';
import type {TrainingProduct} from './training-commerce.ts';

export const serviceCategories=['课程教学','编程开发','学术科研','学习辅导','实验实训','行业应用'] as const;
export type ServicePolicy={category:string;inputRate:string;outputRate:string;freeCourseIds:number[];courseId?:number};
export type ServiceUsage={id:string;sessionId:string;productId:string;productName:string;version:string;ownerId:string;buyerId:string;inputRate:string;outputRate:string;inputTokens:number;outputTokens:number;points:number;freeReason?:string;commission?:number;authorShare?:number;platformRetained?:number;commissionRate?:number;commissionVersion?:string;courseId?:number;time:string;estimated:true};
export const validTokenRate=(v:string)=>/^\d{1,4}(?:\.\d{1,4})?$/.test(v)&&Number(v)>0;
export function validServicePolicy(s:Store,u:User,p:ServicePolicy){
 const actor=activeUser(s,u.id),rate=validTokenRate;
 if(!actor||!['教师端','学生端'].includes(actor.role)||!serviceCategories.includes(p.category as typeof serviceCategories[number])||!rate(p.inputRate)||!rate(p.outputRate))return false;
 const allowed=actor.role==='教师端'?courseIds(s,actor):[];
 return Array.isArray(p.freeCourseIds)&&p.freeCourseIds.every(id=>allowed.includes(id))&&(p.courseId===undefined||allowed.includes(p.courseId));
}
export function serviceFreeReason(s:Store,buyerId:string,ownerId:string,p:TrainingProduct):string|undefined{
 return undefined;
}
// The local prototype has no model usage receipt. This estimate is explicitly labelled in the UI.
export function estimateTokens(text:string){return Math.max(1,Math.ceil(Array.from(text).length/2))}
export function serviceCost(p:ServicePolicy,input:number,output:number){const raw=input*Number(p.inputRate)+output*Number(p.outputRate);return raw>0?Math.max(0.0001,Math.round(raw*10)/10000):0}
