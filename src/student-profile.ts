import type {Store,User} from './identity.ts';
import {activeUser,audit} from './identity.ts';
import {normalizeStudentNumber,studentNumberIssue} from './student-number.ts';
import {validProfileOrganizationChange} from './profile-organizations.ts';
import {validProfilePhoto} from './profile-photo.ts';
export type StudentProfileInput={name:string;studentNumber?:string;admissionYear?:number;major?:string;orgId?:string;profilePhoto?:string};
export function sameStudentProfile(a:StudentProfileInput,b:StudentProfileInput){
 return a.name===b.name&&normalizeStudentNumber(a.studentNumber)===normalizeStudentNumber(b.studentNumber)&&a.admissionYear===b.admissionYear&&(a.major||'')===(b.major||'')&&a.orgId===b.orgId&&(a.profilePhoto||'')===(b.profilePhoto||'');
}
export function saveStudentProfile(s:Store,user:User,input:StudentProfileInput,expected?:StudentProfileInput):Store{
 if(s.school)return s;
 const actor=activeUser(s,user.id),name=input.name.trim(),number=normalizeStudentNumber(input.studentNumber),major=(input.major||'').trim();
 if(!actor||actor.role!=='学生端'||!name||name.length>80||major.length>80||studentNumberIssue(s.users,actor.id,number))return s;
 if(expected&&!sameStudentProfile(actor,expected))return s;
 const orgId=input.orgId??actor.orgId;
 const profilePhoto=input.profilePhoto??actor.profilePhoto??'';
 if(!validProfilePhoto(profilePhoto))return s;
 if(!validProfileOrganizationChange(s,actor.orgId,orgId))return s;
 if(input.admissionYear!==undefined&&(!Number.isInteger(input.admissionYear)||input.admissionYear<2000||input.admissionYear>2100))return s;
 if(actor.name===name&&normalizeStudentNumber(actor.studentNumber)===number&&actor.admissionYear===input.admissionYear&&(actor.major||'')===major&&actor.orgId===orgId&&(actor.profilePhoto||'')===profilePhoto)return s;
 return audit({...s,users:s.users.map(u=>u.id===actor.id?{...u,name,orgId,profilePhoto:profilePhoto||undefined,studentNumber:number||undefined,admissionYear:input.admissionYear,major:major||undefined}:u)},actor,'更新学生个人信息 '+actor.id);
}
