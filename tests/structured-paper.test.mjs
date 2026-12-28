import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {bankQuestionSchema,quizTypes,assignmentTypes} from '../shared/question-types.ts';
import {buildPaper,formatItemAnswer,studentAssignmentItem,validItemAnswer} from '../shared/assignment-rules.ts';
import {checkedGrade} from '../src/remote-teaching/grading.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {teachingSnapshot} from './teaching-fixture.ts';
import {teachingTestServer} from './teaching-test-server.mjs';

const bank=quizTypes.map((type,i)=>({
 id:'new-'+i,type,version:1,enabled:true,assignmentEnabled:true,selfTestEnabled:false,
 question:'题目 '+type,point:'验证',explanation:'私有解析',
 ...({
  单选题:{options:['蓝','红'],correct:1},
  多选题:{options:['甲','乙','丙'],correct:0,correctAnswers:[0,2]},
  判断题:{options:['正确','错误'],correct:0},
  填空题:{blankAnswers:[['夏','别名仅教师可见'],['冬']]},
  排序题:{options:['甲','丙','乙'],correctAnswers:[0,2,1]},
  连线题:{matchingLeft:['天','海'],matchingRight:['水','云'],correctAnswers:[1,0]},
  计算题:{answer:'1.25',tolerance:0.02},
  材料分析题:{answer:'论点',material:'第一章.pdf',materialText:'固定正文'},
 }[type]??{answer:'评分要点'}),
}));
const fromBank=q=>({max:9,question:'伪造题面',referenceAnswer:'伪造答案',sourceQuestion:{id:q.id,version:q.version}});
const questions=[...bank.map(fromBank),{question:'补充说明',type:'其他',max:1}];
const target=({id:courseId,rosterVersion,bankVersion})=>({courseId,rosterVersion,bankVersion});
const roster=(n,patch=()=>{})=>{
 const data=teachingSnapshot(n);
 for(const c of data.courses)c.questions.push(...structuredClone(bank));
 patch(data.courses);
 return data;
};
const answerFor=q=>({
 单选题:'蓝',多选题:'["丙","甲"]',判断题:'错误',填空题:'["夏","冬"]',
 排序题:'["丙","乙","甲"]',连线题:'["云","水"]',计算题:'5 ÷ 4 = 1.25',
}[q.type]??'提交原文');
const hidden=item=>{
 for(const k of ['blankAnswers','correct','correctAnswers','answerKey','tolerance','referenceAnswer','explanation','awarded','comment','releaseAnswer'])
  assert.equal(k in item,false,k+' should be private');
};

test('the bank contract and answer shapes reject ambiguous values and tolerate upstream placeholders',()=>{
 assert.equal(assignmentTypes.length,12);
 const draft=[{question:'旧草稿',max:100,type:'单选题',options:['甲','乙','  ']}];
 assert.deepEqual(buildPaper(draft,[],()=>{},randomUUID)[0].options,['甲','乙']);
 assert.equal(buildPaper(draft,[],()=>{},randomUUID,2),undefined);
 for(const q of bank)assert.equal(bankQuestionSchema.safeParse(q).success,true,q.type);
 const typed=type=>bank.find(q=>q.type===type);
 for(const [type,fields] of [
  ['多选题',{correctAnswers:[0,0]}],['判断题',{options:['对','错']}],['排序题',{correctAnswers:[1,2]}],
  ['连线题',{correctAnswers:[1,1]}],['填空题',{blankCount:1}],['简答题',{selfTestEnabled:true}],
  ['材料分析题',{materialText:undefined}],['其他',{}],['计算题',{tolerance:-1}],['计算题',{answer:'Infinity'}],['计算题',{answer:'1,25'}],
 ])assert.equal(bankQuestionSchema.safeParse({...typed(type),type,...fields}).success,false,type);
 const clean=bankQuestionSchema.parse({...typed('论述题'),correct:0,options:[],matchingLeft:[],matchingRight:[],correctAnswers:[]});
 assert.equal(Object.hasOwn(clean,'correct'),false);
 const single={...typed('填空题'),blankAnswers:undefined,answer:'春\n春季'};
 const [paper]=buildPaper([{...fromBank(single),max:100}],[],()=>({...single,definition:single}),randomUUID,2);
 assert.equal(paper.blankCount,1);
 assert.deepEqual(paper.blankAnswers,[['春','春季']]);
 assert.ok(validItemAnswer(paper,'["春季"]'));
 assert.equal(validItemAnswer(paper,'["春","季"]'),false);
 for(const answer of ['[""]','["\\u0000"]','["\\ud800"]','[3]','[null]'])assert.equal(validItemAnswer(paper,answer),false);
 assert.equal(buildPaper([{type:'连线题',question:'连',max:100,matchingLeft:['a','b'],matchingRight:['c','c']}],[],()=>{},randomUUID,2),undefined);
 assert.equal(buildPaper([{type:'论述题',question:'论述',max:100}],[],()=>{},randomUUID),undefined);
 const projected=studentAssignmentItem({...paper,max:100,futurePrivateField:'hidden',releaseAnswer:true},true);
 for(const field of ['blankAnswers','futurePrivateField','maxUnits'])assert.equal(field in projected,false);
});

test('both sections receive one frozen 12-type assessment, with explicit formats and one confirmed grade path',async t=>{
 const {request,courseId,pool,otherCourseId,restart}=await teachingTestServer(t,{browser:false});
 const T='T001',S='S001',batch='/assignment-batches';
 async function call(who,path,body,status=200,key=randomUUID(),modern=true){
  const r=await request(who,path,{body,key,headers:modern?{'x-teaching-format':'2'}:{}});
  assert.equal(r.status,status,path+' '+JSON.stringify(r.data).slice(0,210));
  return r.data;
 }
 await replaceRoster(pool,roster(2));
 const {courses}=await call(T,'/me');
 assert.ok(courses.every(c=>c.questions.length===12&&c.questions.filter(q=>q.type).length===11));
 assert.deepEqual((await call(T,'/me',undefined,200,undefined,false)).courses[0].questions.map(q=>q.id),['q1']);
 assert.deepEqual((await call(S,'/me')).courses[0].questions,[]);
 const body={targets:courses.map(target),paperVersion:2,kind:'测验',questions,title:'跨班综合测验'};
 await call(T,batch,{...body,paperVersion:1},400);
 await call(T,batch,{...body,kind:'作业',paperVersion:undefined},409);
 await call(T,batch,{...body,questions:[{...fromBank({id:'p1',version:1}),max:100}]},409);
 const key=randomUUID(),receipt=await call(T,batch,body,200,key);
 assert.equal(receipt.targets.length,2);
 assert.deepEqual(await call(T,batch,body,200,key),receipt);
 const list='/courses/'+courseId+'/works';
 const {items:[row]}=await call(S,list);
 assert.equal(row.kind,'测验');
 const path='/works/'+row.id;
 await call(S,path,undefined,409,undefined,false);
 assert.equal((await call(S,path+'?format=2',undefined,200,undefined,false)).paperVersion,2);
 const paper=await call(S,path),original=await call(T,path);
 const other=(await call('S003','/courses/'+otherCourseId+'/works')).items[0];
 const peer=await call('S003','/works/'+other.id);
 assert.notEqual(peer.assignmentId,paper.assignmentId);
 assert.deepEqual(peer.items.map(({id,...rest})=>rest),paper.items.map(({id,...rest})=>rest));
 assert.deepEqual(paper.items.map(q=>q.type),assignmentTypes);
 assert.doesNotMatch(JSON.stringify(original),/伪造/);
 const byType=(type,source=paper)=>source.items.find(q=>q.type===type);
 assert.equal(byType('材料分析题').materialText,'固定正文');
 assert.equal(byType('填空题').blankCount,2);
 assert.equal(byType('连线题',original).referenceAnswer,'天 → 云；海 → 水');
 assert.equal(byType('排序题',original).referenceAnswer,'甲 → 乙 → 丙');
 assert.equal(byType('计算题',original).tolerance,0.02);
 for(const q of paper.items)hidden(q);
 const answers=Object.fromEntries(paper.items.map(q=>[q.id,answerFor(q)]));
 const post={answers,expectedRevision:paper.revision,paperVersion:2};
 await call(S,path+'/submissions',{...post,paperVersion:undefined},409);
 for(const [type,bad] of [['排序题','["甲","乙"]'],['排序题','["甲","乙","乙"]'],['连线题','["云","云"]'],
  ['连线题','["云","风"]'],['填空题','夏、冬'],['填空题','["夏",""]'],['多选题','["丙","丙"]'],['单选题','1']]){
  await call(S,path+'/submissions',{...post,answers:{...answers,[byType(type).id]:bad}},400);
 }
 await replaceRoster(pool,roster(3,classes=>{
  for(const c of classes)for(const q of c.questions.filter(q=>q.type)){
   q.version++;q.enabled=false;q.question='新版题面';
  }
 }));
 await restart();
 assert.deepEqual(await call(S,path),paper);
 const submitKey=randomUUID(),submitted=await call(S,path+'/submissions',post,200,submitKey);
 assert.deepEqual(await call(S,path+'/submissions',post,200,submitKey),submitted);
 const current=await call(T,path);
 assert.equal(byType('多选题',current).answer,'["甲","丙"]');
 assert.equal(formatItemAnswer(byType('排序题'),byType('排序题',current).answer),'丙 → 乙 → 甲');
 const fields={总评:'已核对',得分1:'0',评语1:'请复习',公开4:'是'};
 current.items.forEach((q,i)=>{if(i)fields['得分'+(i+1)]=String(q.max)});
 const review=checkedGrade(current,fields);
 assert.equal(review.score,91);
 const gradeKey=randomUUID();
 await call('T002',path+'/grades',review.body,200,gradeKey);
 const waiting=await call(S,path);
 assert.equal(waiting.status,'待发布');
 for(const q of waiting.items)hidden(q);
 await call(T,path+'/publication',{expectedRevision:current.revision+1},409);
 for(const [actor,section] of [['S002',courseId],['S003',otherCourseId]]){
  const task=(await call(actor,'/courses/'+section+'/works')).items[0];
  const otherPaper=await call(actor,'/works/'+task.id);
  await call(actor,'/works/'+task.id+'/submissions',{paperVersion:2,expectedRevision:otherPaper.revision,
   answers:Object.fromEntries(otherPaper.items.map(q=>[q.id,answerFor(q)]))});
 }
 await call(T,path+'/publication',{expectedRevision:current.revision+1});
 const published=await call(S,path);
 assert.equal(published.score,91);
 assert.equal(byType('填空题',published).referenceAnswer,'夏；冬');
 assert.equal(byType('计算题',published).referenceAnswer,undefined);
 assert.doesNotMatch(JSON.stringify(published),/别名仅教师可见|tolerance|blankAnswers|correctAnswers|新版题面/);
 const stats=await call(T,'/courses/'+courseId+'/study');
 assert.equal(stats.quizAttempts,0);
 assert.equal(stats.average,91);
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM teaching.events WHERE command_kind=$1',['grade'])).rows[0].n,1);
});

test('different answer keys, materials or tolerances block the whole batch across classes',async t=>{
 const {pool,request}=await teachingTestServer(t,{browser:false});
 const headers={'x-teaching-format':'2'};
 const changed=roster(2,classes=>{
  const right=classes[1].questions;
  right.find(q=>q.type==='计算题').tolerance=0.03;
  right.find(q=>q.type==='材料分析题').materialText='同名材料，不同正文';
  right.find(q=>q.type==='连线题').correctAnswers=[0,1];
  right.find(q=>q.type==='填空题').blankAnswers[0].push('更多可接受答案');
 });
 await replaceRoster(pool,changed);
 const {courses}=(await request('T001','/me',{headers})).data;
 for(const type of ['计算题','连线题','填空题','材料分析题']){
  const q=bank.find(q=>q.type===type);
  const body={targets:courses.map(target),questions:[{...fromBank(q),max:100}],title:'内容有差异的跨班任务',paperVersion:2};
  const r=await request('T001','/assignment-batches',{headers,body});
  assert.equal(r.status,409);
  assert.match(r.data.error,/不一致/);
 }
 const practice=changed.courses[0].questions.find(q=>q.practice);
 const copy={question:' '+practice.question+' ',type:'单选题',options:[...practice.options].reverse(),max:100};
 const submitted=await request('T001','/assignment-batches',{body:{
  targets:courses.map(target),questions:[copy],title:'更换选项次序的练习题',paperVersion:2,
 }});
 assert.equal(submitted.status,409);
 assert.match(submitted.data.error,/用途冲突/);
 for(const table of ['works','assignments','batches','events','receipts']){
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM teaching.'+table)).rows[0].n,0,table);
 }
 const actual={...copy,question:'独立命题'};
 const applied=await request('T001','/assignment-batches',{body:{
  targets:courses.map(target),questions:[actual],title:'新题',paperVersion:2,
 }});
 assert.equal(applied.status,200);
 const next=structuredClone(changed);
 next.revision++;
 next.courses[1].questions.push({...practice,id:'reused',question:actual.question});
 await assert.rejects(replaceRoster(pool,next),e=>e.status===409&&e.message.includes('用途冲突'));
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM teaching.questions WHERE id='reused'")).rows[0].n,0);
});
