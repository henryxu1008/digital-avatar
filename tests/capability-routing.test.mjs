import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser} from '../src/identity.ts';
import {capabilityCandidates,capabilityRouteIssues,mediaRouteModel} from '../src/capability-routing.ts';
import {emptyRouting,saveRouting,previewConversationRoute,pruneRoutingReferences} from '../src/model-routing.ts';
import {modelReferences,removeModel} from '../src/model-deletion.ts';
import {mediaSpendIssue} from '../src/media-billing.ts';

function fixture(){
 const s=seedStore();
 Object.assign(s.models[0],{enabled:true,name:'vision',connection:{kind:'cloud-compatible',endpoint:'https://example.com/v1'},inputs:['text','image'],outputs:['text'],tasks:['chat']});
 Object.assign(s.models[1],{enabled:true,name:'local-vision',connection:{kind:'ollama',endpoint:'http://localhost:11434'},inputs:['text','image'],outputs:['text'],tasks:['chat']});
 for(const m of s.models.slice(2,4))Object.assign(m,{enabled:true,inputs:['text'],outputs:['image'],tasks:['image-generation'],mediaBilling:{scope:'external',protocol:'gateway',endpoint:'https://example.com/media',rates:{'image-generation':'2'}}});
 return s;
}
test('能力路由按顺序筛选配置并限制敏感课程使用本地模型',()=>{
 const s=fixture(),[vision,local,image,backup]=s.models;
 const routes={vision:[vision.id,local.id],'image-generation':[image.id,backup.id]};
 assert.deepEqual(capabilityRouteIssues(s,routes),[]);
 assert.deepEqual(capabilityCandidates(s,routes,'vision',true).map(m=>m.id),[local.id]);
 s.modelRouting={...emptyRouting(),capabilityRoutes:routes,sensitiveCourseIds:[1]};
 assert.equal(mediaRouteModel(s,'image-generation')?.id,image.id);
 image.enabled=false;
 assert.equal(mediaRouteModel(s,'image-generation')?.id,backup.id);
 assert.ok(capabilityRouteIssues(s,routes).length);
 assert.deepEqual(pruneRoutingReferences(s,s.modelRouting).capabilityRoutes['image-generation'],[backup.id]);
 const student=activeUser(s,'S001');
 assert.equal(previewConversationRoute(s,student,'课堂答疑',{text:'看图',hasImage:true},1).modelId,local.id);
});
test('能力引用受删除保护，错误配置不能保存，白名单限制媒体调用',()=>{
 const s=fixture(),admin=activeUser(s,'A001'),image=s.models[2];
 const config={...emptyRouting(),capabilityRoutes:{vision:[s.models[0].id],'image-generation':[image.id]}};
 const next=saveRouting(s,admin,config);
 assert.notEqual(next,s);assert.ok(modelReferences(next,image.id).some(r=>r.includes('图片生成')));
 assert.equal(removeModel(next,admin,image.id),next);
 assert.equal(saveRouting(s,admin,{...config,capabilityRoutes:{vision:[image.id]}}),s);
 next.modelRouting={...next.modelRouting,restrictUsers:true,allowedUserIds:['T001']};
 assert.match(mediaSpendIssue(next,'S001',image,'image-generation',1,'生成图片'),/白名单/);
});
