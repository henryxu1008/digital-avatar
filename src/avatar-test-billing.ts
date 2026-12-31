import {matchesTokenReceipt} from '../shared/token-points.mjs';
import {avatarTestRecorded} from './ledger-index.ts';
import type {Store,User} from './identity.ts';
import {activeUser} from './identity.ts';
import {resolveModelRoute} from './model-routing.ts';
import {modelConnection,configuredModel} from './model-connection.ts';
import {modelPointRates} from './model-point-pricing.ts';
import {estimateTokens,serviceCost} from './service-policy.ts';
import {spendablePoints} from './wallet-allocation.ts';
import {postPoints} from './training-commerce.ts';
import {contentBlocked} from './content-safety.ts';
import type {GrsaiResult} from './grsai-client.ts';
import {generalRoute} from './general-conversation.ts';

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

type Authorization={id:string;signature:string};
function validAvatarTest(store:Store,user:User,avatarId:number,authorization:Authorization,result:GrsaiResult,text?:string){
 const q=avatarTestQuote(store,user,avatarId,text);
 if(!q.model||!q.rates||q.balance===undefined||q.signature!==authorization.signature||!result.text.trim()||
  !Number.isSafeInteger(result.inputTokens)||result.inputTokens<0||!Number.isSafeInteger(result.outputTokens)||result.outputTokens<0||
  contentBlocked(store,result.text,'对话输出'))return;
 return q;
}

// A response can arrive after the balance refresh. The paid reply remains
// valid even when this purchase exhausted the account on another device.
export function avatarTestReceipt(store:Store,user:User,avatarId:number,auth:Authorization,
 result:GrsaiResult&{points?:number;inputRate?:string;outputRate?:string},text?:string){
 const q=validAvatarTest(store,user,avatarId,auth,result,text);
 if(!q?.rates||result.model!==q.model?.name||typeof result.points!=='number'||
    result.inputRate!==q.rates.inputRate||result.outputRate!==q.rates.outputRate)return;
 if(matchesTokenReceipt(q.rates,result.inputTokens,result.outputTokens,result.points))return result.points;
}

export function settleAvatarTest(store:Store,user:User,avatarId:number,authorization:Authorization,result:GrsaiResult,text?:string):Store{
 const q=validAvatarTest(store,user,avatarId,authorization,result,text);
 if(!q?.model||!q.rates||q.balance===undefined)return store;
 const marker='分身对话测试 · '+authorization.id;
 if(avatarTestRecorded(store.personal[user.id].ledger,authorization.id))return store;
 const points=serviceCost({...q.rates,category:'分身测试',freeCourseIds:[]},result.inputTokens,result.outputTokens);
 if(!Number.isFinite(points)||points<=0||points>q.balance)return store;
 return postPoints(store,user.id,-points,marker+' · '+q.model.name+' · 输入 '+result.inputTokens+' / 输出 '+result.outputTokens+' Token');
}

export function avatarTestEstimate(rates:{inputRate:string;outputRate:string},input:string){
 return serviceCost({...rates,category:'分身测试',freeCourseIds:[]},estimateTokens(input),512);
}
