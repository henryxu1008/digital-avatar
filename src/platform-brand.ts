import {audit} from './identity.ts';
import type {Store,User} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';

export type PlatformBrand={nameZh:string;nameEn:string;logo?:string;defaultLanguage:'zh'|'en'};
export const defaultPlatformBrand:PlatformBrand={nameZh:'数字分身',nameEn:'Digital Avatars',defaultLanguage:'zh'};
export type BrandIssue='name-required'|'name-too-long'|'invalid-language'|'invalid-logo';
function allowedLogo(value:unknown):value is string{
 return typeof value==='string'&&value.length<1500000&&/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
}
export function getPlatformBrand(store:Pick<Store,'platformBrand'|'school'>):PlatformBrand{
 // A school session has no issuer-authorized brand source. Do not let a
 // restored demo name or logo become the campus header or favicon.
 if(store.school||!store.platformBrand)return {...defaultPlatformBrand};
 const brand={...defaultPlatformBrand,...store.platformBrand};
 if(!allowedLogo(brand.logo))delete brand.logo;
 return brand;
}
export function platformBrandIssue(b:PlatformBrand):BrandIssue|undefined{
 if(!b.nameZh.trim()||!b.nameEn.trim())return 'name-required';
 if(b.nameZh.trim().length>40||b.nameEn.trim().length>80)return 'name-too-long';
 if(!['zh','en'].includes(b.defaultLanguage))return 'invalid-language';
 if(b.logo&&!allowedLogo(b.logo))return 'invalid-logo';
}
export function validPlatformBrand(b:PlatformBrand){
 return !platformBrandIssue(b);
}
export function savePlatformBrand(store:Store,user:User,input:PlatformBrand):Store{
 const b={...input,nameZh:input.nameZh.trim(),nameEn:input.nameEn.trim()};
 if(!canManageAdminPage(store,user,'品牌与语言')||!validPlatformBrand(b))return store;
 return audit({...store,platformBrand:b},user,'更新品牌与语言 · '+b.nameZh);
}
