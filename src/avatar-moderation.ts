import type {Store,User} from './identity.ts';
import {activeUser,isFull,audit} from './identity.ts';
export type AvatarRestriction={ownerId:string;avatarId:number;blocked:boolean;reason:string;updatedAt:string;operatorId:string};
export function avatarBlocked(s:Store,ownerId:string,avatarId:number){return !!s.avatarRestrictions?.find(r=>r.ownerId===ownerId&&r.avatarId===avatarId)?.blocked}
export function governedAvatars(s:Store,u:User){
 const actor=activeUser(s,u.id);if(!actor||!isFull(actor))return [];
 return s.users.filter(o=>['学生端','教师端'].includes(o.role)).flatMap(o=>(s.personal[o.id]?.avatars||[]).filter(a=>a.visibility!=='仅自己'||s.personal[o.id]?.trainingProducts?.some(p=>p.avatarId===a.id&&p.status==='已发布')).map(a=>({ownerId:o.id,ownerName:o.name,id:a.id,name:a.name,visibility:a.visibility,restriction:s.avatarRestrictions?.find(r=>r.ownerId===o.id&&r.avatarId===a.id)})));
}
export function setAvatarRestriction(s:Store,u:User,ownerId:string,avatarId:number,blocked:boolean,reason:string):Store{
 const actor=activeUser(s,u.id);reason=reason.trim();
 if(!actor||!isFull(actor)||!reason||reason.length>500||!governedAvatars(s,actor).some(a=>a.ownerId===ownerId&&a.id===avatarId))return s;
 const old=s.avatarRestrictions?.find(r=>r.ownerId===ownerId&&r.avatarId===avatarId);if(!!old?.blocked===blocked)return s;
 const row:AvatarRestriction={ownerId,avatarId,blocked,reason,updatedAt:new Date().toISOString(),operatorId:actor.id};
 return audit({...s,avatarRestrictions:[row,...(s.avatarRestrictions||[]).filter(r=>r!==old)]},actor,(blocked?'限制':'恢复')+'分身对外访问 '+ownerId+'/'+avatarId);
}
