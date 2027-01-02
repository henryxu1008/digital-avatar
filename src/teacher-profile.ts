import type {Store,User} from './identity.ts';
import {activeUser,audit} from './identity.ts';
import {normalizeEmployeeNumber,employeeNumberIssue} from './employee-number.ts';
import {validProfileOrganizationChange} from './profile-organizations.ts';
import {validProfilePhoto} from './profile-photo.ts';

export type TeacherProfileInput={name:string;employeeNumber?:string;orgId?:string;profilePhoto?:string;professionalTitle?:string};
export function sameTeacherProfile(a:TeacherProfileInput,b:TeacherProfileInput){
 return (a.professionalTitle||'')===(b.professionalTitle||'')&&a.name===b.name&&normalizeEmployeeNumber(a.employeeNumber)===normalizeEmployeeNumber(b.employeeNumber)&&a.orgId===b.orgId&&(a.profilePhoto||'')===(b.profilePhoto||'');
}
export function saveTeacherProfile(s:Store,user:User,input:TeacherProfileInput,expected?:TeacherProfileInput):Store{
 if(s.school)return s;
 const actor=activeUser(s,user.id),name=input.name.trim(),employeeNumber=normalizeEmployeeNumber(input.employeeNumber);
 if((input.professionalTitle||'').trim().length>80||!actor||actor.role!=='教师端'||!name||name.length>80||employeeNumberIssue(s.users,actor.id,employeeNumber))return s;
 const orgId=input.orgId??actor.orgId;
 const profilePhoto=input.profilePhoto??actor.profilePhoto??'';
 if(!validProfilePhoto(profilePhoto)||!validProfileOrganizationChange(s,actor.orgId,orgId)||expected&&!sameTeacherProfile(actor,expected)||sameTeacherProfile(actor,{name,employeeNumber,orgId,profilePhoto,professionalTitle:(input.professionalTitle||'').trim()}))return s;
 return audit({...s,users:s.users.map(u=>u.id===actor.id?{...u,name,orgId,professionalTitle:(input.professionalTitle||'').trim()||undefined,profilePhoto:profilePhoto||undefined,employeeNumber:employeeNumber||undefined}:u)},actor,'更新教师个人信息 '+actor.id);
}
