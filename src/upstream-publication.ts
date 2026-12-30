import {enabledCategories,type CategoryChange} from '../shared/service-categories.ts';
import type {Store,User} from './identity.ts';
import type {TrainingProduct,TrainingProductInput,TrainingProductStatus} from './training-commerce.ts';
import {marketWorkspace,type WorkspaceState} from './market-workspace-data.ts';
import {marketRequest,MarketError,type MarketProduct,type MarketAvatar,type MarketModel} from './service-market-client.ts';
import {refreshMarket} from './market-catalog.ts';
import {reservePurchase} from './market-purchase.ts';
import {validPointRate} from './model-point-rates.ts';

const status:Record<MarketProduct['state'],TrainingProductStatus>={
 pending:'待审核',rejected:'审核未通过',publishing:'待审核',live:'已发布',withdrawn:'已下架'
};
export const audienceLabel={public:'公开服务',campus:'校内服务',course:'课程专属'};
export function asProduct(p:MarketProduct):TrainingProduct{
 return {id:p.id,name:p.name,description:p.description,price:p.inputRate,consultationEnabled:false,
  // Display only. Do not cast an opaque server id to a local avatar number.
  avatarId:0,skillId:'',status:status[p.state],updatedAt:p.updatedAt??'',reviewNote:p.reason,
  policy:{category:p.category??'',courseId:p.courseId,pricingMode:'product',
   inputRate:p.inputRate,outputRate:p.outputRate,freeCourseIds:[]}};
}
export function reviewItems(store:Store){
 return (marketWorkspace(store)?.state.reviews??[]).map(p=>{
  const owner:User={id:p.ownerId,name:p.ownerId,phone:'',orgId:'',role:p.ownerRole==='学生端'?'学生端':'教师端',
   status:'启用',access:'普通'};
  return {owner,product:asProduct(p)};
 });
}
export function publicationKey(p:MarketProduct){
 return [p.id,p.version,p.revision,p.state].join('/');
}
export const avatarKey=(a:MarketAvatar)=>[a.avatarId,a.avatarRevision,a.mountRevision].join('/');
export const modelKey=(m:MarketModel)=>[m.modelId,m.revision].join('/');
export type OfferDraft=TrainingProductInput&{publication?:'public';avatarKey?:string;modelKey?:string;original?:string};
export function offerDraft(p:MarketProduct):OfferDraft{
 return {...asProduct(p),original:publicationKey(p),
  avatarKey:[p.avatarId,p.avatarRevision,p.mountRevision].join('/'),modelKey:[p.modelId,p.modelRevision].join('/')};
}
export function offerIssue(state:WorkspaceState|undefined,d:OfferDraft){
 if(!state||state.paused)return '当前不能提交审核，请重新核对授权。';
 if(d.id&&!state.mine?.some(p=>publicationKey(p)===d.original))return '服务已变化，请关闭后重新打开。';
 if(state.categories&&!enabledCategories(state.categories.rows).includes(d.policy?.category||''))return '请重新选择已启用的业务分类。';
 if(!d.name.trim()||!d.description.trim())return '请填写服务名称与说明。';
 if(!state.avatars?.some(a=>avatarKey(a)===d.avatarKey))return '请重新选择已授权的分身与挂载版本。';
 if(!state.models?.some(m=>modelKey(m)===d.modelKey))return '请重新选择可用模型。';
 if(!d.policy||!validPointRate(d.policy.inputRate)||!validPointRate(d.policy.outputRate))return '请核对输入和输出费率。';
}
function submitBody(state:WorkspaceState,p:MarketProduct|undefined,d:OfferDraft){
 const issue=offerIssue(state,d);
 if(issue)throw Error(issue);
 const avatar=state.avatars!.find(a=>avatarKey(a)===d.avatarKey)!;
 const model=state.models!.find(m=>modelKey(m)===d.modelKey)!;
 const {inputRate,outputRate,courseId,category}=d.policy!;
 if(p&&p.courseId!==courseId||!p&&courseId===undefined&&d.publication!=='public')throw Error('提交范围与原服务不符。');
 return {action:'submit',expectedRevision:p?.revision??0,id:p?.id,
  name:d.name.trim(),description:d.description.trim(),...(category?{category}:{}),courseId,audience:p?.audience??(courseId===undefined?'public':'course'),allowOpen:p?.allowOpen??false,
  avatarId:avatar.avatarId,avatarRevision:avatar.avatarRevision,mountRevision:avatar.mountRevision,
  modelId:model.modelId,modelRevision:model.revision,inputRate,outputRate};
}

export async function publishCategory(store:Store,actorId:string,expectedRevision:number|undefined,change:CategoryChange){
 const state=marketWorkspace(store)?.state;
 if(!state?.categories||state.actor?.sub!==actorId||state.actor?.role!=='管理端'||!state.actor.permissions.includes('products:manage'))
  throw Error('当前分类管理授权已失效。');
 if(state.categories.revision!==expectedRevision)throw Error('分类已更新，请重新核对。');
 const body={action:'ops-categories',actorId,expectedRevision,change};
 const scope=JSON.stringify(['market-category',store.school?.school,actorId,expectedRevision]);
 const intent=await reservePurchase(scope,body);
 try{
  const result=await marketRequest({...body,requestId:intent.id});
  if(result.id!=='market-categories'||result.revision!==expectedRevision+1)throw Error('请重新核对分类保存结果。');
  await intent.complete();
 }catch(e){
  if(e instanceof MarketError&&[400,401,403,404,409,410].includes(e.status))await intent.complete();
  throw e;
 }finally{refreshMarket()}
}

export async function publishOffer(store:Store,actorId:string,p:MarketProduct|undefined,
 action:'approve'|'reject'|'withdraw'|'submit',reason?:string,draft?:OfferDraft){
 const state=marketWorkspace(store)?.state;
 if(!state||state.actor?.sub!==actorId)throw Error('当前服务授权已失效。');
 const actor=state.actor;
 if(p&&![...(state.mine??[]),...(state.reviews??[])].some(r=>publicationKey(r)===publicationKey(p)))
  throw Error('服务版本已变化，请重新核对。');
 if(!p&&(action!=='submit'||!draft||draft.id))throw Error('找不到原服务。');
 const command=action==='submit'?submitBody(state,p,draft??offerDraft(p!)):
  {action,id:p!.id,version:p!.version,expectedRevision:p!.revision,reason:reason?.trim()||undefined};
 const body={...command,actorId};
 const scope=JSON.stringify(['market-product-v1',actor.role,actorId,p?publicationKey(p):draft?.publication?['public',draft.avatarKey]:['course',draft?.policy?.courseId]]);
 const intent=await reservePurchase(scope,body);
 try{
  const result=await marketRequest({...body,requestId:intent.id});
  if(!result.id||p&&result.id!==p.id||result.revision!==command.expectedRevision+1)
   throw Error('未能确认原服务回执，请核对服务列表。');
  await intent.complete();
  return result.item as MarketProduct|undefined;
 }catch(e){
  if(e instanceof MarketError&&[400,401,403,404,409,410].includes(e.status))await intent.complete();
  throw e;
 }finally{refreshMarket()}
}
