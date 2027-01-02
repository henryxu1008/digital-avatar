import type {Avatar,Store,User} from './identity';
import type {TrainingProduct} from './training-commerce';
import {recoveryScope,readPointer} from './recovery-pointer.ts';

export async function demoTestScope(scope:string){
 const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(scope)));
 return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
}
// A missing pinned model is a revocation, not permission to substitute the only remaining model.
export function schoolTestModel<T extends {modelId:number}>(items:T[],preferred?:number):T|undefined {
 return preferred===undefined?(items.length===1?items[0]:undefined):items.find(m=>m.modelId===preferred);
}
export type TestReview={owner:User;product:TrainingProduct};
export function avatarTestScope(store:Store,user:User,a:Avatar,review?:TestReview){
 const me=store.school;
 if(me)return !review&&me.userId===user.id&&me.role===user.role&&a.school?
  recoveryScope('selftest',me.school,me.userId,me.role,a.school.avatarId,a.school.revision,a.school.mountRevision):undefined;
 return recoveryScope('local-test',user.role,user.id,review?.owner.id??user.id,a.id,review?.product.id,review?.product.updatedAt);
}
export const hasAvatarTestPointer=(store:Store,user:User,a:Avatar,review?:TestReview)=>!!readPointer(avatarTestScope(store,user,a,review));
