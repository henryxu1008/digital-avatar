import test from 'node:test';
import assert from 'node:assert/strict';
import {GenericContainer,Wait} from 'testcontainers';
import {checkProviderCapacity} from './provider-capacity-fixture.mjs';
test('real Redis Lua: admin CAS, two HTTP replicas, saturation, revocation, release and original receipt',async t=>{
 const host=await new GenericContainer('redis:7-alpine').withWaitStrategy(Wait.forLogMessage('Ready to accept connections')).start();
 t.after(()=>host.stop());
 await checkProviderCapacity(t,async cmd=>{
  const {output,exitCode}=await host.exec(['redis-cli','--json',...cmd.map(String)]);
  assert.equal(exitCode,0);return JSON.parse(output);
 });
});
