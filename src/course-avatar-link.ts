import type {Store,User} from './identity';
import {activeUser,courseIds,audit} from './identity.ts';
import {avatarBlocked} from './avatar-moderation.ts';
import {personalitySnapshot} from './avatar-personality.ts';
import type {PersonalitySnapshot} from './avatar-personality';

export type CourseAvatarLink={ownerId:string;avatarId:number;name:string;personality:PersonalitySnapshot};

export function linkCourseAvatar(s:Store,u:User,courseId:number,avatarId:number|null):Store{
 const actor=activeUser(s,u.id),course=s.courses.find(c=>c.id===courseId);
 if(actor?.role!=='教师端'||!course?.courseGroupId||!courseIds(s,actor).includes(courseId))return s;
 const avatar=avatarId===null?undefined:s.personal[actor.id]?.avatars.find(a=>a.id===avatarId);
 if(avatarId!==null&&(!avatar||avatarBlocked(s,actor.id,avatarId)))return s;
 const link=avatar?{ownerId:actor.id,avatarId:avatar.id,name:avatar.name,personality:personalitySnapshot(avatar)}:undefined;
 if(JSON.stringify(course.courseAvatar)===JSON.stringify(link))return s;
 return audit({...s,courses:s.courses.map(c=>c.id===courseId?{...c,courseAvatar:link}:c)},actor,link?'关联课程分身 · '+link.name:'解除课程分身关联');
}

export function linkCourseAvatars(s:Store,u:User,courseIdsToLink:number[],avatarId:number|null):Store{
 const actor=activeUser(s,u.id),ids=[...new Set(courseIdsToLink)];
 if(actor?.role!=='教师端'||!ids.length||ids.some(id=>!courseIds(s,actor).includes(id)||!s.courses.find(c=>c.id===id)?.courseGroupId))return s;
 if(avatarId!==null&&(!s.personal[actor.id]?.avatars.some(a=>a.id===avatarId)||avatarBlocked(s,actor.id,avatarId)))return s;
 return ids.reduce((next,id)=>linkCourseAvatar(next,actor,id,avatarId),s);
}

/** Apply the dialog's complete checkbox state in one validated update. */
export function setCourseAvatarLinks(s:Store,u:User,changes:{courseId:number;avatarId:number|null}[],defaultAvatarId?:number):Store{
 const actor=activeUser(s,u.id),ids=changes.map(change=>change.courseId);
 const personal=actor&&s.personal[actor.id];
 if(actor?.role!=='教师端'||!personal||new Set(ids).size!==ids.length||changes.some(change=>!courseIds(s,actor).includes(change.courseId)||!s.courses.find(c=>c.id===change.courseId)?.courseGroupId||change.avatarId!==null&&(!personal.avatars.some(a=>a.id===change.avatarId)||avatarBlocked(s,actor.id,change.avatarId)))||defaultAvatarId!==undefined&&(!personal.avatars.some(a=>a.id===defaultAvatarId)||avatarBlocked(s,actor.id,defaultAvatarId)))return s;
 const defaultChanged=personal.defaultCourseAvatarId!==defaultAvatarId;
 if(!defaultChanged&&!changes.length)return s;
 let next=defaultChanged?audit({...s,personal:{...s.personal,[actor.id]:{...personal,defaultCourseAvatarId:defaultAvatarId}}},actor,defaultAvatarId===undefined?'清除默认课程分身':'设置默认课程分身 · '+personal.avatars.find(a=>a.id===defaultAvatarId)?.name):s;
 return changes.reduce((current,change)=>linkCourseAvatar(current,actor,change.courseId,change.avatarId),next);
}

export function activeCourseAvatar(s:Store,courseId:number):CourseAvatarLink|undefined{
 const link=s.courses.find(c=>c.id===courseId)?.courseAvatar;
 const owner=link&&activeUser(s,link.ownerId);
 const avatar=link&&s.personal[link.ownerId]?.avatars.find(a=>a.id===link.avatarId);
 if(!link||owner?.role!=='教师端'||!courseIds(s,owner).includes(courseId)||avatarBlocked(s,link.ownerId,link.avatarId)||!avatar)return;
 return {...link,name:avatar.name,personality:personalitySnapshot(avatar)};
}
