import {audit} from './identity.ts';
import type {Store,User} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';

export type PlatformBrand={nameZh:string;nameEn:string;logo?:string;defaultLanguage:'zh'|'en'};
export const defaultPlatformBrand:PlatformBrand={nameZh:'数字分身',nameEn:'Digital Avatars',defaultLanguage:'zh'};
export type BrandIssue='name-required'|'name-too-long'|'invalid-language'|'invalid-logo';
export function getPlatformBrand(store:{platformBrand?:PlatformBrand}):PlatformBrand{
 const b=store.platformBrand;
 return b?{...defaultPlatformBrand,...b}: {...defaultPlatformBrand};
}
export function platformBrandIssue(b:PlatformBrand):BrandIssue|undefined{
 if(!b.nameZh.trim()||!b.nameEn.trim())return 'name-required';
 if(b.nameZh.trim().length>40||b.nameEn.trim().length>80)return 'name-too-long';
 if(!['zh','en'].includes(b.defaultLanguage))return 'invalid-language';
 if(b.logo&&(!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(b.logo)||b.logo.length>=1500000))return 'invalid-logo';
}
export function validPlatformBrand(b:PlatformBrand){
 return !platformBrandIssue(b);
}
export function savePlatformBrand(store:Store,user:User,input:PlatformBrand):Store{
 const b={...input,nameZh:input.nameZh.trim(),nameEn:input.nameEn.trim()};
 if(!canManageAdminPage(store,user,'品牌与语言')||!validPlatformBrand(b))return store;
 return audit({...store,platformBrand:b},user,'更新品牌与语言 · '+b.nameZh);
}
