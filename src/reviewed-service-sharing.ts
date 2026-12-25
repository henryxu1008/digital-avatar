import {serviceConsultationOpen} from './service-consultation-default.ts';
import type {Store} from './identity';
import type {DiscoverAgent} from './agent-directory';
import {marketEntries} from './market-conversations';
import {serviceCategoryPath,usesModelRates} from './service-policy';
import {organizationPath} from './organization-tree';
import {effectivePointRates} from './model-point-pricing';
import {sharedAction,sharingStatus} from './service-sharing-client';

// Only the authenticated reviewer can synchronize the approved public fields.
export async function syncReviewedServices(store:Store,agents:DiscoverAgent[],reviewerId:string,seen:Map<string,string>,active:()=>boolean){
 let status;try{status=await sharingStatus()}catch(e){if(import.meta.env.DEV||import.meta.env.VITE_STATIC_PREVIEW==='true')return;throw e}
 if(!status.configured)return;
 const entries=marketEntries(store,agents),keys=new Set(entries.map(e=>e.key));
 for(const key of seen.keys())if(!keys.has(key))seen.delete(key);
 for(const entry of entries){
  if(!active())return;
  const product=entry.products[0];if(!product)continue;
  const owner=store.users.find(u=>u.id===entry.ownerId),policy=product.policy;
  const providerKind=entry.kind==='教师分身'?'教师分身' as const:entry.kind==='学生分身'?'学生分身' as const:'官方智能体' as const;
  const fingerprint=JSON.stringify([providerKind,product.updatedAt,entry.name,entry.intro,entry.image,entry.providerName,policy,product.consultationEnabled,owner?.name,owner?.orgId,owner?.professionalTitle]);
  if(seen.get(entry.key)===fingerprint)continue;
  const rates=policy&&!usesModelRates(policy)?effectivePointRates(store,policy):undefined;
  const snapshot={providerKind,name:entry.name,intro:entry.intro,providerName:owner?.name||entry.providerName||'平台',
   category:serviceCategoryPath(store,policy?.category||'').join(' / ')||'未分类',
   organization:owner?organizationPath(store,owner.orgId)||undefined:undefined,title:owner?.professionalTitle,
   consultationEnabled:!!entry.ownerId&&serviceConsultationOpen(product),inputRate:rates?Number(rates.inputRate):undefined,outputRate:rates?Number(rates.outputRate):undefined,
   image:entry.image&&/^data:image\/(png|jpeg|webp);base64,/.test(entry.image)&&entry.image.length<=150000?entry.image:undefined};
  const version=new Date().toISOString();
  const result=await sharedAction({action:'publish-reviewed',reviewerId,key:entry.key,ownerId:entry.ownerId||'platform',productId:product.id,version,snapshot});
  if(result.actorId!==reviewerId)throw Error('服务端审核账号与当前账号不一致。');
  seen.set(entry.key,fingerprint);
 }
}
