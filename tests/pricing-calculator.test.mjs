import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultPricingCalculator,calculatePricing,estimatePricingUsage,pricingIssue,pricingInputKey,matchesPricing,pricingSteps,usagePricingSteps} from '../src/pricing-calculator.ts';

test('外部报价按汇率、积分比例及倍率换算',()=>{
 const d={...defaultPricingCalculator(),exchange:'7.2',externalInput:'0.1',externalOutput:'0.5'};
 const r=calculatePricing(d,false);
 assert.deepEqual(r.rates,{inputRate:'0.1080',outputRate:'0.5400'});
 assert.deepEqual(r.costs,{input:0.72,output:3.6});
 const sample=estimatePricingUsage(d,r,1000,1000);
 assert.equal(sample.points,0.648);assert.ok(Math.abs(sample.profit-0.00216)<1e-9);
 assert.equal(calculatePricing({...d,exchange:''},false),undefined);
 assert.equal(calculatePricing({...d,currency:'CNY',externalInput:'-1'},false),undefined);
 assert.match(pricingIssue({...d,exchange:''},false),/汇率/);
 assert.equal(matchesPricing(r,r.rates,{input:'0.72',output:'3.6'}),true);
 assert.equal(matchesPricing(r,r.rates,{input:'0.72',output:'4'}),false);
 assert.equal(pricingInputKey(d,false),pricingInputKey({...d,sampleInput:'999'},false));
 assert.equal(pricingSteps(d,false,r).length,4);
 assert.match(pricingSteps(d,false,r)[0].formula,/0.1 × 7.2/);
 assert.equal(usagePricingSteps(d,r,1000,1000,sample).length,5);
});
test('本地成本按月成本、利用率和输入输出分摊计算',()=>{
 const d={...defaultPricingCalculator(),purchase:'36000',residual:'0',months:'36',powerKw:'1',electricity:'0.8',hours:'720',
  maintenance:'424',utilization:'50',inputTps:'1000',outputTps:'100',inputShare:'30'};
 const r=calculatePricing(d,true);
 assert.equal(r.monthlyCost,2000);
 assert.deepEqual(r.rates,{inputRate:'0.0694',outputRate:'1.6204'});
 assert.equal(calculatePricing({...d,utilization:'0'},true),undefined);
 assert.equal(calculatePricing({...d,inputShare:'100'},true),undefined);
 assert.equal(calculatePricing({...d,residual:'40000'},true),undefined);
 assert.match(pricingIssue({...d,inputShare:'100'},true),/分摊/);
 assert.match(pricingIssue({...d,utilization:'101'},true),/利用率/);
 assert.equal(pricingIssue(d,true),undefined);
 const steps=pricingSteps(d,true,r);
 assert.equal(steps.length,8);assert.match(steps[2].formula,/2000 元/);assert.match(steps[3].formula,/1296000 秒/);
 assert.equal(estimatePricingUsage(d,r,-1,0),undefined);
});
