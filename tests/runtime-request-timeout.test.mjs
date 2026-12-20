import test from 'node:test';
import assert from 'node:assert/strict';
import {applyRuntimeSettings,defaultRuntimeValues} from '../src/runtime-settings.ts';
import {requestModelConnection} from '../src/model-connection.ts';
import {requestGrsai} from '../src/grsai-client.ts';
import {ModelRequestError} from '../src/model-errors.ts';

test('configured timeout reaches model providers and distinguishes cancellation',async()=>{
 const originalFetch=globalThis.fetch,originalTimeout=AbortSignal.timeout,seen=[];
 const messages=[{role:'user',content:'你好'}];
 const timeoutError=e=>e instanceof ModelRequestError&&e.retryable&&e.reason==='请求超时';
 try{
  applyRuntimeSettings({activeVersion:1,versions:[{version:1,reason:'test',values:{...defaultRuntimeValues(),modelTimeoutSeconds:25}}]});
  AbortSignal.timeout=ms=>{seen.push(ms);return AbortSignal.abort(new DOMException('Timed out','TimeoutError'))};
  globalThis.fetch=async()=>{throw Error('fetch aborted')};
  await assert.rejects(requestModelConnection({kind:'ollama',endpoint:'http://localhost:11434'},'qwen','',messages),timeoutError);
  const cfg={key:'test-key-123',region:'domestic',model:'test-model'};
  await assert.rejects(requestGrsai(cfg,messages,undefined,{transport:'direct'}),timeoutError);
  await assert.rejects(requestGrsai(cfg,messages,undefined,{transport:'proxy',endpoint:'/api/grsai'}),timeoutError);
  assert.deepEqual(seen,[25000,25000,25000]);
  await assert.rejects(requestModelConnection({kind:'ollama',endpoint:'http://localhost:11434'},'qwen','',messages,AbortSignal.abort()),/已停止等待/);
  globalThis.fetch=async()=>({ok:true,json:async()=>{throw Error('body aborted')}});
  await assert.rejects(requestGrsai(cfg,messages,undefined,{transport:'direct'}),timeoutError);
 }finally{globalThis.fetch=originalFetch;AbortSignal.timeout=originalTimeout;applyRuntimeSettings()}
});
