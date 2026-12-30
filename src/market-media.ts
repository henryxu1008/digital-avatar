import type {Store} from './identity.ts';
import {matchesTokenReceipt,tokenUsageUnits} from '../shared/token-points.mjs';
import type {MarketPrincipal} from './market-conversations.ts';
import {principalKey,resolveMarketEntry,marketSessions} from './market-conversations.ts';
import type {DiscoverAgent} from './agent-directory.ts';
import type {MediaTask} from './media-billing.ts';
import {mediaPoints,mediaSignature} from './media-billing.ts';
import {mediaRouteModel} from './capability-routing.ts';
import {activeUser} from './identity.ts';
import {spendablePoints} from './wallet-allocation.ts';
import {contentBlocked} from './content-safety.ts';
import {postPoints} from './training-commerce.ts';
import {splitServiceCharge} from './settlement-policy.ts';
import type {ChatAttachment} from './chat-attachments';

// Match explicit generation requests only. Questions about a medium remain text.
export function marketMediaIntent(text:string):MediaTask|undefined{
 const value=text.trim();
 if(/^(?:请(?:你|帮我)?|帮我|给我|麻烦(?:你)?|为我)?\s*(?:生成|制作|绘制|画)(?:(?:一张|一幅|一个|张|幅)\s*[^，,。：:\n]{0,40}?)?\s*(?:图片|图像|插画|海报|示意图|图表|图)(?:[，,。\s：:]|用于|展示|说明|表现|$)/.test(value))return 'image-generation';
 if(/^(?:请(?:你|帮我)?|帮我|给我|麻烦(?:你)?|为我)?\s*(?:生成|制作|合成)(?:一段|一个)?\s*(?:语音|音频|朗读音频)(?:[，,。\s：:]|$)/.test(value)||/^(?:请(?:你)?|帮我)?\s*朗读(?:以下|这段|下面|：|:)/.test(value))return 'speech-synthesis';
 if(/^(?:请(?:你|帮我)?|帮我|给我|麻烦(?:你)?|为我)?\s*(?:生成|制作)(?:一段|一个)?\s*(?:视频|短视频|动画视频)(?:[，,。\s：:]|$)/.test(value))return 'video-generation';
 return undefined;
}
export function marketMediaInput(text:string){
 const separator=text.search(/[：:]/);
 if(!marketMediaIntent(text))return '';
 if(separator>=0)return text.slice(separator+1).trim();
 if(/^(?:请(?:你|帮我)?|帮我|给我|麻烦(?:你)?|为我)?\s*(?:生成|制作|绘制|画|合成|朗读)(?:一张|一幅|一个|一段|张|幅)?\s*(?:图片|图像|插画|海报|示意图|图表|图|语音|音频|视频|短视频|动画视频)?$/.test(text.trim()))return '';
 return text.trim();
}
export function marketMediaQuote(s:Store,p:MarketPrincipal,platform:DiscoverAgent[],key:string,task:MediaTask,units:number,prompt:string,sessionId?:string,serverBilled=false){
 const buyer=principalKey(s,p),entry=resolveMarketEntry(s,platform,key,p),product=entry?.products[0];
 if(!buyer||!entry||!product?.policy)return {error:'服务已下架或登录状态已失效。'};
 if(sessionId&&!marketSessions(s,p).some(c=>c.id===sessionId&&c.agentKey===key&&!c.archivedAt))return {error:'会话已归档或无权限。'};
 if(s.modelRouting?.restrictUsers&&!s.modelRouting.allowedUserIds.includes(buyer))return {error:'当前账号无模型调用权限。'};
 const role='userId' in p?activeUser(s,p.userId)?.role:'访客端';
 const model=mediaRouteModel(s,task,role);
 const tokenSpeech=model?.mediaBilling?.protocol==='qwen-audio-tts'&&task==='speech-synthesis';
 if(!model?.mediaBilling||!tokenSpeech&&!model.mediaBilling.rates[task])return {error:'平台暂无可用的对应媒体服务，请联系管理员。'};
 if(tokenSpeech&&!('userId' in p))return {error:'此语音服务需要登录教师或学生账号。'};
 if(marketMediaIntent(prompt)!==task||!marketMediaInput(prompt)||prompt.length>2000||contentBlocked(s,prompt,'对话输入'))return {error:'请补充生成内容，并检查内容长度及安全规则。'};
 if(!Number.isSafeInteger(units)||units<1||units>(task==='image-generation'?1:120))return {error:'生成时长超出限制。'};
 const tokenRates=model.mediaBilling.tokenRates;
 const rate=tokenSpeech?'Token':model.mediaBilling.rates[task]!;
 const points=tokenSpeech&&tokenRates?tokenUsageUnits(tokenRates,new TextEncoder().encode(marketMediaInput(prompt)).length,1024)/10000:mediaPoints(rate,units);
 const wallet=s.personal[buyer],visitor='visitorId' in p?s.visitorAccounts?.find(v=>v.id===p.visitorId):undefined;
 const balance=visitor?visitor.points:wallet?Math.min(wallet.points,spendablePoints(wallet.ledger,product.policy.courseId)):0;
 if(!Number.isFinite(points)||(tokenSpeech?!serverBilled&&balance<=0:points>balance))return {error:'可用积分不足，请补充积分。'};
 const signature=JSON.stringify([buyer,key,product.id,product.updatedAt,mediaSignature(model),task,units,prompt]);
 return {buyer,entry,product,model,rate,points,signature};
}
export function settleMarketMedia(s:Store,p:MarketPrincipal,platform:DiscoverAgent[],key:string,task:MediaTask,requested:number,actual:number,prompt:string,sessionId:string|undefined,signature:string,attachment:ChatAttachment,id:string,tokenUsage?:{points:number;inputTokens:number;outputTokens:number},serverBilled=false):Store{
 if(s.mediaUsage?.some(u=>u.id===id)||!Number.isSafeInteger(actual)||actual<1||actual>requested||task==='image-generation'&&actual!==1)return s;
 const q=marketMediaQuote(s,p,platform,key,task,requested,prompt,sessionId,serverBilled);
 if(!q.model||!q.product||!q.entry||!q.buyer||!q.rate||q.signature!==signature)return s;
 const native=q.model.mediaBilling?.protocol==='qwen-audio-tts';
 if(native&&(!tokenUsage||!Number.isFinite(tokenUsage.points)||tokenUsage.points<=0||
  !Number.isSafeInteger(tokenUsage.inputTokens)||tokenUsage.inputTokens<0||!Number.isSafeInteger(tokenUsage.outputTokens)||tokenUsage.outputTokens<0))return s;
 const rates=q.model.mediaBilling?.tokenRates;
 if(serverBilled&&(!native||!rates||!tokenUsage||!id||!matchesTokenReceipt(rates,tokenUsage.inputTokens,tokenUsage.outputTokens,tokenUsage.points)))return s;
 const points=native?tokenUsage!.points:mediaPoints(q.rate,actual),owner=q.entry.ownerId||'platform',time=new Date().toISOString();
 const split=splitServiceCharge(s,points,q.buyer,owner);
 let next=s;
 if(!serverBilled){
  if('visitorId' in p)next={...s,visitorAccounts:(s.visitorAccounts||[]).map(v=>v.id===p.visitorId?{...v,points:Math.round((v.points-points)*10000)/10000,ledger:[{orderId:id,amount:-points,time},...v.ledger]}:v)};
  else next=postPoints(s,q.buyer,-points,'媒体会话扣费 · '+id,undefined,{courseId:q.product.policy?.courseId});
  if(next===s)return s;
  if(split.authorShare>0)next=postPoints(next,owner,split.authorShare,'媒体会话收益 · '+id,undefined,{walletKind:'收益'});
 }
 const old=marketSessions(s,p).find(c=>c.id===sessionId),sid=old?.id||crypto.randomUUID();
 const row={...old,id:sid,principalId:q.buyer,agentKey:key,updatedAt:time,messages:[...(old?.messages||[]),
  {id:crypto.randomUUID(),role:'用户' as const,text:prompt},
  {id:crypto.randomUUID(),role:'分身' as const,text:'已生成媒体 · 扣除 '+points.toFixed(4)+' 积分',attachment,usageId:id}]};
 return {...next,marketConversations:[row,...(next.marketConversations||[]).filter(c=>c.id!==sid||c.principalId!==q.buyer)],
  mediaUsage:[{id,userId:q.buyer,modelId:q.model.id,modelName:q.model.name,provider:q.model.provider,task,units:actual,rate:q.rate,points,time,attachment,...(native?{inputTokens:tokenUsage!.inputTokens,outputTokens:tokenUsage!.outputTokens}:{}),productId:q.product.id,sessionId:sid,...(!serverBilled?{authorShare:split.authorShare,platformRetained:split.platformRetained}:{})},...(next.mediaUsage||[])]};
}
