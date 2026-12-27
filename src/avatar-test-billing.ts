import {avatarTestRecorded} from './ledger-index.ts';
import type {Store,User} from './identity';
import {activeUser} from './identity';
import {resolveModelRoute} from './model-routing';
import {modelConnection,configuredModel} from './model-connection';
import {modelPointRates} from './model-point-pricing';
import {estimateTokens,serviceCost} from './service-policy';
import {spendablePoints} from './wallet-allocation';
import {postPoints} from './training-commerce';
import {contentBlocked} from './content-safety';
import type {GrsaiResult} from './grsai-client';
import {generalRoute} from './general-conversation';

export function avatarTestQuote(store:Store,user:User,avatarId:number,text?:string){
 const actor=activeUser(store,user.id);
 if(!actor||!['教师端','学生端'].includes(actor.role)||!store.personal[actor.id]?.avatars.some(a=>a.id===avatarId))return {error:'分身不存在或无权限。'};
 const automatic=text?generalRoute(store,actor,text,false):undefined;
 const route=text?{modelId:automatic?.model.id,error:automatic?undefined:'暂无符合权限及费率要求的模型。'}:resolveModelRoute(store,actor,'通用对话',undefined,true);
 const model=store.models.find(m=>m.id===route.modelId),connection=model&&modelConnection(model),rates=model&&modelPointRates(store,model.id);
 if(route.error||!model||!configuredModel(model)||!connection||!rates)return {error:route.error||'请联系管理员配置模型和积分费率。'};
 const wallet=store.personal[actor.id],balance=Math.min(wallet.points,spendablePoints(wallet.ledger));
 return {model,connection,rates,balance,signature:JSON.stringify([model.id,model.name,connection,rates])};
}

export function settleAvatarTest(store:Store,user:User,avatarId:number,authorization:{id:string;signature:string},result:GrsaiResult,text?:string):Store{
 const q=avatarTestQuote(store,user,avatarId,text);
 if(!q.model||!q.rates||q.balance===undefined||q.signature!==authorization.signature||!result.text.trim()||
  !Number.isSafeInteger(result.inputTokens)||result.inputTokens<0||!Number.isSafeInteger(result.outputTokens)||result.outputTokens<0||
  contentBlocked(store,result.text,'对话输出'))return store;
 const marker='分身对话测试 · '+authorization.id;
 if(avatarTestRecorded(store.personal[user.id].ledger,authorization.id))return store;
 const points=serviceCost({...q.rates,category:'分身测试',freeCourseIds:[]},result.inputTokens,result.outputTokens);
 if(!Number.isFinite(points)||points<=0||points>q.balance)return store;
 return postPoints(store,user.id,-points,marker+' · '+q.model.name+' · 输入 '+result.inputTokens+' / 输出 '+result.outputTokens+' Token');
}

export function avatarTestEstimate(rates:{inputRate:string;outputRate:string},input:string){
 return serviceCost({...rates,category:'分身测试',freeCourseIds:[]},estimateTokens(input),512);
}
