import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser} from '../src/identity.ts';
import {emptyRouting,saveRouting,resolveModelRoute} from '../src/model-routing.ts';
import {textFallbacks,runTextFailover,credentialFingerprint} from '../src/model-failover.ts';
import {ModelRequestError} from '../src/model-errors.ts';
import {configuredModel} from '../src/model-connection.ts';
import {modelReferences,removeModel} from '../src/model-deletion.ts';

function fixture(){const s=seedStore();s.models.slice(0,4).forEach((m,i)=>Object.assign(m,{name:'model-'+i,enabled:true,connection:i===2?{kind:'ollama',endpoint:'http://localhost:11434'}:{kind:'cloud-compatible',endpoint:'https://example.com/v1'}}));return s}
test('文本切换排除主模型、非文本和敏感课程外部模型',()=>{
 const s=fixture();s.models[3].outputs=['image'];
 s.modelRouting={...emptyRouting(),defaultModelId:1,sensitiveCourseIds:[1],failover:{enabled:true,modelIds:[1,2,3,4],timeoutSeconds:30,platformProducts:false}};
 assert.equal(configuredModel(s.models[3]),false);
 assert.deepEqual(textFallbacks(s,1,1).map(m=>m.id),[3]);
 assert.deepEqual(textFallbacks(s,1,2).map(m=>m.id),[2,3]);
 assert.deepEqual(textFallbacks(s,1,undefined,true),[]);
 s.modelRouting.failover.platformProducts=true;assert.deepEqual(textFallbacks(s,1,undefined,true).map(m=>m.id),[2,3]);
});
test('可恢复错误按序切换，认证和安全错误停止，独立密钥缺失时跳过',async()=>{
 const models=fixture().models.slice(0,3),calls=[];
 const r=await runTextFailover(models,m=>m.id!==2,async m=>{calls.push(m.id);if(m.id===1)throw new ModelRequestError('503',true);return '成功'},30);
 assert.deepEqual(calls,[1,3]);assert.equal(r.model.id,3);assert.equal(r.switched,true);
 await assert.rejects(runTextFailover(models,()=>true,async()=>{throw new ModelRequestError('401',false)},30),/401/);
 const controller=new AbortController();controller.abort();await assert.rejects(runTextFailover(models,()=>true,async()=>1,30,controller.signal),/停止/);
});
test('课程指定优先，备用引用阻止删除，非法路由不能保存',()=>{
 const s=fixture(),admin=activeUser(s,'A001'),student=activeUser(s,'S001');
 const config={...emptyRouting(),defaultModelId:1,courseModels:{1:3},failover:{enabled:true,modelIds:[2],timeoutSeconds:30,platformProducts:false}};
 const next=saveRouting(s,admin,config);assert.notEqual(next,s);
 assert.equal(resolveModelRoute(next,student,'课堂答疑',1).modelId,3);
 assert.ok(modelReferences(next,2).some(x=>x.includes('备用')));assert.equal(removeModel(next,admin,2),next);
 assert.equal(saveRouting(s,admin,{...config,courseModels:{999:3}}),s);
});

test('超时即使请求未响应也切换，主动取消不会继续尝试',async()=>{
 const models=fixture().models.slice(0,2),calls=[];
 const result=await runTextFailover(models,()=>true,async(m,signal)=>{
  calls.push(m.id);if(m.id===1){signal.addEventListener('abort',()=>calls.push('aborted'));return new Promise(()=>{})}return '成功';
 },0.01);
 assert.deepEqual(calls,[1,'aborted',2]);assert.equal(result.reason,'请求超时');
 const controller=new AbortController(),cancelCalls=[];
 const pending=runTextFailover(models,()=>true,async m=>{cancelCalls.push(m.id);return new Promise(()=>{})},30,controller.signal);
 await new Promise(r=>setTimeout(r,5));controller.abort();
 await assert.rejects(pending,/停止/);assert.deepEqual(cancelCalls,[1]);
});

test('密钥指纹随服务地址、模型和节点变化',()=>{
 const m=fixture().models[0],fingerprint=credentialFingerprint(m);
 assert.equal(credentialFingerprint({...m,connection:{...m.connection,endpoint:'https://example.com/v1/'}}),fingerprint);
 assert.notEqual(credentialFingerprint({...m,connection:{...m.connection,endpoint:'https://other.example/v1'}}),fingerprint);
 assert.notEqual(credentialFingerprint({...m,name:'other'}),fingerprint);
 const legacy={...m,connection:{kind:'grsai',region:'domestic'}};
 assert.notEqual(credentialFingerprint(legacy),credentialFingerprint(legacy,{kind:'grsai',region:'global'}));
});
