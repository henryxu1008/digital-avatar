import type {Store} from './identity';
import type {MarketEntry} from './market-conversations';
import {grsaiMarketModels} from './grsai-market';
import {effectivePointRates,validModelPointRates} from './model-point-pricing';
import {retailPointRates} from './creator-pricing';
import {commissionPolicy} from './settlement-policy';

// Personal products use a stable published version and a platform-selected model.
export function personalMarketPublication(store:Store,entry:MarketEntry){
 const product=entry.products[0];
 if(!entry.ownerId||!product?.policy||product.policy.courseId!==undefined)return;
 const model=grsaiMarketModels(store,{userId:entry.ownerId},entry,'课堂答疑')[0];
 if(!model)return;
 const rates=effectivePointRates(store,product.policy,model.id);
 if(!rates)return;
 const retail=retailPointRates(product.policy,rates);
 if(!validModelPointRates(retail))return;
 const {rate:commissionRate,version:commissionVersion}=commissionPolicy(store);
 const {pricingMode='product',multiplier}=product.policy;
 return {model,service:{id:'personal-'+product.id,version:'v-'+product.updatedAt.replace(/[^a-zA-Z0-9_-]/g,'-'),
  accrual:{ownerId:entry.ownerId,commissionRate,commissionVersion,pricingMode,...(pricingMode==='markup'?{multiplier}:{})},
  modelId:model.id,pricingMode:'product' as const,inputRate:retail.inputRate,outputRate:retail.outputRate}};
}
