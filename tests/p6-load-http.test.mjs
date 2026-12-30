import test from 'node:test';
import assert from 'node:assert/strict';
import {httpMetrics} from './p6-load-http.mjs';

test('P6 HTTP percentiles use individual responses and retain a slow online round',()=>{
 const metrics=httpMetrics();
 assert.equal(metrics.summary().singleWeb,null);
 for(let round=1;round<=3;round++){
  for(let n=0;n<500;n++)metrics.recordOnline(round,round===3&&n<40?1600000000n:10000000n,200);
 }
 const {combined,rounds,meetsP95}=metrics.summary().singleWeb;
 assert.equal(combined.requests,1500);
 assert.ok(combined.p95Ms<1500);
 assert.deepEqual(rounds.map(row=>row.meetsP95),[true,true,false]);
 assert.equal(meetsP95,false);
});

test('P6 market HTTP distinguishes expected refusal, success, setup and transport failure',()=>{
 const metrics=httpMetrics();
 metrics.recordPost('skill-gateway',2000000000n,200,200);
 metrics.recordPost('market',20000000n,200,200);
 metrics.recordPost('market',20000000n,404,404);
 const {market,marketExpected200,posts}=metrics.summary();
 assert.equal(market.requests,2);
 assert.equal(market.expectedRejections,1);
 assert.equal(marketExpected200.requests,1);
 assert.equal(market.meetsP95,true);
 assert.equal(posts.meetsP95,false);
 metrics.recordPost('market',20000000n,undefined,200);
 assert.equal(metrics.summary().market.errors,1);
 assert.equal(metrics.summary().market.meetsP95,false);
});
