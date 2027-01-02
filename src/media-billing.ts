import type {Model,Store} from './identity.ts';
import {isMediaProtocol,protocolSupports,validImageOptions,mediaEndpointIssue} from './media-protocols.ts';
import type {MediaProtocol,ImageOptions} from './media-protocols.ts';
import {activeUser,courseIds} from './identity.ts';
import {isPersonalUser} from './personal-access.ts';
import {declaredTasks} from './model-capabilities.ts';
import {validConnection} from './model-connection.ts';
import {validPointRate} from './model-point-pricing.ts';
import {spendablePoints} from './wallet-allocation.ts';
import {postPoints} from './training-commerce.ts';
import {contentBlocked} from './content-safety.ts';
import {validMediaParameters,validMediaRoles,mediaRoleAllowed,validImageChoices,validMediaPaths} from './media-channel.ts';
import type {MediaParameters,MediaRole,ImageChoices,MediaPaths} from './media-channel.ts';
import {validCustomMedia,customMediaSupports} from './custom-media-protocol.ts';
import type {CustomMediaProtocol} from './custom-media-protocol.ts';

export const mediaTasks=['image-generation','speech-synthesis','video-generation'] as const;
export type MediaTask=typeof mediaTasks[number];
export const mediaTaskLabels:Record<MediaTask,string>={'image-generation':'图片生成','speech-synthesis':'语音合成','video-generation':'视频生成'};
export const mediaUnits:Record<MediaTask,string>={'image-generation':'张','speech-synthesis':'秒','video-generation':'秒'};
export type MediaBilling={scope:'external'|'local';protocol:MediaProtocol;endpoint:string;voice?:string;tokenRates?:{inputRate:string;outputRate:string};imageOptions?:ImageOptions;imageChoices?:ImageChoices;parameters?:MediaParameters;paths?:MediaPaths;custom?:CustomMediaProtocol;roles?:MediaRole[];pricing?:{costs:Partial<Record<MediaTask,string>>;markupPercent:string};rates:Partial<Record<MediaTask,string>>};
export function mediaRateFromCost(cost:string,basis:number|undefined,markupPercent:string){
 if(!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(cost.trim())||!Number.isSafeInteger(basis)||!basis||!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(markupPercent.trim()))return;
 const value=Number(cost)*basis*(1+Number(markupPercent)/100),rate=value.toFixed(4);
 return Number.isFinite(value)&&Number(markupPercent)>=0&&Number(markupPercent)<=10000&&validPointRate(rate)?rate:undefined;
}
export type MediaUsage={id:string;userId:string;modelId:number;modelName:string;provider:string;task:MediaTask;units:number;rate:string;points:number;time:string;attachment:import('./chat-attachments').ChatAttachment;inputTokens?:number;outputTokens?:number;courseId?:number;productId?:string;sessionId?:string;authorShare?:number;platformRetained?:number};
export function validMediaBilling(m:Pick<Model,'tasks'|'inputs'|'outputs'>,b?:MediaBilling){
 if(!b||typeof b.endpoint!=='string'||!b.rates||typeof b.rates!=='object'||!['external','local'].includes(b.scope)||!isMediaProtocol(b.protocol))return false;
 if(b.parameters!==undefined&&!validMediaParameters(b.parameters)||b.roles!==undefined&&!validMediaRoles(b.roles))return false;
 if(!validImageChoices(b.imageChoices))return false;
 if(b.protocol==='custom-json'?!validCustomMedia(b.custom):b.custom!==undefined)return false;
 if(!validMediaPaths(b.paths,b.protocol==='gateway',b.protocol==='grsai-image'))return false;
 if(b.protocol==='qwen-audio-tts')return b.scope==='external'&&typeof b.voice==='string'&&/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,79}$/.test(b.voice)&&
  !!b.tokenRates&&validPointRate(b.tokenRates.inputRate)&&validPointRate(b.tokenRates.outputRate)&&
  declaredTasks(m).includes('speech-synthesis')&&!Object.keys(b.rates).length&&
  !mediaEndpointIssue(b.protocol,b.endpoint)&&validConnection({kind:'cloud-compatible',endpoint:b.endpoint});
 if(b.protocol==='openai-speech'&&(typeof b.voice!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(b.voice)))return false;
 if(b.protocol==='wan-t2v'&&(b.scope!=='external'||!/^wan2\.7-t2v(?:-2026-06-12)?$/.test((m as {name?:string}).name||'')))return false;
 if(mediaEndpointIssue(b.protocol,b.endpoint)||!validImageOptions(b.imageOptions))return false;
 if(!validConnection({kind:b.scope==='local'?'local-compatible':'cloud-compatible',endpoint:b.endpoint}))return false;
 const tasks=declaredTasks(m);
 const entries=Object.entries(b.rates);
 if(b.protocol==='custom-json'&&b.custom){
  if(entries.length>1&&!b.custom.taskField)return false;
  const fields=[b.custom.modelField,b.custom.promptField,b.custom.taskField,b.custom.unitsField].filter(Boolean);
  if(fields.some(field=>Object.hasOwn(b.parameters||{},field)))return false;
 }
 return entries.length>0&&entries.every(([t,r])=>mediaTasks.includes(t as MediaTask)&&tasks.includes(t as MediaTask)&&
  protocolSupports(b.protocol,t as MediaTask)&&(b.protocol!=='custom-json'||customMediaSupports(b.custom!,t as MediaTask))&&validPointRate(r));
}
export function mediaModelAvailable(m:Model,task:MediaTask){
 return m.enabled&&validMediaBilling(m,m.mediaBilling)&&
  (m.mediaBilling?.protocol==='qwen-audio-tts'?task==='speech-synthesis':!!m.mediaBilling?.rates[task]);
}
export const mediaSignature=(m:Model)=>JSON.stringify([m.id,m.provider,m.name,m.mediaBilling]);
export function mediaPoints(rate:string,units:number){
 if(!validPointRate(rate)||!Number.isFinite(units)||units<=0)return NaN;
 return Math.round(Number(rate)*units*10000)/10000;
}
export function mediaAccessIssue(s:Store,userId:string){
 if(s.school)return '学校媒体调用必须使用已发布的正式服务。';
 const user=activeUser(s,userId);
 if(!user||!isPersonalUser(user)||!s.personal[userId])return '登录状态已失效。';
 if(s.modelRouting?.restrictUsers&&!s.modelRouting.allowedUserIds.includes(userId))return '未列入模型调用白名单。';
 if(!['教师端','学生端'].includes(user.role))return '当前身份无法使用媒体生成。';
}
export function mediaSpendIssue(s:Store,userId:string,m:Model,task:MediaTask,units:number,prompt:string,remoteWallet=false){
 const access=mediaAccessIssue(s,userId);if(access)return access;
 const user=activeUser(s,userId);
 if(!user||!isPersonalUser(user)||!s.personal[userId])return '登录状态已失效。';
 if(!mediaModelAvailable(m,task))return '模型未启用或未配置该媒体能力的计费接口。';
 if(!mediaRoleAllowed(m.mediaBilling?.roles,user.role))return '当前身份无权使用此模型。';
 if(!prompt.trim()||prompt.length>2000)return '请输入 1 至 2000 字的生成内容。';
 if(contentBlocked(s,prompt,'对话输入'))return '内容未通过安全规则。';
 if(!Number.isSafeInteger(units)||units<1||units>(task==='image-generation'?1:120))return '数量或时长超出限制。';
 const points=m.mediaBilling?.protocol==='qwen-audio-tts'?0:mediaPoints(m.mediaBilling!.rates[task]!,units),wallet=s.personal[userId];
 if(!Number.isFinite(points)||!remoteWallet&&Math.min(wallet.points,spendablePoints(wallet.ledger))<points)return '可用积分不足，请补充积分或减少时长。';
}
// The gateway has already settled managed jobs. Only the standalone demo
// mirrors that charge into its own ledger. Never touch the remote balance cache.
export function recordManagedMedia(s:Store,usage:MediaUsage,remoteWallet:boolean):Store{
 const {id,userId,modelName,courseId,points}=usage;
 if(!Number.isFinite(points)||points<0||s.mediaUsage?.some(row=>row.id===id)||mediaAccessIssue(s,userId))return s;
 const actor=activeUser(s,userId);
 if(courseId!==undefined&&(!actor||!courseIds(s,actor).includes(courseId)))return s;
 const next=remoteWallet||!points?s:postPoints(s,userId,-points,'媒体生成 · '+modelName+' · '+id,undefined,{courseId});
 if(!remoteWallet&&points>0&&next===s)return s;
 return {...next,mediaUsage:[usage,...(next.mediaUsage||[])]};
}
// Revalidate permissions, price and balance after generation and before recording a debit.
export function settleMedia(s:Store,userId:string,modelId:number,task:MediaTask,requested:number,actual:number,prompt:string,signature:string,attachment:MediaUsage['attachment'],id:string,courseId?:number):Store{
 if(s.mediaUsage?.some(u=>u.id===id))return s;
 const actor=activeUser(s,userId);
 if(courseId!==undefined&&(!actor||!['教师端','学生端'].includes(actor.role)||!courseIds(s,actor).includes(courseId)))return s;
 const m=s.models.find(x=>x.id===modelId),b=m?.mediaBilling;
 if(!m||!b||mediaSignature(m)!==signature||mediaSpendIssue(s,userId,m,task,requested,prompt))return s;
 if(!Number.isSafeInteger(actual)||actual<=0||actual>requested||task==='image-generation'&&actual!==1)return s;
 const rate=b.rates[task]!,points=mediaPoints(rate,actual);
 if(!Number.isFinite(points)||points<=0)return s;
 const next=postPoints(s,userId,-points,'媒体生成 · '+m.name+' · '+id);
 if(next===s)return s;
 return {...next,mediaUsage:[{id,userId,modelId,modelName:m.name,provider:m.provider,task,units:actual,rate,points,time:new Date().toISOString(),attachment,...(courseId!==undefined?{courseId}:{})},...(s.mediaUsage||[])]};
}
