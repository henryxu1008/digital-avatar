import type {Store,User} from './identity.ts';
import {activeUser,audit} from './identity.ts';
import {studentIdentifierIssue} from './student-number.ts';

// Account phone numbers use the standard mainland China mobile format.
export const validAccountPhone=(phone:string)=>/^1[3-9]\d{9}$/.test(phone);
export const maskAccountPhone=(phone:string)=>/^\d{11}$/.test(phone)?phone.slice(0,3)+'****'+phone.slice(-4):phone;
export function changeOwnPhone(store:Store,user:User,expectedPhone:string,nextPhone:string):Store{
 const actor=activeUser(store,user.id),phone=nextPhone.trim();
 if(store.school||!actor||actor.phone!==expectedPhone||!validAccountPhone(phone)||phone===actor.phone||store.users.some(u=>u.id!==actor.id&&u.phone===phone))return store;
 if(actor.role==='学生端'&&studentIdentifierIssue(store.users,actor.id,phone))return store;
 return audit({...store,users:store.users.map(u=>u.id===actor.id?{...u,phone}:u)},actor,'修改本人绑定手机号');
}
