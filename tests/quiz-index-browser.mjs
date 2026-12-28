import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {startDemoServer,openDemoPage} from './demo-vite.mjs';
import {legacySeedStore} from './legacy-demo-store.ts';
import {activeUser,STORE_KEY,SESSION_KEY} from '../src/identity.ts';
import {saveQuestion,submitQuiz} from '../src/course-quiz.ts';
import {createStudioTasks,startStudioTask,completeStudioTask} from '../src/studio-tasks.ts';
import {learningDB} from '../src/learning-database.ts';

const stamp=i=>new Date(Date.UTC(2025,0,1,12,i)).toISOString();
function fixture(){
 let s=legacySeedStore();
 const student=activeUser(s,'S001'),teacher=activeUser(s,'T001'),material=s.courses.find(c=>c.id===1).materials[0];
 Object.assign(s.personal.S001,{studioTasks:[],learningArtifacts:[],demoArtifactsSeeded:true});
 s=saveQuestion(s,teacher,1,{point:'历史作答',material,question:'哪项是正确答案？',options:['第一项','第二项'],correct:0,explanation:'课后解析',enabled:true});
 const q=s.quizQuestions.find(q=>q.point==='历史作答');
 s=submitQuiz(s,student,1,q.id,q.version,0,'trial');
 const a=s.quizAttempts[0];
 // Mix classic answers with the last two attempts in the upstream format.
 s.quizAttempts=Array.from({length:17},(_,i)=>({...a,id:'course-'+i,selected:i%2,createdAt:stamp(i),explanation:'第 '+i+' 次作答解析'}));
 const multi={...q,id:'multi',question:'上游多选题',type:'多选题',selfTestEnabled:true,assignmentEnabled:false,correctAnswers:[0,1]};
 s.quizQuestions.push(multi);
 for(const i of [15,16])Object.assign(s.quizAttempts[i],{question:multi.question,questionId:multi.id,type:multi.type,selected:-1,
  correctAnswers:multi.correctAnswers,submittedAnswer:i===15?'[1]':'[0,1]',isCorrect:i===16});
 s.quizAttempts.push({...a,studentId:'S002',id:'other',createdAt:stamp(45),point:'其他账号的答案'},
  {...a,courseId:2,id:'other-course',createdAt:stamp(44),point:'另一课程的答案'});
 for(const name of ['旧产物','本次练习']){
  s=createStudioTasks(s,student,{courseId:1,kinds:['自测题'],materials:[material],mode:'课后复习',goal:name,difficulty:'基础',batchId:name});
  const task=s.personal.S001.studioTasks[0];
  s=startStudioTask(s,student,task.id);
  const quiz=['第一题','第二题'].map(question=>({question,answer:'甲',options:['甲','乙'],source:material,label:'第 1 页'}));
  s=completeStudioTask(s,student,task.id,{kind:'自测题',cards:[{heading:'复习',text:'原文',source:material,label:'第 1 页'}],quiz});
  const artifact=s.personal.S001.learningArtifacts[0];
  const quizHistory=Array.from({length:name==='旧产物'?1:16},(_,i)=>({
   id:name+i,createdAt:stamp(name==='旧产物'?50:i),
   answers:i===0?{1:'乙'}:{0:'甲',1:i%2?'甲':'乙'}
  }));
  artifact.studyProgress={quizHistory,answers:quizHistory.at(-1).answers,mastered:[],updatedAt:quizHistory.at(-1).createdAt};
 }
 return s;
}

const btn=(scope,name)=>scope.getByRole('button',{name,exact:true});
async function lastPage(panel,total){
 await panel.getByRole('button',{name:'答题历史 ('+total+')',exact:true}).click();
 await panel.getByText('1 / 2',{exact:true}).waitFor();
 assert.equal(await panel.locator('li').count(),15);
 assert.ok(await btn(panel,'上一页').isDisabled());
 await btn(panel,'下一页').click();
 await panel.getByText('2 / 2',{exact:true}).waitFor();
 assert.equal(await panel.locator('li').count(),total-15);
 assert.ok(await btn(panel,'下一页').isDisabled());
 const oldest=panel.locator('li').last();
 await oldest.locator('summary').click();
 return oldest;
}

const server=await startDemoServer('quiz-index'),{origin}=server;
let browser;
try{
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 const page=await browser.newPage({viewport:{width:1440,height:950}}),errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/*',route=>{
  const url=new URL(route.request().url());
  return url.origin===origin&&!url.pathname.startsWith('/api/')?route.continue():route.abort();
 });
 await page.addInitScript(key=>sessionStorage.setItem(key,'S001'),SESSION_KEY);
 const open=btn(page,'Studio 创作');
 await openDemoPage(page,origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('AI学习工作台'),open,{key:STORE_KEY,store:fixture()});
 // Simulate a pre-upgrade index that folded both attempts into one invalid bucket.
 const projection=async corrupt=>page.evaluate(async({db,key,corrupt})=>{
  const space=JSON.parse(localStorage.getItem(key)).__learning.space;
  const promise=req=>new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)});
  const database=await promise(indexedDB.open(db));
  try{
   const tx=database.transaction('records',corrupt?'readwrite':'readonly'),table=tx.objectStore('records');
   const ref=[space,'quizzes:["S001"]'],cell=await promise(table.get(ref)),index=cell.value;
   const entries=Object.entries(index.groups).filter(([,g])=>g.latest.questionId==='multi');
   if(corrupt){
    delete index.format;
    for(const [k] of entries)delete index.groups[k];
    index.groups.previous=entries.find(([,g])=>g.latest.isCorrect)[1];
    index.groups.previous.counts.count=2;
    await promise(table.put(cell,ref));
   }
   return entries.map(([,g])=>g.latest.isCorrect).sort();
  }finally{database.close()}
 },{db:learningDB,key:STORE_KEY,corrupt});
 assert.deepEqual(await projection(true),[false,true]);
 // Reopen a migrated store. Count only chronological history reads, not the
 // compact progress or course indexes.
 await page.addInitScript(db=>{
  window.reads=[];window.jumps=[];window.quizRows=[];
  const advance=IDBCursor.prototype.advance;
  IDBCursor.prototype.advance=function(offset){
   if(this.source.transaction?.db.name===db&&Array.isArray(this.key)&&this.key[1]===1)jumps.push([this.key[2],offset]);
   return advance.call(this,offset);
  };
  const original=IDBObjectStore.prototype.getAll;
  IDBObjectStore.prototype.getAll=function(...args){
   const req=original.apply(this,args);
   if(this.transaction.db.name===db)req.addEventListener('success',()=>{
    for(const e of req.result){
     if(e.kind==='quiz'||e.kind==='studio')reads.push([e.kind,e.data.id]);
     if(e.kind==='quiz')quizRows.push(e.data);
    }
   });
   return req;
  };
 },learningDB);
 await page.reload({waitUntil:'domcontentloaded'});
 await open.click();
 assert.deepEqual(await projection(false),[false,true]);
 await btn(page.locator('.studio-task-row').first(),'查看').click();
 const dialog=page.getByRole('dialog',{name:'学习产物详情'});
 await dialog.locator('.quiz-history').waitFor();
 assert.deepEqual(await page.evaluate(()=>reads),[]);
 const partial=await lastPage(dialog.locator('.quiz-history'),16);
 await partial.getByText('第二题',{exact:true}).waitFor();
 assert.equal(await partial.getByText('第一题',{exact:true}).count(),0);
 assert.match(await partial.innerText(),/我的答案\s*乙/);
 const runs=await page.evaluate(()=>reads);
 assert.ok(runs.length&&runs.every(([kind,id])=>kind==='studio'&&id.startsWith('本次练习')));
 assert.deepEqual(await page.evaluate(()=>jumps),[['studio',15]]);
 await btn(dialog,'关闭产物').click();
 await btn(page.locator('.wb-studio-actions'),'自测题').click();
 await btn(page,'练习教师发布的自测题').click();
 const course=page.locator('.course-quiz .quiz-history');
 const oldest=await lastPage(course,17);
 await oldest.getByText('第 0 次作答解析',{exact:true}).waitFor();
 assert.match(await oldest.innerText(),/我的答案\s*第一项/);
 await btn(course,'上一页').click();
 await course.getByText('1 / 2',{exact:true}).waitFor();
 const recent=course.locator('li').first();
 await recent.locator('summary').click();
 await recent.getByText('第 16 次作答解析',{exact:true}).waitFor();
 assert.match(await recent.innerText(),/我的答案\s*第一项、第二项/);
 assert.match(await recent.innerText(),/正确答案\s*第一项、第二项/);
 const ids=await page.evaluate(()=>reads.filter(([kind])=>kind==='quiz').map(([,id])=>id));
 assert.ok(ids.length&&ids.every(id=>id.startsWith('course-')),JSON.stringify(ids));
 await page.locator('.quiz-question-list').getByText('上游多选题').click();
 await page.locator('.quiz-question-body').getByRole('checkbox',{name:'第一项'}).check();
 await page.locator('.quiz-question-body').getByRole('checkbox',{name:'第二项'}).check();
 await btn(page.locator('.quiz-question-body'),'提交答案').click();
 await page.locator('.quiz-question-body').getByText('回答正确',{exact:true}).waitFor();
 // The open history updates after the new submission. Validate both the
 // original page and its replacement, including the actual scoped new row.
 await course.getByRole('button',{name:/答题历史.*18/}).waitFor();
 await course.locator('li').first().getByText('课后解析',{exact:true}).waitFor({state:'attached'});
 const rows=await page.evaluate(()=>quizRows);
 assert.ok(rows.every(row=>row.studentId==='S001'&&row.courseId===1));
 const added=rows.filter(row=>!row.id.startsWith('course-'));
 assert.equal(new Set(added.map(row=>row.id)).size,1);
 assert.ok(added.every(row=>row.questionId==='multi'&&row.isCorrect&&row.submittedAnswer==='[0,1]'));
 assert.deepEqual(await page.evaluate(()=>jumps),[['studio',15],['quiz',15]]);
 assert.deepEqual(errors,[]);
 console.log('Course and Studio history pagination, partial retries and scoped detail reads passed');
}finally{await browser?.close();await server.close()}
