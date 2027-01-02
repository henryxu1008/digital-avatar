import test from 'node:test';
import assert from 'node:assert/strict';
import {checkProviderCapacity} from './provider-capacity-fixture.mjs';
import {env,memory} from './managed-skill-fixture.mjs';
import {withCapacityContext,withProviderSlot} from '../server/provider-capacity.mjs';

test('two HTTP gateways share capacity, recheck a withdrawn model and settle only the recovered invocation',async t=>{
 await checkProviderCapacity(t,memory().db);
});
test('waiting cancellation and unavailable authority dispatch no new work',async()=>{
 const {db}=memory(),opts={actor:{iss:'scope'},db,env:{...env,SKILL_PROVIDER_MAX_CONCURRENCY:'1'}};
 const pending=Promise.withResolvers(),started=Promise.withResolvers(),seen=Promise.withResolvers();
 const one=withCapacityContext(opts,()=>withProviderSlot('https://example.invalid/path1',undefined,async()=>{started.resolve();await pending.promise}));
 await started.promise;
 const ac=new AbortController();
 const local=async args=>{const r=await db(args);if(Array.isArray(r)&&r[0]===0)seen.resolve();return r};
 const two=withCapacityContext({...opts,db:local},()=>withProviderSlot('https://EXAMPLE.invalid/path2',ac.signal,()=>assert.fail('must not dispatch')));
 await seen.promise;ac.abort();await assert.rejects(two,{name:'AbortError'});
 pending.resolve();await one;
 await assert.rejects(withCapacityContext({...opts,db:async()=>{throw Error('unavailable')}},()=>withProviderSlot('https://example.invalid',undefined,()=>assert.fail())),/unavailable/);
});
