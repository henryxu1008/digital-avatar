import type {Model,Store} from './identity';
import {requestBody} from '../shared/request-limits.mjs';
import type {MarketEntry} from './market-conversations';
import type {GrsaiMessage} from './grsai-client';
import type {GrsaiResult} from './grsai-client';
import {courseAIAvailable,courseAIChat,CourseGatewayError} from './course-ai-gateway';
import {reservePurchase} from './market-purchase';
import {studentModelReady} from './student-ai-client';
import {platformServiceSnapshot} from './platform-service-sync';
import {marketEntries} from './market-conversations';
import {personalMarketPublication} from './personal-market-publication';

// The loopback demo stores its catalog in the browser. Only public presets
// selected by the demo owner can be attached to a public service.
function demoRequest(path:string,account:string,body:object):Promise<Record<string,unknown>>{
 return new Promise((resolve,reject)=>{
  const request=new XMLHttpRequest();request.open('POST',path);
  request.setRequestHeader('Content-Type','application/json');request.setRequestHeader('x-local-demo-account',account);
  request.onload=()=>{try{const result=JSON.parse(request.responseText);request.status>=200&&request.status<300?resolve(result):reject(Error(result.error||'本地网关请求失败。'))}catch(e){reject(e)}};
  request.onerror=()=>reject(Error('本地网关连接失败。'));request.send(requestBody(path,body));
 });
}
let demoCatalog:Promise<Record<string,string>>|undefined,demoSignature='';
export function initializeLocalDemoCatalog(store:Store):Promise<Record<string,string>>{
 if(!import.meta.env.DEV||location.origin!=='http://127.0.0.1:5175')return Promise.resolve({});
 const entries=marketEntries(store,[]);
 const signature=JSON.stringify([platformServiceSnapshot(store),store.commissionPolicy,entries.map(e=>[e.key,e.products[0].updatedAt])]);
 if(demoCatalog&&signature===demoSignature)return demoCatalog;
 demoSignature=signature;
 demoCatalog=(async()=>{
  const voices:Record<string,string>={};
  const personal=await Promise.all(entries.map(async entry=>{
   const publication=personalMarketPublication(store,entry);if(!publication)return [];
   let voicePresetId:string|undefined;
   if(entry.ownerId&&['T001','S001'].includes(entry.ownerId)&&entry.avatarId!==undefined)try{
    const result=await demoRequest('/api/avatar-voice',entry.ownerId,{action:'list',avatarId:entry.avatarId});
    const selected=result.selected as {kind?:string;id?:string}|null;
    if(!result.selectionUnavailable&&selected?.kind==='preset'&&typeof selected.id==='string')voicePresetId=selected.id;
   }catch{/* Voice is optional; chat remains available. */}
   if(voicePresetId)voices[publication.service.id]=voicePresetId;
   return [{...publication.service,voicePresetId}];
  }));
  const services=[...platformServiceSnapshot(store),...personal.flat()];
  await demoRequest('/api/skill-gateway','A001',{action:'platform-service-sync',services,initialize:false});
  return voices;
 })().catch(error=>{demoCatalog=undefined;demoSignature='';throw error});
 return demoCatalog;
}

// The published model and price are validated again by the gateway.
export async function requestPublishedMarketChat(model:Model,service:{id:string;version:string},identity:{visitorId:string}|{accountId:string},
 messages:GrsaiMessage[],signal:AbortSignal,store:Store,scope:string,onDelta:(delta:string)=>void){
 await initializeLocalDemoCatalog(store);
 const available=await courseAIAvailable(signal);
 const config=available.managed&&available.configs.find(c=>studentModelReady(model,c));
 if(!config)throw Error('发布模型尚未同步到平台服务，请联系管理员。');
 const system=messages[0]?.role==='system'?messages[0].content:'你是教学助手。';
 const turns=messages.filter(m=>m.role!=='system');
 const body={
  modelId:model.id,revision:config.revision,serviceId:service.id,
  serviceVersion:service.version,...identity,context:system.slice(0,24000),messages:turns
 };
 const action='market-ai-chat';
 const attempt=await reservePurchase(JSON.stringify(['managed-market-v1',identity,scope,service.id]),body);
 if(Date.now()-attempt.created>=23*3600000)throw Error('该请求已超出回执核对时间，请先核对积分流水。');
 try{
  const result=await courseAIChat<GrsaiResult>(action,{...body,id:attempt.id},signal,onDelta);
  signal.throwIfAborted();
  return {...attempt,result};
 }catch(error){
  if(error instanceof CourseGatewayError&&[400,401,402,403,413,423].includes(error.status))await attempt.complete();
  throw error;
 }
}
