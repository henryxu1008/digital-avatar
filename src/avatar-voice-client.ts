import {schoolFetch,schoolSession} from './school-session.ts';
import {meSchema} from '../shared/teaching-api.ts';
import {request} from './remote-teaching/client.ts';
import {operationKey,reserveAction,confirmAction} from './school-paid-action.ts';
import {requestBody} from '../shared/request-limits.mjs';
import {creditsChanged} from './account-credits-client';
export type VoiceChoice={kind:'preset'|'clone';id:string}|null;
export type VoicePreset={id:string;name:string;description:string};
export type VoiceClone={id:string;name:string;created:string};
export type VoiceCatalog={presets:VoicePreset[];clonePoints:number;cloneFormat?:'wav';previewPoints:number;previewUnit?:'second'|'request'|'token';tokenRates?:{inputRate:string;outputRate:string};cloneEnabled?:boolean;enabled?:boolean;privatePreviewRecovery?:boolean};
export function voicePriceLabel(c:VoiceCatalog){
 return c.previewUnit==='token'?'按实际 Token 计费':c.previewPoints+' 积分 / '+(c.previewUnit==='second'?'秒':'次');
}
export type VoiceList={clones:VoiceClone[];selected:VoiceChoice;selectionUnavailable?:boolean};
type VoiceSelection={catalog:VoiceCatalog;list:VoiceList};
const selections=new Map<string,{expires:number;promise:Promise<VoiceSelection>}>();
export function invalidateVoiceSelection(){selections.clear()}
export function getVoiceSelection(avatarId:number):Promise<VoiceSelection>{
 let session='';try{session=sessionStorage.getItem('digital-avatar-session-v2')||''}catch{/* Storage may be unavailable. */}
 const key=session+':'+avatarId,now=Date.now(),old=selections.get(key);
 if(!schoolSession&&old&&old.expires>now)return old.promise;
 const promise=(async()=>({catalog:await voiceRequest<VoiceCatalog>(),list:await voiceRequest<VoiceList>({action:'list',avatarId})}))();
 for(const [k,v] of selections)if(v.expires<=now)selections.delete(k);
 if(selections.size>=100)selections.clear();selections.set(key,{expires:now+5000,promise});
 void promise.catch(()=>{if(selections.get(key)?.promise===promise)selections.delete(key)});
 return promise;
}
const endpoint=import.meta.env.VITE_VOICE_API_URL||'/api/avatar-voice';
export class VoiceServiceError extends Error{
 constructor(message:string,public status:number,public legacyBalance=false){super(message);this.name='VoiceServiceError'}
}
export async function voiceRequest<T>(body?:unknown,signal?:AbortSignal):Promise<T>{
 if(!schoolSession||!body||typeof body!=='object'||!('requestId' in body)||typeof body.requestId!=='string')
  return sendVoice<T>(body,signal);
 // Bind paid library, avatar and conversation playback to the campus
 // principal, including after a reload with no local demo session.
 const {requestId:proposed,...payload}=body;
 const me=await request('/me?workspace=upstream',meSchema,undefined,signal);
 const key=operationKey(me,'voice',payload);
 const requestId=await reserveAction(key,proposed);
 try{
  const result=await sendVoice<T>({...payload,requestId},signal);
  await confirmAction(key,requestId);
  return result;
 }catch(error){
  // Most requests are receipt-only. An opted-in private library clip can
  // replay inside its short retention window; expiry never re-dispatches.
  // A confirmed settlement ends recovery without issuing another request.
  if(error instanceof VoiceServiceError&&error.status===409&&error.message==='该预览已结算，请重新生成。')
   await confirmAction(key,requestId);
  throw error;
 }
}
async function sendVoice<T>(body?:unknown,signal?:AbortSignal):Promise<T>{
 if(import.meta.env.VITE_STATIC_PREVIEW==='true'&&!import.meta.env.VITE_VOICE_API_URL)
  throw Error('当前静态站点未接入声音服务，请联系管理员部署声音网关。');
 const timeout=AbortSignal.timeout(105000),combined=signal?AbortSignal.any([signal,timeout]):timeout;
 const payload=body?requestBody('/api/avatar-voice',body,()=>new VoiceServiceError('声音请求过大，请缩减内容后重试。',413)):undefined;
 let response:Response;
 try{response=await schoolFetch(schoolSession?'/api/avatar-voice':endpoint,{method:body?'POST':'GET',credentials:'include',cache:'no-store',
  ...(body?{headers:{'Content-Type':'application/json'},body:payload}:{}),signal:combined})}
 catch(e){if(signal?.aborted)throw e;throw Error('无法连接声音服务，请检查网络和平台配置。')}
 let data;try{data=await response.json()}catch{throw Error('当前环境未接入声音服务，请联系管理员部署声音网关。')}
 if(!response.ok){
  const message=typeof data.error==='string'?data.error:'声音服务暂不可用。';
  const legacyBalance=/共享(?:钱包|积分|余额)/.test(message);
  throw new VoiceServiceError(message,response.status,legacyBalance);
 }
 if(import.meta.env.DEV&&data.localDemoCharge&&Number.isFinite(data.points)){
  window.dispatchEvent(new CustomEvent('local-demo-voice-charge',{detail:{...data.localDemoCharge,points:data.points}}));
 }
 if(body&&typeof body==='object'&&'action' in body&&
  ['clone','library-clone','preview','official-preview','library-preview'].includes(String(body.action)))creditsChanged();
 return data as T;
}
export async function recordingBase64(blob:Blob){
 const bytes=new Uint8Array(await blob.arrayBuffer());let binary='';
 for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
 return btoa(binary);
}
async function requestSpeech(body:object,signal?:AbortSignal){
 const result=await voiceRequest<{mime:string;audioBase64:string;points:number}>({...body,requestId:crypto.randomUUID()},signal);
 const bytes=Uint8Array.from(atob(result.audioBase64),c=>c.charCodeAt(0));
 return {blob:new Blob([bytes],{type:result.mime}),points:result.points};
}
export function previewVoice(avatarId:number,choice:NonNullable<VoiceChoice>,text:string,signal?:AbortSignal){
 return requestSpeech({action:'preview',avatarId,...choice,text},signal);
}
export function previewOfficialVoice(id:string,text:string,signal?:AbortSignal,service?:{id:string;version:string}){
 return requestSpeech({action:'official-preview',id,text,...(service?{serviceId:service.id,serviceVersion:service.version}:{})},signal);
}
export function reviewVoiceSelection(ownerId:string,avatarId:number,signal?:AbortSignal){
 return voiceRequest<{available:boolean;name:string}>({action:'review-selection',ownerId,avatarId},signal);
}
export function previewReviewVoice(ownerId:string,avatarId:number,text:string,signal?:AbortSignal){
 return requestSpeech({action:'review-preview',ownerId,avatarId,text},signal);
}
