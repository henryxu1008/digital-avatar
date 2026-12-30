import type {Store,User} from './identity.ts';
import {activeUser,audit} from './identity.ts';
import type {GrsaiResult} from './grsai-client.ts';
import {configuredModel,modelConnection} from './model-connection.ts';
import {supportsText} from './model-capabilities.ts';
import {modelPointRates} from './model-point-pricing.ts';
import {serviceCost} from './service-policy.ts';
import {spendablePoints} from './wallet-allocation.ts';
import {postPoints} from './training-commerce.ts';
import {canManageAdminPage} from './admin-roles.ts';
import {contentBlocked} from './content-safety.ts';
import {matchesTokenReceipt} from '../shared/token-points.mjs';

export type TokenUsage={id:string;userId:string;modelId:number;modelName:string;scene:string;inputTokens:number;outputTokens:number;inputRate:string;outputRate:string;points:number;time:string;account:'个人'|'平台'};
export type TokenAuthorization={id:string;userId:string;modelId:number;scene:string;account:'个人'|'平台';signature:string;remoteAccountCredits?:true};
export type TokenResult=GrsaiResult&{points?:number;inputRate?:string;outputRate?:string};

export function tokenQuote(s:Store,user:User,modelId:number,account:'个人'|'平台',page:'模型管理'|'技能管理'='模型管理',connectionTest=false){
 const actor=activeUser(s,user.id),model=s.models.find(m=>m.id===modelId&&(m.enabled||connectionTest&&account==='平台'&&page==='模型管理')&&configuredModel(m)&&supportsText(m));
 const rates=modelPointRates(s,modelId),connection=model&&modelConnection(model);
 if(!actor||!model||!rates||!connection)return;
 if(account==='平台'?!canManageAdminPage(s,actor,page):!['教师端','学生端'].includes(actor.role)||!s.personal[actor.id])return;
 const wallet=s.personal[actor.id],balance=account==='个人'?Math.min(wallet.points,spendablePoints(wallet.ledger)):undefined;
 return {model,connection,rates,balance,signature:JSON.stringify([model.id,model.name,model.provider,connection,rates,account])};
}
export function authorizeToken(s:Store,user:User,modelId:number,scene:string,account:'个人'|'平台',page:'模型管理'|'技能管理'='模型管理',{remoteAccountCredits=false}:{remoteAccountCredits?:boolean}={}):TokenAuthorization|undefined{
 const q=tokenQuote(s,user,modelId,account,page,scene==='模型连接测试');
 const remote=remoteAccountCredits&&account==='个人';
 if(!q||!remote&&q.balance!==undefined&&q.balance<=0)return;
 return {id:crypto.randomUUID(),userId:user.id,modelId,scene,account,signature:q.signature,...(remote?{remoteAccountCredits:true as const}:{})};
}
export function settleToken(s:Store,user:User,auth:TokenAuthorization,result:TokenResult,page:'模型管理'|'技能管理'='模型管理'):Store{
 const q=tokenQuote(s,user,auth.modelId,auth.account,page,auth.scene==='模型连接测试');
 if(auth.userId!==user.id||!q||q.signature!==auth.signature||s.tokenUsage?.some(x=>x.id===auth.id)||
  !result.text.trim()||!Number.isSafeInteger(result.inputTokens)||result.inputTokens<0||!Number.isSafeInteger(result.outputTokens)||result.outputTokens<0||
  result.inputTokens+result.outputTokens<=0||contentBlocked(s,result.text,'对话输出'))return s;
 // Managed calls arrive after the gateway has already settled the wallet.
 // A missing or inconsistent receipt must never trigger a local fallback debit.
 const remote=auth.remoteAccountCredits&&auth.account==='个人';
 const points=remote?result.points:serviceCost({...q.rates,category:auth.scene,freeCourseIds:[]},result.inputTokens,result.outputTokens);
 if(points===undefined||!Number.isFinite(points)||points<=0||!remote&&q.balance!==undefined&&points>q.balance)return s;
 if(remote&&(!matchesTokenReceipt(q.rates,result.inputTokens,result.outputTokens,points)||
  result.inputRate!==undefined&&Number(result.inputRate)!==Number(q.rates.inputRate)||
  result.outputRate!==undefined&&Number(result.outputRate)!==Number(q.rates.outputRate)))return s;
 const next=remote?s:auth.account==='个人'?postPoints(s,user.id,-points,auth.scene+' · '+auth.id+' · '+q.model.name):audit(s,user,'平台 Token 用量 · '+auth.scene+' · '+points.toFixed(4)+' 积分');
 return {...next,tokenUsage:[{id:auth.id,userId:user.id,modelId:q.model.id,modelName:q.model.name,scene:auth.scene,
  inputTokens:result.inputTokens,outputTokens:result.outputTokens,...q.rates,points,time:new Date().toISOString(),account:auth.account},...(s.tokenUsage||[])]};
}
