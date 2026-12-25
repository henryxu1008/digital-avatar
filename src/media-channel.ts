import {validImageOptions} from './media-protocols.ts';
export const mediaRoles=['教师端','学生端','访客端'] as const;
export type MediaRole=typeof mediaRoles[number];
export type MediaParameters=Record<string,string|number|boolean>;
const reserved=new Set(['model','prompt','input','voice','response_format','n','images','aspectRatio','quality','size','replyType','task','maxUnits','requestId','__proto__','prototype','constructor']);
export function validMediaParameters(value:unknown):value is MediaParameters{
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const entries=Object.entries(value);
 return entries.length<=20&&entries.every(([key,v])=>/^[a-zA-Z][a-zA-Z0-9_]{0,47}$/.test(key)&&
  !reserved.has(key)&&!/(?:key|token|secret|password|authorization|credential)/i.test(key)&&
  (typeof v==='boolean'||typeof v==='number'&&Number.isFinite(v)||typeof v==='string'&&v.length<=500));
}
export function parseMediaParameters(text:string):MediaParameters|undefined{
 try{const value:unknown=JSON.parse(text.trim()||'{}');return validMediaParameters(value)?value:undefined}catch{return undefined}
}
export function validMediaRoles(value:unknown):value is MediaRole[]{
 return Array.isArray(value)&&value.length>0&&new Set(value).size===value.length&&value.every(x=>mediaRoles.includes(x));
}
export function mediaRoleAllowed(roles:MediaRole[]|undefined,role:string){
 // New models are open by default. Honor explicit restrictions on legacy models.
 return (roles===undefined||validMediaRoles(roles))&&(roles??mediaRoles).some(r=>r===role);
}
export type ImageChoices={sizes?:string[];qualities?:string[]};
export type MediaPaths={create?:string;result?:string};
export function validMediaPaths(paths:MediaPaths|undefined,gateway:boolean,native:boolean){
 if(paths===undefined)return true;
 if(!paths||typeof paths!=='object'||Array.isArray(paths)||Object.keys(paths).some(k=>k!=='create'&&k!=='result'))return false;
 const path=(v:unknown,template=false)=>v===undefined||typeof v==='string'&&v.length<=160&&
  (template?/^\/(?:[a-zA-Z0-9_-]+\/)*\{id\}(?:\/[a-zA-Z0-9_-]+)*$/:/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+$/).test(v);
 return (!native||paths.create===undefined&&paths.result===undefined)&&(gateway||paths.result===undefined)&&path(paths.create)&&path(paths.result,true);
}
export function validImageChoices(value:ImageChoices|undefined){
 if(value===undefined)return true;
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const list=(items:unknown,field:'size'|'quality')=>items===undefined||Array.isArray(items)&&items.length<=12&&new Set(items).size===items.length&&
  items.every(x=>typeof x==='string'&&!!x&&validImageOptions({[field]:x}));
 return list(value.sizes,'size')&&list(value.qualities,'quality');
}
export function imageChoicesFromText(sizes:string,qualities:string):ImageChoices|undefined{
 const parse=(s:string)=>s.split(/[,，\n]/).map(x=>x.trim()).filter(Boolean);
 const result={sizes:parse(sizes),qualities:parse(qualities)};
 return validImageChoices(result)?result:undefined;
}
export function imageChoiceAllowed(choices:ImageChoices|undefined,size:string,quality:string){
 return (!size||!!choices?.sizes?.includes(size))&&(!quality||!!choices?.qualities?.includes(quality));
}
