import {canManageAdminPage} from './admin-roles.ts';
import type {Store,User} from './identity.ts';
import {activeUser,isFull,audit,roundPoints} from './identity.ts';
export type CommissionPolicy={rate:number;version:string;updatedAt:string};
export function commissionPolicy(s:Store):CommissionPolicy{
 return s.commissionPolicy||{rate:20,version:'default-20',updatedAt:''};
}
export function saveCommissionPolicy(s:Store,u:User,rate:number):Store{
 const a=activeUser(s,u.id);
 if(!a||!canManageAdminPage(s,a,'额度与兑换码')||!Number.isFinite(rate)||rate<0||rate>100||Number(rate.toFixed(2))!==rate||rate===commissionPolicy(s).rate)return s;
 return audit({...s,commissionPolicy:{rate,version:crypto.randomUUID(),updatedAt:new Date().toISOString()}},a,'更新平台抽成比例 '+rate+'%');
}
export function splitServiceCharge(s:Store,points:number,buyerId:string,ownerId:string){
 const policy=commissionPolicy(s),commission=Math.min(points,roundPoints(points*policy.rate/100));
 const authorShare=ownerId==='platform'||ownerId===buyerId?0:roundPoints(points-commission);
 return {commission,authorShare,platformRetained:roundPoints(points-authorShare),commissionRate:policy.rate,commissionVersion:policy.version};
}
