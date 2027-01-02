import {readPersistedStore,seedPersistedStore} from './persisted-store.mjs';
import {waitForProject} from './project-ready.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium} from 'playwright';
import {legacySeedStore} from './legacy-demo-store.ts';
import {
 STORE_KEY,SESSION_KEY,activeUser,sendStudyIntervention,completeStudyIntervention,
 unlinkCourseTeachingPlan,saveCourseTeachingPlans,
} from '../src/identity.ts';

test('a course unlinked in another tab cannot receive an open draft or follow-up, and history survives relinking',async t=>{
 const origin='http://127.0.0.1:4816';
 const server=await createServer({cacheDir:'node_modules/.vite-study-course-scope',logLevel:'error',
  server:{host:'127.0.0.1',port:4816,strictPort:true,hmr:false}});
 t.after(()=>server.close());
 await server.listen();
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 t.after(()=>browser.close());
 const context=await browser.newContext();
 await context.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.origin!==origin||url.pathname.startsWith('/api/'))return route.abort();
  if(url.pathname==='/second-tab')return route.fulfill({contentType:'text/html',body:'<title>Second tab</title>'});
  return route.continue();
 });
 const page=await context.newPage(),other=await context.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 other.on('pageerror',e=>errors.push(e.message));
 const reactModules={};
 page.on('request',req=>{
  const u=new URL(req.url()),file=u.pathname.split('/').at(-1);
  if(u.origin===origin&&(file==='react.js'||file==='react-dom_client.js'))reactModules[file]=u.href;
 });
 page.setDefaultTimeout(15000);
 page.setDefaultNavigationTimeout(90000);
 let s=legacySeedStore();
 const teacher=activeUser(s,'T001'),student=activeUser(s,'S001');
 s=sendStudyIntervention(s,teacher,{courseId:1,studentId:student.id,kind:'复习资料',message:'历史干预内容'});
 s=completeStudyIntervention(s,student,s.studyInterventions[0].id,'历史反馈内容');
 await page.addInitScript(({key,session,s})=>{
  if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify(s));
  sessionStorage.setItem(session,'T001');
 },{key:STORE_KEY,session:SESSION_KEY,s});
 await other.goto(origin+'/second-tab');
 const read=()=>readPersistedStore(other);
 const save=state=>seedPersistedStore(other,state);
 const go=async pageName=>{
  await page.goto(origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent(pageName));
  await waitForProject(page,90000);
 };
 await go('学情分析');
 await page.getByRole('button',{name:'班级学习情况',exact:true}).click();
 await page.getByRole('button',{name:'班级明细',exact:true}).first().click();
 await page.getByRole('button',{name:/发起全班教学干预/}).click();
 const compose=page.getByRole('dialog',{name:'发起教学干预'});
 await compose.getByLabel('学习建议').fill('解绑时仍在编写的建议');
 assert.equal(await compose.getByLabel('授课班级').inputValue(),'1');
 await save(unlinkCourseTeachingPlan(await read(),teacher,1));
 await page.getByText('课程已解除关联，仅可查看历史干预。').waitFor();
 await compose.waitFor({state:'hidden'});
 const start=page.getByRole('button',{name:/发起干预/});
 assert.equal(await start.isDisabled(),true);
 const follow=page.getByRole('button',{name:'继续定向答疑'});
 assert.equal(await follow.isDisabled(),true);
 assert.equal((await read()).studyInterventions.length,1);

 await page.getByRole('button',{name:/返回学情分析/}).click();
 await page.getByRole('heading',{name:'班级学情概览'}).waitFor();
 const scopedCourses=page.getByRole('combobox',{name:'选择课程',exact:true});
 assert.equal(await scopedCourses.getByRole('option',{name:/人工智能导论/}).count(),0);
 assert.ok(await scopedCourses.getByRole('option',{name:/大模型应用开发/}).count()>0,'other authorized courses remain selectable');
 await go('教学干预');
 await page.getByText('历史干预内容',{exact:true}).waitFor();
 await start.click();
 assert.equal(await compose.getByLabel('课程',{exact:true}).getByRole('option',{name:/人工智能导论/}).count(),0);
 await compose.getByRole('button',{name:'取消'}).click();
 const scopeFilter=page.getByRole('combobox',{name:'按课程筛选干预记录'});
 await scopeFilter.selectOption(await scopeFilter.getByRole('option',{name:/人工智能导论/}).getAttribute('value'));
 await page.getByText('历史干预内容',{exact:true}).waitFor();
 assert.equal(await start.isDisabled(),true);
 // Relinking changes the group identity. Two legitimate records with the same course/group name
 // but a different term or class must not enter a view that was scoped to this one class.
 let relinked=saveCourseTeachingPlans(await read(),teacher,1,[{classId:'C01',start:'',end:''}]);
 const base=relinked.courses.find(c=>c.id===1);
 relinked={...relinked,classes:[...relinked.classes,{...relinked.classes.find(c=>c.id===base.classId),id:'scope-peer-class',name:'对照班'}],
  courses:[...relinked.courses,{...base,id:901,semester:'对照学期'},{...base,id:902,classId:'scope-peer-class'}]};
 const controls=['另一学期的建议','另一个班的建议'];
 for(const [index,message] of controls.entries())relinked=sendStudyIntervention(relinked,teacher,{courseId:901+index,studentId:student.id,kind:'复习资料',message});
 assert.equal(relinked.studyInterventions.length,3);
 await save(relinked);
 await page.getByText('课程已解除关联，仅可查看历史干预。').waitFor({state:'hidden'});
 assert.equal(await compose.count(),0);
 await page.getByText('历史干预内容',{exact:true}).waitFor();
 await page.getByText('历史反馈内容',{exact:true}).waitFor();
 for(const message of controls)assert.equal(await page.getByText(message,{exact:true}).count(),0);
 await follow.click();
 assert.equal(await compose.getByLabel('学习建议').inputValue(),'');
 await compose.getByLabel('学习建议').fill('重新关联后的答疑');
 await compose.getByRole('button',{name:'发布'}).click();
 await compose.waitFor({state:'hidden'});
 await page.getByText('重新关联后的答疑',{exact:true}).waitFor();
 const saved=await read();
 assert.equal(saved.studyInterventions.length,4);
 assert.equal(saved.studyInterventions.filter(t=>t.courseId===1).length,2);
 assert.equal(saved.studyInterventions[0].parentId,s.studyInterventions[0].id);
 // A write just before confirmation may be ahead of the StorageEvent.
 // Do not close the form or report a publication against the stale roster.
 await start.click();
 await compose.getByLabel('学习建议').fill('提交瞬间解除关联');
 const detached=unlinkCourseTeachingPlan(saved,teacher,1);
 await page.evaluate(({key,raw})=>localStorage.setItem(key,raw),{key:STORE_KEY,raw:JSON.stringify(detached)});
 page.once('dialog',dialog=>dialog.accept());
 await compose.getByRole('button',{name:'发布'}).click();
 await page.getByRole('alert').filter({hasText:'其他标签页'}).waitFor();
 assert.equal(await compose.isVisible(),true);
 assert.deepEqual((await read()).studyInterventions,saved.studyInterventions);
 assert.equal((await read()).courses.find(c=>c.id===1).courseGroupId,undefined);
 // A stale link to a course revoked before first mount must not open all other classes.
 // Mount the real screen with that navigation input and an already-updated roster.
 const revoked={...saved,courses:saved.courses.filter(c=>c.id!==1)};
 assert.ok(reactModules['react.js']&&reactModules['react-dom_client.js']);
 await other.evaluate(async ({modules,store,teacher})=>{
  const React=(await import(modules['react.js'])).default;
  const {createRoot}=(await import(modules['react-dom_client.js'])).default;
  const {StudyFeedback}=await import('/src/study-feedback.tsx');
  createRoot(document.body.appendChild(document.createElement('main'))).render(React.createElement(StudyFeedback,{
   store,user:teacher,initialCourse:1,teacherMode:'intervention',onReview:()=>{},notify:()=>{},
   saveStore:()=>{throw Error('a stale course link must not write')}
  }));
 },{modules:reactModules,store:revoked,teacher});
 const initialFilter=other.getByRole('combobox',{name:'按课程筛选干预记录'}),initialStart=other.getByRole('button',{name:/发起干预/});
 await initialFilter.waitFor();
 assert.equal(await initialFilter.inputValue(),'');
 assert.equal(await initialStart.isDisabled(),true);
 for(const message of controls)assert.equal(await other.getByText(message,{exact:true}).count(),0);
 // The data and user's other permissions still exist: only an explicit selection may widen the view.
 await initialFilter.selectOption('全部');
 assert.equal(await initialStart.isEnabled(),true);
 for(const message of controls)await other.getByText(message,{exact:true}).waitFor();
 assert.deepEqual(errors,[]);
});
