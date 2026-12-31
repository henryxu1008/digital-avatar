import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as next} from 'node:timers/promises';
import {intact,projection} from '../server/teaching/market-publication.ts';
import {publicationTargets} from '../server/market.mjs';

test('open and share projections stay ordered on a transaction, Redis-only reads retain parallelism and check pricing',async()=>{
 const issuer='https://isolated.invalid';
 const p={id:'product',version:1,revision:2,digest:'abc',spec:{allowOpen:true,model:{modelId:17}}};
 for(const mode of ['local','postgres']){
  const env={PLATFORM_SHARED_STATE:mode,SKILL_SESSION_ISSUER:issuer,TEACHING_DATABASE_URL:'postgres://unused'};
  const transaction={},values=new Map(),calls=[];
  let peak=0,active=0;
  async function check(target){
   calls.push(target);
   peak=Math.max(peak,++active);
   await next();
   active--;
  }
  const copies=publicationTargets(env,async ([op,...args])=>{
   if(op==='EVAL'){values.set(args[2],args[3]);return 1}
   assert.equal(op,'GET');
   await check(args[0].split(':').at(-2));
   return values.get(args[0]);
  },{
   async deliver(target,v,client){assert.equal(client,transaction);values.set(target,v.digest)},
   async verify(target,v,client){
    assert.equal(client,transaction);
    await check(target);
    return values.get(target)===v.digest;
   }
  });
  for(const t of ['pricing','share','open'])await copies.deliver(t,projection(p),transaction);
  assert.ok(await intact(p,copies,transaction));
  assert.deepEqual(calls.sort(),['open','pricing','share']);
  assert.equal(peak,mode==='local'?3:1);
  values.delete([...values.keys()].find(k=>k.endsWith(':pricing:product')));
  assert.equal(await intact(p,copies,transaction),false);
 }
});
