import type {Model} from '../src/identity.ts';
import {validPointRate} from '../src/model-point-rates.ts';
type Provider={name:string;endpoint:string;kind:string;region?:string};
const roles=['教师端','学生端'] as const;
export function schoolImageEntry(m:Model,providers:readonly Provider[]){
 const media=m.mediaBilling,scope=media?.roles;
 const p=media&&providers.find(p=>p.name===m.provider&&p.kind==='cloud-compatible'&&
  !!p.region&&p.endpoint===media.endpoint.replace(/\/+$/,''));
 if(!p||!media||media.scope!=='external'||media.protocol!=='openai-image'||
  !/^qwen-image-(?:2\.1-(?:turbo|pro)|3\.0(?:-pro)?)$/.test(m.name)||
  m.tasks?.length!==1||m.tasks[0]!=='image-generation'||
  m.inputs?.length!==1||m.inputs[0]!=='text'||m.outputs?.length!==1||m.outputs[0]!=='image'||
  !scope?.length||new Set(scope).size!==scope.length||scope.some(r=>!roles.some(known=>known===r))||
  !media.rates||Object.keys(media.rates).length!==1||!validPointRate(media.rates['image-generation']??''))return;
 // Do not advertise knobs, URLs or protocols that the school worker does not implement.
 if(Object.keys(media).some(key=>!['scope','protocol','endpoint','roles','rates','pricing'].includes(key)&&media[key as keyof typeof media]!==undefined))return;
 return {id:m.id,provider:m.provider,name:m.name,task:'image-generation' as const,
  rate:media.rates['image-generation']!,roles:roles.filter(role=>scope.includes(role))};
}
