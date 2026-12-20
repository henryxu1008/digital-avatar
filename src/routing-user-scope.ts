import type {Store,User} from './identity.ts';
import {classTeacherIds} from './class-teachers.ts';

export type RoutingUserScope='all'|'students'|'teachers'|'class'|'org';
export const eligibleRoutingUser=(u:User)=>u.status==='启用'&&(u.role==='学生端'||u.role==='教师端');
export function routingScopeUsers(s:Store,scope:RoutingUserScope,target:string):User[]{
 let members:Set<string>|undefined;
 if(scope==='class'){
  const c=s.classes.find(x=>x.id===target);
  members=new Set(c?[...c.studentIds,...classTeacherIds(c)]:[]);
 }
 if(scope==='org'){
  const orgs=new Set<string>(s.orgs.some(o=>o.id===target)?[target]:[]);
  let changed=true;
  while(changed){changed=false;for(const o of s.orgs)if(o.parentId&&orgs.has(o.parentId)&&!orgs.has(o.id)){orgs.add(o.id);changed=true}}
  return s.users.filter(u=>eligibleRoutingUser(u)&&orgs.has(u.orgId));
 }
 return s.users.filter(u=>eligibleRoutingUser(u)&&(!members||members.has(u.id))&&
  (scope!=='students'||u.role==='学生端')&&(scope!=='teachers'||u.role==='教师端'));
}
export function updateRoutingUsers(current:string[],ids:string[],add:boolean):string[]{
 const next=new Set(current);for(const id of ids){if(add)next.add(id);else next.delete(id)}return [...next];
}
