import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {courseUsageUnits} from '../shared/studio-batch.mjs';
import {tokenUsageUnits,matchesTokenReceipt,quoteTokenPoints} from '../shared/token-points.mjs';
import {activeUser,seedStore} from '../src/identity.ts';
import {serviceCost} from '../src/service-policy.ts';
import {teachingQuote} from '../src/teaching-quote.ts';
import {commitTeachingTurn} from '../src/teaching-intelligence.ts';
import {createStudioTasks,startStudioTask,studioTasksFor} from '../src/studio-tasks.ts';
import {runningTask,setStudioRun,saveStudioItem} from '../src/studio-batch-state.ts';
import {legacySeedStore} from './legacy-demo-store.ts';
import {env,token,memory} from './managed-skill-fixture.mjs';

const rates={inputRate:'0.015',outputRate:'0.015'};
const usage={inputTokens:100,outputTokens:90,model:'fixture'};

test('point quotes and settlement round combined decimal rates once, including a half-unit tie',()=>{
 assert.equal(courseUsageUnits(rates,100,90),29);
 assert.equal(serviceCost(rates,100,90),0.0029);
 assert.equal(teachingQuote([{content:'x'.repeat(58)}],rates),0.0662);
 assert.equal(tokenUsageUnits({inputRate:'0.0015',outputRate:'0.0015'},100,100),3);
 assert.equal(tokenUsageUnits({inputRate:'0.0001',outputRate:'9999.9999'},1,0),1);
 assert.equal(tokenUsageUnits({inputRate:'0.0001',outputRate:'9999.9999'},1,0,0),0);
 assert.equal(serviceCost(rates,0,0),0);
 assert.equal(tokenUsageUnits({inputRate:'0001.0125',outputRate:'0.0001'},4,0),41);
 assert.throws(()=>tokenUsageUnits(rates,-1,2),RangeError);
 assert.throws(()=>tokenUsageUnits({...rates,inputRate:'0.00125'},1,1),RangeError);
 assert.throws(()=>tokenUsageUnits({...rates,inputRate:'9999'},Number.MAX_SAFE_INTEGER,0),RangeError);
 assert.equal(quoteTokenPoints({...rates,inputRate:'9999'},Number.MAX_SAFE_INTEGER,0),undefined);
 assert.equal(matchesTokenReceipt(rates,100,90,0.0028),true);
 assert.equal(matchesTokenReceipt(rates,100,90,0.0029),true);
 assert.equal(matchesTokenReceipt(rates,100,90,0.003),false);
 assert.equal(matchesTokenReceipt(rates,100,100,0.0029),false);
});

test('gateway charges exactly 29 units, replays once and never recalculates an older 28-unit receipt',async t=>{
 const {db,data}=memory(),wallet='wallet:units:S001';
 data.set(wallet,'1000000');
 data.set('course-ai:config:9',JSON.stringify({...rates,kind:'local-compatible',model:'fixture',
  endpoint:'http://127.0.0.1:9999/v1',revision:1,enabled:true}));
 let calls=0;
 const gateway=createSkillGateway({env,redis:db,fetcher:async()=>{
  calls++;
  return Response.json({choices:[{message:{content:JSON.stringify({answer:'限制轮次。',citations:['D1'],insufficient:false})}}],
   usage:{prompt_tokens:100,completion_tokens:90}});
 }});
 t.after(()=>gateway.close());
 const body={id:randomUUID(),action:'course-ai-chat',courseId:1,modelId:9,revision:1,
  input:JSON.stringify({question:'什么是早停？',sources:[{id:'D1',text:'限制训练轮次。'}]})};
 const ask=()=>gateway({method:'POST',headers:{authorization:'Bearer '+token('学生端','S001',[],[1])},body});
 const result=await ask();
 assert.equal(result.status,200);
 assert.equal(result.body.points,0.0029);
 assert.deepEqual((await ask()).body,result.body);
 assert.equal(data.get(wallet),'999971');
 const [entry]=await db(['LRANGE','skill:usage:S001',0,0]);
 assert.equal(JSON.parse(entry).units,29);
 const key='course-ai:receipt:S001:'+body.id;
 data.set(key,JSON.stringify({...JSON.parse(data.get(key)),points:0.0028}));
 assert.equal((await ask()).body.points,0.0028);
 assert.equal(calls,1);
 assert.equal(data.get(wallet),'999971');
 assert.equal(await db(['LLEN','skill:usage:S001']),1);
});

test('restored Studio and teaching receipts retain the exact original debit and reject other amounts',()=>{
 let store=legacySeedStore();
 const user=activeUser(store,'S001'),source=store.courses.find(c=>c.id===1).materials[0];
 store=createStudioTasks(store,user,{courseId:1,materials:[source],kinds:['记忆闪卡'],cardCount:1,
  mode:'课前预习',goal:'',difficulty:'基础',batchId:'studio-rounding-test'});
 const {id}=studioTasksFor(store,user)[0];
 store=startStudioTask(store,user,id);
 const run={...rates,backend:'gateway',modelId:9,model:'fixture',revision:1,digest:'1'.repeat(64),createdAt:Date.now(),events:[]};
 store=setStudioRun(store,user,runningTask(store,user,id,1),run);
 const save=points=>saveStudioItem(store,user,runningTask(store,user,id,1),id+'-step-1',
  {heading:'问题',text:'答案',source,label:'第一节',evidence:'示例依据'},{...rates,...usage,points},run,true);
 const school=seedStore(),teacher=activeUser(school,'T001'),model=school.models[0];
 Object.assign(model,{enabled:true,name:'fixture',connection:{kind:'cloud-compatible',endpoint:'https://example.com/v1'},pointRates:rates});
 school.modelRouting={scenes:{},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false,courseModels:{1:model.id}};
 const settle=points=>commitTeachingTurn(school,teacher,{id:'manual-rounding-test',courseId:1,mode:'学情分析',studyInsightKind:'manual',
  question:'如何复习？',hits:[],modelId:model.id,modelFingerprint:JSON.stringify(model),
  result:{...usage,text:'{"answer":"分组练习。","sources":[]}',points}},{remoteAccountCredits:true});
 for(const points of [0.0028,0.0029]){
  assert.equal(save(points).tokenUsage[0].points,points);
  assert.equal(settle(points).teachingUsage[0].points,points);
 }
 assert.throws(()=>save(0.0027),/费率/);
 assert.equal(settle(0.0027),school);
});
