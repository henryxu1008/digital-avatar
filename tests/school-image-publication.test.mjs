import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {inSchoolRequest} from '../server/school-request.mjs';
import {env as base,memory} from './managed-skill-fixture.mjs';

test('image permission requires one versioned catalog, bound workspace credential, explicit role and image route',async()=>{
 const env={...base,SCHOOL_OIDC_ISSUER:'https://school.invalid'},store=memory(),gateway=createSkillGateway({env,redis:store.db,fetcher:()=>assert.fail('no provider dispatch')});
 const actor=(sub,role)=>({iss:env.SKILL_SESSION_ISSUER,sub,role,exp:Date.now()/1000+300,permissions:role==='管理端'?['models:manage']:[]});
 const admin=actor('A','管理端'),teacher=actor('T','教师端'),student=actor('S','学生端');
 const post=(a,body)=>inSchoolRequest(env,a,()=>gateway({method:'POST',body,headers:{origin:env.SKILL_ALLOWED_ORIGIN}}));
 const provider='阿里云百炼（北京）',name='qwen-image-3.0',id=78,task='image-generation',roles=['教师端'];
 const endpoint='https://dashscope.aliyuncs.com/compatible-mode/v1';
 const save=key=>post(admin,{action:'provider-save',owner:admin.sub,provider,apiKey:key,workspace:'testworkspace'});
 const editor={id,name,provider,enabled:true,inputs:['text'],outputs:['image'],tasks:[task],
  mediaBilling:{scope:'external',protocol:'openai-image',endpoint,roles,rates:{[task]:'3.25'}}};
 const image={id,name,provider,task,rate:'3.25',roles};
 const command=(revision,images,ed)=>({action:'platform-model-sync',expectedRevision:revision,requestId:randomUUID(),models:[],imageModels:images,editor:ed});
 const route=(rev,ids,restrictUsers=false)=>post(admin,{action:'platform-workspace-publish',expectedRevision:rev,requestId:randomUUID(),
  routing:{scenes:{},localEndpoints:{},allowedUserIds:restrictUsers?[student.sub]:[],restrictUsers,sensitiveCourseIds:[],capabilityRoutes:{[task]:ids}}});
 assert.equal((await save('fixture-first')).status,200);
 for(const input of [command(0,[{...image,roles:[]}],[editor]),command(0,[{...image,roles:['学生端']}],[editor]),
  command(0,[{...image,endpoint:'http://invalid.example'}],[editor])])assert.equal((await post(admin,input)).status,400);
 const pub=command(0,[image],[editor]);
 assert.equal((await post(student,pub)).status,403);
 assert.equal((await post(admin,pub)).status,200);
 assert.equal((await post(admin,pub)).status,200); // original publication receipt
 assert.deepEqual(await gateway.conversation.imageModels(teacher),[]);
 assert.equal((await route(1,[id])).status,200);
 const models=await gateway.conversation.imageModels(teacher);
 assert.deepEqual(models,[{modelId:78,model:name,revision:1,imageRate:'3.25'}]);
 assert.deepEqual(await gateway.conversation.imageModels(student),[]);
 assert.equal((await post(admin,command(1,[],[]))).status,409);
 assert.equal((await post(admin,{action:'platform-model-sync',models:[],editor:[],expectedRevision:2,requestId:randomUUID()})).status,409);
 assert.equal((await post(teacher,{action:'managed-bailian-media',operation:'start'})).status,409);
 assert.equal((await post(teacher,{action:'knowledge-ocr',image:{}})).status,409);
 for(const material of [{input:{sources:[{id:'S1',text:'fixture excerpt'}]}},{image:{}}])
  assert.equal((await post(teacher,{action:'course-ai-knowledge-graph',...material})).status,409);
 assert.equal((await route(2,[id],true)).status,200);
 assert.deepEqual(await gateway.conversation.imageModels(teacher),[]);
 assert.equal((await route(3,[id])).status,200);
 assert.equal((await save('fixture-rotated')).status,200);
 assert.deepEqual(await gateway.conversation.imageModels(teacher),[]);
 assert.equal((await post(admin,command(4,[image],[editor]))).status,200);
 assert.equal((await gateway.conversation.imageModels(teacher))[0].revision,5);
 await gateway.close();
});
