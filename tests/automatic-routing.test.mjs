import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser} from '../src/identity.ts';
import {emptyRouting,routingFor,saveRouting,previewConversationRoute,resolveModelRoute} from '../src/model-routing.ts';
import {automaticTextModels,smartDecision} from '../src/smart-model-routing.ts';
import {mediaRouteModel} from '../src/capability-routing.ts';
import {textFallbacks} from '../src/model-failover.ts';
import {automaticRoutingEnabled} from '../src/routing-mode.ts';

function fixture(){
 const s=seedStore();
 for(const [i,m] of s.models.slice(0,3).entries())Object.assign(m,{
  enabled:true,name:'auto-'+i,connection:i===1?{kind:'ollama',endpoint:'http://localhost:11434'}:{kind:'cloud-compatible',endpoint:'https://example.com/v1'},
  inputs:i===1?['text','image']:['text'],outputs:['text'],tasks:['chat'],features:i===1?['reasoning']:[],providerCosts:{input:i+1,output:i+1},
  pointRates:{inputRate:'1',outputRate:'1'}
 });
 s.modelRouting={...emptyRouting(),automaticRouting:true,sensitiveCourseIds:[1]};return s;
}
test('全自动按能力和权限选择，新模型无需逐组添加',()=>{
 const s=fixture(),u=activeUser(s,'S001');
 assert.equal(smartDecision(s,undefined,{text:'推导公式',hasImage:false},{automatic:true}).modelId,s.models[1].id);
 assert.equal(smartDecision(s,undefined,{text:'看图',hasImage:true},{automatic:true}).modelId,s.models[1].id);
 assert.equal(previewConversationRoute(s,u,'课堂答疑',{text:'你好',hasImage:false},1).modelId,s.models[1].id);
 s.models[1].enabled=false;
 assert.match(previewConversationRoute(s,u,'课堂答疑',{text:'看图',hasImage:true},1).error,/模型/);
 assert.match(resolveModelRoute(s,u,'课堂答疑',1).error,/尚未配置/);
 s.models[2].inputs=['text','image'];assert.equal(automaticTextModels(s,'vision')[0].id,s.models[2].id);
 s.modelRouting.courseModels={1:s.models[0].id};
 assert.match(previewConversationRoute(s,u,'课堂答疑',{text:'你好',hasImage:false},1).error,/本地/);
});
test('自动备用和媒体预选检查能力、价格与平台授权',()=>{
 const s=fixture(),primary=s.models[0].id;
 assert.deepEqual(textFallbacks(s,primary,1,false,true,true).map(m=>m.id),[s.models[1].id]);
 assert.deepEqual(textFallbacks(s,primary,undefined,true),[]);
 s.modelRouting.failover={enabled:false,modelIds:[],timeoutSeconds:30,platformProducts:true};
 assert.ok(textFallbacks(s,primary,undefined,true).length);
 Object.assign(s.models[2],{tasks:['image-generation'],outputs:['image'],mediaBilling:{scope:'external',protocol:'gateway',endpoint:'https://example.com/media',rates:{'image-generation':'2'}}});
 assert.equal(mediaRouteModel(s,'image-generation').id,s.models[2].id);
 const admin=activeUser(s,'A001');assert.notEqual(saveRouting(s,admin,s.modelRouting),s);
});
test('需要积分费率的调用自动跳过未定价模型',()=>{
 const s=fixture(),u=activeUser(s,'S001');
 delete s.models[0].pointRates;
 assert.equal(resolveModelRoute(s,u,'通用对话',undefined,true).modelId,s.models[1].id);
});
test('没有推理模型时明确标记普通模型回退',()=>{
 const s=fixture();s.models[1].features=[];
 const decision=smartDecision(s,undefined,{text:'请推导公式',hasImage:false},{automatic:true});
 assert.equal(decision.fallbackToGeneral,true);assert.equal(decision.modelId,s.models[0].id);
});

test('首次使用自动选模，已有手动配置保持原样',()=>{
 const s=fixture();delete s.modelRouting;
 assert.equal(automaticRoutingEnabled(s),true);
 assert.equal(routingFor(s).automaticRouting,true);
 assert.equal(resolveModelRoute(s,activeUser(s,'S001'),'通用对话').modelId,s.models[0].id);
 s.modelRouting={...emptyRouting(),defaultModelId:s.models[2].id};
 assert.equal(automaticRoutingEnabled(s),false);
 assert.equal(resolveModelRoute(s,activeUser(s,'S001'),'通用对话').modelId,s.models[2].id);
});

test('媒体自动与手动路由均跳过当前角色无权使用的模型',()=>{
 const s=fixture();
 for(const [i,m] of s.models.slice(0,2).entries())Object.assign(m,{
  tasks:['image-generation'],outputs:['image'],
  mediaBilling:{scope:'external',protocol:'gateway',endpoint:'https://example.com/media',
   roles:[i?'学生端':'教师端'],rates:{'image-generation':String(i+1)}}
 });
 assert.equal(mediaRouteModel(s,'image-generation','学生端').id,s.models[1].id);
 s.modelRouting.automaticRouting=false;
 s.modelRouting.capabilityRoutes={'image-generation':[s.models[0].id,s.models[1].id]};
 assert.equal(mediaRouteModel(s,'image-generation','学生端').id,s.models[1].id);
});
