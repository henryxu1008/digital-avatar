import type {MediaTask} from './media-billing.ts';

export type CustomMediaProtocol={
 name:string;
 auth:'bearer'|'api-key';
 modelField:string; promptField:string; taskField:string; unitsField:string;
 output:'base64'|'image-url'; dataPath:string; mimePath:string; unitsPath:string;
};
export const defaultCustomMedia=():CustomMediaProtocol=>({
 name:'自定义 JSON 接口',auth:'bearer',modelField:'model',promptField:'prompt',taskField:'',unitsField:'maxUnits',
 output:'base64',dataPath:'data.0.b64_json',mimePath:'',unitsPath:'units'
});
const unsafe=new Set(['__proto__','prototype','constructor']);
const field=(v:unknown)=>typeof v==='string'&&/^[a-zA-Z][a-zA-Z0-9_]{0,47}$/.test(v)&&!unsafe.has(v)&&!/(?:key|secret|password|authorization|credential|token)/i.test(v);
const path=(v:unknown)=>typeof v==='string'&&v.length>0&&v.length<=160&&v.split('.').length<=12&&
 v.split('.').every(s=>/^(?:[a-zA-Z][a-zA-Z0-9_]*|\d{1,4})$/.test(s)&&!unsafe.has(s));
export function customMediaInvalidField(c:CustomMediaProtocol|undefined):keyof CustomMediaProtocol|undefined{
 if(!c||typeof c.name!=='string'||!c.name.trim()||c.name.length>40||/[\u0000-\u001f]/.test(c.name))return 'name';
 if(!['bearer','api-key'].includes(c.auth))return 'auth';
 if(!['base64','image-url'].includes(c.output))return 'output';
 const seen=new Set<string>();
 for(const key of ['modelField','promptField','taskField','unitsField'] as const){
  const value=c[key];
  if(typeof value!=='string'||(!value&&(key==='modelField'||key==='promptField'))||value&&(!field(value)||seen.has(value)))return key;
  if(value)seen.add(value);
 }
 if(!path(c.dataPath))return 'dataPath';
 if(typeof c.mimePath!=='string'||c.mimePath&&!path(c.mimePath))return 'mimePath';
 if(typeof c.unitsPath!=='string'||c.unitsPath&&!path(c.unitsPath))return 'unitsPath';
}
export function validCustomMedia(c:CustomMediaProtocol|undefined){
 return customMediaInvalidField(c)===undefined;
}
export function customMediaSupports(c:CustomMediaProtocol,task:MediaTask){
 return validCustomMedia(c)&&(c.output!=='image-url'||task==='image-generation')&&
  (task==='image-generation'||!!c.unitsField&&!!c.unitsPath);
}
export function customMediaBody(c:CustomMediaProtocol,model:string,task:MediaTask,prompt:string,units:number){
 return {[c.modelField]:model,[c.promptField]:prompt,...(c.taskField?{[c.taskField]:task}:{}),
  ...(task!=='image-generation'&&c.unitsField?{[c.unitsField]:units}:{})};
}
export function readCustomMediaPath(data:unknown,path:string):unknown{
 if(!path)return undefined;
 return path.split('.').reduce<unknown>((v,k)=>v!==null&&typeof v==='object'&&!unsafe.has(k)&&Object.hasOwn(v,k)?(v as Record<string,unknown>)[k]:undefined,data);
}
