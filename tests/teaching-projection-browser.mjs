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
 for(const [large,ambiguous] of [[false,false],[true,false],[true,true]]){
  const ctx=await browser.newContext();
  await ctx.route('**/*',route=>{
   const url=new URL(route.request().url());
   if(url.origin!==origin||url.pathname.startsWith('/api/'))return route.abort();
   return url.pathname==='/fixture'?route.fulfill({contentType:'text/html',body:'<!doctype html>'}):route.continue();
  });
  const page=await ctx.newPage();
  await page.goto(origin+'/fixture');
  const result=await page.evaluate(async({seed,large,ambiguous,key,session})=>{
   const ids=await import('/src/identity.ts'),repo=await import('/src/local-persistence.ts'),
    notes=await import('/src/learning-notes.ts'),link=await import('/src/course-avatar-link.ts'),
    course=await import('/src/course-knowledge-reader.ts'),qa=await import('/src/student-ai-qa.ts'),
    graphs=await import('/src/avatar-graph-reader.ts'),directory=await import('/src/directory-state.ts'),
    refs=await import('/src/learning-summary.ts'),memory=await import('/src/memory-reader.ts'),
    memoryRules=await import('/src/avatar-memory.ts'),resource=await import('/src/resource-reader.ts');
   const teacher=ids.activeUser(seed,'T001'),target=seed.courses.find(c=>c.id===1),cls=seed.classes.find(c=>c.id===target.classId);
   target.courseGroupId='joint';
   seed.classes.push({...cls,id:'source-class',name:'来源班',studentIds:[]});
   seed.courses.push({...target,id:999,classId:'source-class',name:ambiguous?target.name:'来源异名课程'});
   if(large)for(let i=0;i<70;i++)seed.orgs.push({id:'extra-'+i,name:'额外组织'+i,parentId:'O00'});
   const p=seed.personal.T001,now='2026-12-28T00:00:00Z';
   seed.personal.S001.memorySettings={enabled:true,disabledAvatarIds:[],enabledCourseIds:[1]};
   const studentPersonal=seed.personal.S001;
   studentPersonal.avatars=[{id:992,name:'本人分身甲',intro:'',identity:'学生',style:'清晰',visibility:'仅自己',knowledgeIds:[]},
    {id:993,name:'本人分身乙',intro:'',identity:'学生',style:'清晰',visibility:'仅自己',knowledgeIds:[]}];
   const memoryRow=(id,title,content,extra={})=>({id,scope:'分身级',title,content,enabled:true,createdAt:now,updatedAt:now,...extra});
   studentPersonal.memories=[memoryRow('memory','学习记忆','需要复习边际效用',{courseId:1,source:'学习记录',sourceRef:'course:1:legacy-study'}),
    memoryRow('own-avatar','个人记忆','边际效用：本人分身甲记得我喜欢图示。',{avatarId:992,source:'手动录入'}),
    memoryRow('other-avatar','个人记忆','边际效用：仅本人分身乙的练习习惯。',{avatarId:993,source:'手动录入'})];
   p.memories=[memoryRow('teacher-memory','个人记忆','边际效用：教师自己的私人工作记录。',{avatarId:991,source:'手动录入'})];
   const entry=(id,content,extra={})=>({id,title:id,content,sourceType:'手工文本',sourceMaterials:[],enabled:true,createdAt:now,updatedAt:now,sections:[{label:'本节',text:content}],...extra});
   const base=(id,entries)=>({id,name:id,intro:'',createdAt:now,updatedAt:now,entries});
   p.avatars=[{id:991,name:'课程分身',intro:'',identity:'教师',style:'清晰',visibility:'仅自己',knowledgeIds:['mounted'],officialKnowledgeIds:['public']}];
   p.knowledgeBases=[base('mounted',[entry('visible','边际效用表示额外消费一单位商品产生的效用。'),entry('foreign','边际效用跨课程私有资料',{courseId:3}),entry('disabled','边际效用已停用',{enabled:false}),entry('legacy-current','边际效用旧名课程资料',{courseName:target.name}),entry('legacy-foreign','边际效用旧名私有其他课',{courseName:seed.courses.find(c=>c.id===3).name})]),base('private',[entry('private','边际效用未挂载私有资料')])];
   seed.officialKnowledge=[{...base('public',[{...entry('public-1','边际效用一般可随消费量增加而递减。'),updatedBy:'A001',hitCount:0}]),visibility:'公开使用',enabled:true,updatedBy:'A001'}];
   seed=link.linkCourseAvatar(seed,teacher,1,991);
   seed=notes.saveLearningNote(seed,teacher,{title:'课堂补充',content:'跨班公开补充',courseId:999,classIds:[cls.id,'source-class'],publishedForStudents:true,origin:'课程对话'});
   if(!seed.personal.T001.learningNotes?.some(n=>n.title==='课堂补充'))throw Error('fixture publication failed');
   sessionStorage.setItem(session,'T001');
   await repo.replaceProject(await repo.replacementBaseline(),seed);
   let s=repo.currentProject();
   const teacherSummary=s.personal.T001.knowledgeBases.find(b=>b.id==='mounted').entries.find(e=>e.id==='visible');
   const teacherMemory=memoryRules.memoriesFor(s,teacher).find(m=>m.id==='teacher-memory');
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
   // #141 explicitly retired course learning-memory distillation and
   // recall. Historic owner records remain readable in memory management,
   // but are not injected into any course or unrelated personal avatar.
   const legacy=memoryRules.memoriesFor(s,student).find(m=>m.id==='memory');
   const legacyBody=await resource.readResource(s,legacy);
   const remainsDisabled=!memoryRules.courseMemoryEnabled(s,student,1)&&
    memoryRules.setCourseMemoryEnabled(s,student,1,true)===s&&
    memoryRules.addCourseLearningMemory(s,student,1,'新薄弱点','new-review')===s&&
    memoryRules.syncCourseLearningMemories(s,student,1,[{point:'新薄弱点',ref:'new-review'}])===s;
   const privateA=await memory.withTestMemories(s,student,992,'边际效用'),privateB=await memory.withTestMemories(s,student,993,'边际效用');
   let teacherMemoryDenied=false;try{await resource.readResource(s,teacherMemory)}catch{teacherMemoryDenied=true}
   const teacherNotInStudent=!(memoryRules.memoriesFor(s,student).some(m=>m.id==='teacher-memory'));
   const hits=qa.studentAICandidates(hydrated,student,1,'边际效用',[],link.activeCourseAvatar(hydrated,1)).filter(x=>x.source.kind==='avatarKnowledge');
   const visible=notes.teacherPublishedNotesForStudent(s,student,1).filter(n=>n.title==='课堂补充').length,sourceExposed=s.classes.some(c=>c.id==='source-class');
   const partial=directory.directoryState(s).partial;
   let staleDenied=false;try{await material.verify()}catch{staleDenied=true}
   // A new authoritative seed revokes both the source instructor and
   // the avatar mount: old authorization must no longer apply.
   seed={...seed,classes:seed.classes.map(c=>c.id==='source-class'?{...c,teacherIds:[],teacherId:''}:c),
    personal:{...seed.personal,T001:{...seed.personal.T001,avatars:seed.personal.T001.avatars.map(a=>({...a,knowledgeIds:[]}))}}};
   await repo.replaceProject(await repo.replacementBaseline(),seed);
   s=repo.currentProject();
   const historicalAfter=await resource.readResource(s,memoryRules.memoriesFor(s,student).find(m=>m.id==='memory'));
   const recalledAfter=await memory.courseMemoryBodies(s,student,1);
   const revoked=notes.teacherPublishedNotesForStudent(s,student,1).filter(n=>n.title==='课堂补充').length;
   const after=await course.readCourseKnowledge(s,student,1,'边际效用');
   const revokedHits=qa.studentAICandidates(after,student,1,'边际效用',[],link.activeCourseAvatar(after,1)).filter(x=>x.source.kind==='avatarKnowledge'&&x.source.origin==='personal');
   return {partial,empty:teacherSummary.content==='',ref:!!refs.reference(teacherSummary),graph:material.sources[0].entries[0].content,teacherHits:teacherHits.map(x=>x.source.text),
    memory:memories.map(m=>m.content),legacy:{id:legacyBody.id,courseId:legacyBody.courseId,content:legacyBody.content,sourceRef:legacyBody.sourceRef},
    legacyReference:!!refs.reference(legacy),historicalAfter:historicalAfter.content,recalledAfter:recalledAfter.length,remainsDisabled,
    privateA:privateA.personal.S001.memories.map(m=>[m.id,m.content]),privateB:privateB.personal.S001.memories.map(m=>[m.id,m.content]),teacherMemoryDenied,teacherNotInStudent,
    mounted,hits:hits.map(x=>x.source.text),visible,sourceExposed,staleDenied,revoked,revokedHits:revokedHits.length};
  },{seed:legacySeedStore(),large,ambiguous,key:STORE_KEY,session:SESSION_KEY});
  assert.equal(result.empty,true);assert.equal(result.ref,true);assert.match(result.graph,/边际效用/);
  assert.equal(result.teacherHits.length,ambiguous?2:3);assert.equal(result.hits.length,ambiguous?2:3);
  assert.deepEqual(result.mounted,ambiguous?['visible']:['visible','legacy-current']);
  assert.deepEqual(result.memory,[]);assert.equal(result.remainsDisabled,true);
  assert.equal(result.legacyReference,true);assert.deepEqual(result.legacy,{id:'memory',courseId:1,content:'需要复习边际效用',sourceRef:'course:1:legacy-study'});
  assert.equal(result.historicalAfter,result.legacy.content);assert.equal(result.recalledAfter,0);
  assert.deepEqual(result.privateA,[['own-avatar','边际效用：本人分身甲记得我喜欢图示。']]);
  assert.deepEqual(result.privateB,[['other-avatar','边际效用：仅本人分身乙的练习习惯。']]);
  assert.equal(result.teacherMemoryDenied,true);assert.equal(result.teacherNotInStudent,true);
  assert.equal(result.visible,1);assert.equal(result.staleDenied,true);
  assert.equal(result.revoked,0);assert.equal(result.revokedHits,0);
  if(large){assert.equal(result.partial,true);assert.equal(result.sourceExposed,false)}
  console.log('teaching projection',large?'paged':'small',ambiguous?'ambiguous-name':'unique-name',result.partial,result.hits.length,'authorized text hits and cross-class withdrawal');
  await ctx.close();
 }
 // Reproduce a stale preview while a confirmation dialog would block
 // the original tab: the peer commits a same-generation avatar detach
 // after read/preparation and before the final dispatch. No paid/model
 // endpoint is contacted. This is the actual managedChatTurn preflight.
 const ctx=await browser.newContext(),requests=[];
 await ctx.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.origin!==origin||url.pathname.startsWith('/api/')){requests.push(url.pathname);return route.abort()}
  return url.pathname==='/fixture'?route.fulfill({contentType:'text/html',body:'<!doctype html>'}):route.continue();
 });
 const a=await ctx.newPage(),b=await ctx.newPage();
 await Promise.all([a.goto(origin+'/fixture'),b.goto(origin+'/fixture')]);
 await a.evaluate(async({seed,session})=>{
  const repo=await import('/src/local-persistence.ts'),graph=await import('/src/avatar-graph-reader.ts'),ids=await import('/src/identity.ts');
  const now='2026-12-28T00:00:00Z';
  seed.personal.T001.avatars=[{id:991,name:'分身',intro:'',identity:'教师',style:'清晰',visibility:'仅自己',knowledgeIds:['kb']}];
  seed.personal.T001.knowledgeBases=[{id:'kb',name:'资料',intro:'',createdAt:now,updatedAt:now,entries:[{id:'private',title:'资料',content:'须撤回的正文',enabled:true,sourceMaterials:[],sourceType:'手工文本',createdAt:now,updatedAt:now}]}];
  sessionStorage.setItem(session,'T001');await repo.replaceProject(await repo.replacementBaseline(),seed);
  const store=repo.currentProject(),user=ids.activeUser(store,'T001');
  Object.assign(window,{store,user,graphRead:await graph.readAvatarGraphSources(store,user,991,graph.avatarGraphSources(store,user,991)),guard:await import('/src/resource-reader.ts'),turn:await import('/src/managed-chat-turn.ts')});
 },{seed:legacySeedStore(),session:SESSION_KEY});
 await b.evaluate(async session=>{
  sessionStorage.setItem(session,'T001');
  const repo=await import('/src/local-persistence.ts'),{issue,store:s}=await repo.openLocalProject();
  if(issue)throw Error(issue);
  const p=s.personal.T001,next={...s,personal:{...s.personal,T001:{...p,avatars:p.avatars.map(a=>({...a,knowledgeIds:[]}))}}};
  await repo.persistResourceEdit(next,s);
 },SESSION_KEY);
 const stale=await a.evaluate(async()=>{
  // The original view stays as the start snapshot even if its peer
  // notification has not been processed. Durable checks reject both
  // the actual dispatch and a graph prepared using the earlier sources.
  let sent=false,graphSent=false;
  try{await turn.managedChatTurn(user.id,'course-ai-chat',{courseId:1,input:'须撤回的正文'},new AbortController().signal,undefined,undefined,()=>guard.requireCurrentResourceRead(store,user));sent=true}catch{}
  try{await graphRead.verify();graphSent=true}catch{}
  return {sent,graphSent};
 });
 assert.deepEqual(stale,{sent:false,graphSent:false});assert.equal(requests.length,0);
 // The first POST may return an explicit no-execution wallet lock. Revoke
 // the mount in the peer before delivering that response; the next POST
 // must not carry the old input for either the SSE or JSON graph path.
 async function mount(enabled){
  await b.evaluate(async enabled=>{
   const repo=await import('/src/local-persistence.ts'),{store:s,issue}=await repo.openLocalProject();
   if(issue)throw Error(issue);
   const p=s.personal.T001,next={...s,personal:{...s.personal,T001:{...p,avatars:p.avatars.map(a=>({...a,knowledgeIds:enabled?['kb']:[]}))}}};
   await repo.persistResourceEdit(next,s);
  },enabled);
 }
 for(const action of ['course-ai-chat','course-ai-knowledge-graph']){
  await mount(true);
  await a.evaluate(async()=>{
   const repo=await import('/src/local-persistence.ts'),reader=await import('/src/avatar-graph-reader.ts'),{store:s,issue}=await repo.openLocalProject();
   if(issue)throw Error(issue);
   window.store=s;window.user=s.users.find(u=>u.id==='T001');
   window.graphRead=await reader.readAvatarGraphSources(s,user,991,reader.avatarGraphSources(s,user,991));
  });
  let dispatches=0;
  const handler=async route=>{
   dispatches++;
   if(dispatches===1){await mount(false);return route.fulfill({status:423,contentType:'application/json',body:JSON.stringify({error:'当前账户已有模型任务，请稍后重试。'})})}
   return route.abort();
  };
  await ctx.route('**/api/skill-gateway',handler);
  const allowed=await a.evaluate(async action=>{
   try{
    if(action==='course-ai-chat')await turn.managedChatTurn(user.id,action,{courseId:1,input:'须撤回的正文'},new AbortController().signal,undefined,undefined,()=>guard.requireCurrentResourceRead(store,user));
    else{const api=await import('/src/course-ai-gateway.ts');await api.courseAIGateway(action,{input:'须撤回的正文'},undefined,{beforeSend:graphRead.verify})}
    return true;
   }catch{return false}
  },action);
  await ctx.unroute('**/api/skill-gateway',handler);
  assert.equal(allowed,false);assert.equal(dispatches,1);
 }
 await ctx.close();
 console.log('durable peer revocation rejected both model paths before provider dispatch');
}finally{await browser?.close();await server.close()}