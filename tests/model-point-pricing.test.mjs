import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser} from '../src/identity.ts';
import {savePlatformProductWithAgent,platformAgentsFor} from '../src/platform-agents.ts';
import {marketEntries,openVisitorAccount,completeExternalMarketTurn,serviceTurnEstimate} from '../src/market-conversations.ts';
import {affordableFallback,effectivePointRates,validModelPointRates} from '../src/model-point-pricing.ts';
import {chooseSmartModel,emptySmartRouting} from '../src/smart-model-routing.ts';
import {exportGrsaiProducts} from '../src/grsai-products.ts';

test('模型费率与商品费率分开，真实结算记录实际模型费率',()=>{
 let s=seedStore();const admin=activeUser(s,'A001'),model=s.models.find(m=>m.enabled);
 Object.assign(model,{provider:'Grsai',name:'test-model',connection:{kind:'grsai',region:'domestic'},pointRates:{inputRate:'0.1',outputRate:'0.3'}});
 const agent={name:'助手',intro:'辅导',prompt:'解释概念',modelId:model.id,knowledge:'',skillIds:[],welcome:'你好'};
 const product={agentId:'',name:'模型定价商品',description:'教学服务',category:'经济学与管理学',inputRate:'',outputRate:'',pricingMode:'model'};
 s=savePlatformProductWithAgent(s,admin,[],product,agent,true);
 const agents=platformAgentsFor(s,[]),entry=marketEntries(s,agents)[0];assert.ok(entry);
 s=openVisitorAccount(s,'V001');const p={visitorId:'V001'};
 const result={text:'回答',inputTokens:12,outputTokens:8,model:'test-model',pricingModelId:model.id,pointRates:model.pointRates};
 assert.equal(serviceTurnEstimate(s,entry,'visitor:V001','问题'),undefined);
 const next=completeExternalMarketTurn(s,p,agents,entry,'问题',undefined,undefined,result);
 assert.equal(next.serviceUsage[0].points,0.0036);
 assert.equal(next.serviceUsage[0].inputRate,'0.1');assert.equal(next.serviceUsage[0].outputRate,'0.3');
 const changed={...s,models:s.models.map(m=>m.id===model.id?{...m,pointRates:{inputRate:'1',outputRate:'3'}}:m)};
 assert.equal(completeExternalMarketTurn(changed,p,agents,entry,'问题',undefined,undefined,result),changed);
 assert.equal(exportGrsaiProducts(s,admin,'domestic')[0].inputRate,0.1);
 assert.deepEqual(effectivePointRates(s,{...entry.products[0].policy,pricingMode:'product',inputRate:'2',outputRate:'4'},model.id),{inputRate:'2',outputRate:'4'});
});
test('费率校验、备用价格上限及成本排序',()=>{
 const s=seedStore();const a=s.models[0],b=s.models[1];
 for(const [m,rate,cost] of [[a,'1',5],[b,'2',1]])Object.assign(m,{name:'model-'+m.id,enabled:true,connection:{kind:'cloud-compatible',endpoint:'https://example.com/v1'},pointRates:{inputRate:rate,outputRate:rate},providerCosts:{input:cost,output:cost}});
 assert.equal(validModelPointRates({inputRate:'0',outputRate:'1'}),false);
 assert.equal(affordableFallback(s,a.id,b.id),false);assert.equal(affordableFallback(s,b.id,a.id),true);
 const policy={...emptySmartRouting(),enabled:true,general:[a.id,b.id],preferLowCost:true};
 assert.equal(chooseSmartModel(s,policy,'general')?.id,b.id);
});
