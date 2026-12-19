import type {Store,User} from './identity.ts';
import {activeUser,audit} from './identity.ts';
import {normalizeEmployeeNumber,employeeNumberIssue} from './employee-number.ts';
import {validProfileOrganizationChange} from './profile-organizations.ts';

export type TeacherProfileInput={name:string;employeeNumber?:string;orgId?:string};
export function sameTeacherProfile(a:TeacherProfileInput,b:TeacherProfileInput){
 return a.name===b.name&&normalizeEmployeeNumber(a.employeeNumber)===normalizeEmployeeNumber(b.employeeNumber)&&a.orgId===b.orgId;
}
export function saveTeacherProfile(s:Store,user:User,input:TeacherProfileInput,expected?:TeacherProfileInput):Store{
 const actor=activeUser(s,user.id),name=input.name.trim(),employeeNumber=normalizeEmployeeNumber(input.employeeNumber);
 if(!actor||actor.role!=='教师端'||!name||name.length>80||employeeNumberIssue(s.users,actor.id,employeeNumber))return s;
 const orgId=input.orgId??actor.orgId;
 if(!validProfileOrganizationChange(s,actor.orgId,orgId)||expected&&!sameTeacherProfile(actor,expected)||sameTeacherProfile(actor,{name,employeeNumber,orgId}))return s;
 return audit({...s,users:s.users.map(u=>u.id===actor.id?{...u,name,orgId,employeeNumber:employeeNumber||undefined}:u)},actor,'更新教师个人信息 '+actor.id);
}
