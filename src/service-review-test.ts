import type {Store,User} from './identity';
import {activeUser,audit} from './identity';
import type {TrainingProduct} from './training-commerce';
import type {MarketEntry,MarketConversation,ServiceRetrieval} from './market-conversations';
import {canManageAdminPage} from './admin-roles';
import {grsaiMarketModels,grsaiMarketMessages} from './grsai-market';
import {modelConnection} from './model-connection';
import {modelPointRates} from './model-point-pricing';
import {serviceCost} from './service-policy';
import {contentBlocked} from './content-safety';
import type {GrsaiResult} from './grsai-client';

export function serviceReviewTestQuote(s:Store,reviewer:User,owner:User,product:TrainingProduct,text=''){
 const actor=activeUser(s,reviewer.id),seller=activeUser(s,owner.id);
 if(!actor||!canManageAdminPage(s,actor,'商品管理')||!seller||
  !s.personal[owner.id]?.trainingProducts?.some(p=>p.id===product.id&&p.updatedAt===product.updatedAt))return;
 const avatar=s.personal[owner.id]?.avatars.find(a=>a.id===product.avatarId);
 if(!avatar)return;
 const entry:MarketEntry={key:'review:'+product.id,name:product.name,intro:avatar.intro,kind:owner.role==='教师端'?'教师分身':'学生分身',ownerId:owner.id,avatarId:avatar.id,products:[product]};
 const model=grsaiMarketModels(s,{userId:owner.id},entry,'课堂答疑',{text,hasImage:false})[0];
 const connection=model&&modelConnection(model),rates=model&&modelPointRates(s,model.id);
 if(!model||!connection||!rates)return;
 return {entry,avatar,model,connection,rates,signature:JSON.stringify([product.id,product.updatedAt,model.id,model.name,connection,rates])};
}

export function serviceReviewTestMessages(s:Store,entry:MarketEntry,reviewer:User,question:string,history:MarketConversation,modelId:number,retrieval?:ServiceRetrieval){
 return grsaiMarketMessages(s,entry,reviewer.id,question,'课堂答疑',history,undefined,undefined,modelId,retrieval);
}

export function settleServiceReviewTest(s:Store,reviewer:User,owner:User,product:TrainingProduct,question:string,signature:string,id:string,result:GrsaiResult){
 const q=serviceReviewTestQuote(s,reviewer,owner,product,question);
 if(!q||q.signature!==signature||s.tokenUsage?.some(x=>x.id===id)||!result.text.trim()||
  !Number.isSafeInteger(result.inputTokens)||result.inputTokens<0||!Number.isSafeInteger(result.outputTokens)||result.outputTokens<0||
  contentBlocked(s,result.text,'对话输出'))return s;
 const points=serviceCost({...q.rates,category:'服务审核测试',freeCourseIds:[]},result.inputTokens,result.outputTokens);
 if(!Number.isFinite(points)||points<=0)return s;
 const next=audit(s,reviewer,'服务审核测试 · '+product.name+' · 平台用量 '+points.toFixed(4)+' 积分');
 return {...next,tokenUsage:[{id,userId:reviewer.id,modelId:q.model.id,modelName:q.model.name,scene:'服务审核测试',inputTokens:result.inputTokens,outputTokens:result.outputTokens,...q.rates,points,time:new Date().toISOString(),account:'平台' as const},...(s.tokenUsage||[])]};
}
