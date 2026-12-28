import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import getPort from 'get-port';
import {STORE_KEY,SESSION_KEY} from '../src/identity.ts';
import {legacySeedStore} from './legacy-demo-store.ts';

const host='127.0.0.1',port=await getPort({host}),origin='http://'+host+':'+port;
const server=await createServer({cacheDir:'node_modules/.vite-teaching-projection',logLevel:'error',server:{host,port,strictPort:true,hmr:false}});
let browser;
try{
 await server.listen();browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 for(const large of [false,true]){
  const ctx=await browser.newContext();
  await ctx.route('**/*',route=>{
   const url=new URL(route.request().url());
   if(url.origin!==origin||url.pathname.startsWith('/api/'))return route.abort();
   return url.pathname==='/fixture'?route.fulfill({contentType:'text/html',body:'<!doctype html>'}):route.continue();
  });
  const page=await ctx.newPage();
  await page.goto(origin+'/fixture');
  const result=await page.evaluate(async({seed,large,key,session})=>{
   const ids=await import('/src/identity.ts'),repo=await import('/src/local-persistence.ts'),
    notes=await import('/src/learning-notes.ts'),link=await import('/src/course-avatar-link.ts'),
    course=await import('/src/course-knowledge-reader.ts'),qa=await import('/src/student-ai-qa.ts'),
    graphs=await import('/src/avatar-graph-reader.ts'),directory=await import('/src/directory-state.ts'),
    refs=await import('/src/learning-summary.ts'),memory=await import('/src/memory-reader.ts');
   const teacher=ids.activeUser(seed,'T001'),target=seed.courses.find(c=>c.id===1),cls=seed.classes.find(c=>c.id===target.classId);
   target.courseGroupId='joint';
   seed.classes.push({...cls,id:'source-class',name:'来源班',studentIds:[]});
   seed.courses.push({...target,id:999,classId:'source-class'});
   if(large)for(let i=0;i<70;i++)seed.orgs.push({id:'extra-'+i,name:'额外组织'+i,parentId:'O00'});
   const p=seed.personal.T001,now='2026-12-28T00:00:00Z';
   seed.personal.S001.memorySettings={enabled:true,disabledAvatarIds:[],enabledCourseIds:[1]};
   seed.personal.S001.memories=[{id:'memory',scope:'分身级',courseId:1,title:'学习记忆',content:'需要复习边际效用',enabled:true,createdAt:now,updatedAt:now}];
   const entry=(id,content,extra={})=>({id,title:id,content,sourceType:'手工文本',sourceMaterials:[],enabled:true,createdAt:now,updatedAt:now,sections:[{label:'本节',text:content}],...extra});
   const base=(id,entries)=>({id,name:id,intro:'',createdAt:now,updatedAt:now,entries});
   p.avatars=[{id:991,name:'课程分身',intro:'',identity:'教师',style:'清晰',visibility:'仅自己',knowledgeIds:['mounted'],officialKnowledgeIds:['public']}];
   p.knowledgeBases=[base('mounted',[entry('visible','边际效用表示额外消费一单位商品产生的效用。'),entry('foreign','边际效用跨课程私有资料',{courseId:3}),entry('disabled','边际效用已停用',{enabled:false})]),base('private',[entry('private','边际效用未挂载私有资料')])];
   seed.officialKnowledge=[{...base('public',[{...entry('public-1','边际效用一般可随消费量增加而递减。'),updatedBy:'A001',hitCount:0}]),visibility:'公开使用',enabled:true,updatedBy:'A001'}];
   seed=link.linkCourseAvatar(seed,teacher,1,991);
   seed=notes.saveLearningNote(seed,teacher,{title:'课堂补充',content:'跨班公开补充',courseId:999,classIds:[cls.id,'source-class'],publishedForStudents:true,origin:'课程对话'});
   if(!seed.personal.T001.learningNotes?.some(n=>n.title==='课堂补充'))throw Error('fixture publication failed');
   sessionStorage.setItem(session,'T001');
   await repo.replaceProject(await repo.replacementBaseline(),seed);
   let s=repo.currentProject();
   const teacherSummary=s.personal.T001.knowledgeBases.find(b=>b.id==='mounted').entries.find(e=>e.id==='visible');
   const picks=graphs.avatarGraphSources(s,teacher,991).filter(b=>b.id==='personal:mounted').map(b=>({...b,entries:b.entries.filter(e=>e.id==='visible')}));
   const material=await graphs.readAvatarGraphSources(s,teacher,991,picks);
   const teacherRead=await course.readCourseKnowledge(s,teacher,1,'边际效用');
   const teacherHits=qa.studentAICandidates(teacherRead,teacher,1,'边际效用',[],link.activeCourseAvatar(teacherRead,1)).filter(x=>x.source.kind==='avatarKnowledge');
   const clean=course.finishCourseKnowledge(s,teacherRead,{...teacherRead,personal:{...teacherRead.personal,T001:{...teacherRead.personal.T001,points:42}}});
   if(clean.personal.T001.knowledgeBases!==s.personal.T001.knowledgeBases)throw Error('full bodies leaked into write');
   await repo.selectProjectAccount('S001');sessionStorage.setItem(session,'S001');
   s=repo.currentProject();const student=ids.activeUser(s,'S001');
   const mounted=s.personal.T001.knowledgeBases.flatMap(b=>b.entries.map(e=>e.id));
   const hydrated=await course.readCourseKnowledge(s,student,1,'边际效用');
   const memories=await memory.courseMemoryBodies(s,student,1);
   const hits=qa.studentAICandidates(hydrated,student,1,'边际效用',[],link.activeCourseAvatar(hydrated,1)).filter(x=>x.source.kind==='avatarKnowledge');
   const visible=notes.teacherPublishedNotesForStudent(s,student,1).filter(n=>n.title==='课堂补充').length,sourceExposed=s.classes.some(c=>c.id==='source-class');
   const partial=directory.directoryState(s).partial;
   let staleDenied=false;try{material.verify()}catch{staleDenied=true}
   // A new authoritative seed revokes both the source instructor and
   // the avatar mount: old authorization must no longer apply.
   seed={...seed,classes:seed.classes.map(c=>c.id==='source-class'?{...c,teacherIds:[],teacherId:''}:c),
    personal:{...seed.personal,T001:{...seed.personal.T001,avatars:seed.personal.T001.avatars.map(a=>({...a,knowledgeIds:[]}))}}};
   await repo.replaceProject(await repo.replacementBaseline(),seed);
   s=repo.currentProject();
   const revoked=notes.teacherPublishedNotesForStudent(s,student,1).filter(n=>n.title==='课堂补充').length;
   const after=await course.readCourseKnowledge(s,student,1,'边际效用');
   const revokedHits=qa.studentAICandidates(after,student,1,'边际效用',[],link.activeCourseAvatar(after,1)).filter(x=>x.source.kind==='avatarKnowledge'&&x.source.origin==='personal');
   return {partial,empty:teacherSummary.content==='',ref:!!refs.reference(teacherSummary),graph:material.sources[0].entries[0].content,teacherHits:teacherHits.map(x=>x.source.text),
    memory:memories.map(m=>m.content),mounted,hits:hits.map(x=>x.source.text),visible,sourceExposed,staleDenied,revoked,revokedHits:revokedHits.length};
  },{seed:legacySeedStore(),large,key:STORE_KEY,session:SESSION_KEY});
  assert.equal(result.empty,true);assert.equal(result.ref,true);assert.match(result.graph,/边际效用/);
  assert.equal(result.teacherHits.length,2);assert.equal(result.hits.length,2);
  assert.deepEqual(result.mounted,['visible']);assert.ok(result.memory.includes('需要复习边际效用')&&result.memory.every(Boolean)&&result.memory.length<=3);assert.equal(result.visible,1);assert.equal(result.staleDenied,true);
  assert.equal(result.revoked,0);assert.equal(result.revokedHits,0);
  if(large){assert.equal(result.partial,true);assert.equal(result.sourceExposed,false)}
  console.log('teaching projection',large?'paged':'small',result.partial,result.hits.length,'authorized text hits and cross-class withdrawal');
  await ctx.close();
 }
}finally{await browser?.close();await server.close()}