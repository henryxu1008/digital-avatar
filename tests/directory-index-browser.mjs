import assert from 'node:assert/strict';
import getPort from 'get-port';
import {chromium} from 'playwright';
import {createServer} from 'vite';

const host='127.0.0.1',port=await getPort({host}),origin='http://'+host+':'+port;
const server=await createServer({cacheDir:'node_modules/.vite-directory-index',logLevel:'error',server:{host,port,strictPort:true,hmr:false}});
let browser;
try{
 await server.listen();browser=await chromium.launch();
 const page=await browser.newPage();
 await page.route('**/*',r=>r.request().url()===origin+'/test'?r.fulfill({contentType:'text/html',body:'<!doctype html>'}):
  r.request().url().startsWith(origin+'/')?r.continue():r.abort());
 await page.goto(origin+'/test');
 const initial=await page.evaluate(async()=>{
  const {useTable,StoreConflict}=await import('/src/history-storage.ts');
  const {seedDirectory}=await import('/src/directory-records.ts');
  const {directoryPage,directoryEntry,dirKey,directoryCount,maxDirectoryCourseId}=await import('/src/directory-index.ts');
  const {readChanges,patchFor,transact}=await import('/src/learning-database.ts');
  const space='test',user=(id,role='学生端',orgId='O00')=>({id,name:id,role,status:'启用',orgId,phone:'tel'+id});
  const cls={id:'B1',name:'第一班',orgId:'O00',teacherId:'T',studentIds:['S']};
  const fixture={audits:[],
   orgs:['O00','O1','O2','O3','O4'].map(id=>({id,name:id})),
   classes:[cls,{...cls,id:'B2',name:'第二班',teacherIds:['T','T2']},{...cls,id:'B3',name:'第三班',teacherIds:[],studentIds:[]}],
   users:[user('S'),user('S2'),user('T','教师端'),user('T2','教师端'),{...user('S3'),status:'停用'}],
   personal:{S:{avatars:[]},T:{avatars:[],trainingProducts:[{id:'teacher-service',name:'服务',status:'已发布'}]},S2:{avatars:[],avatarShares:[{}]}},
   courses:[{id:8,classId:'B2',courseGroupId:'g',teacherIds:['T2'],name:'课程甲'},{id:3,classId:'B1',courseGroupId:'g',name:'课程甲'}],
   archivedCourses:[{id:18,name:'历史课程'}],archivedDemoCourses:[{id:33,name:'旧演示课程'}]
  };
  await useTable('readwrite',async t=>{
   await seedDirectory(t,space,fixture);
   t.add({layout:6,last:'',sequence:0},[space]);
  });
  const read=fn=>useTable('readonly',t=>fn(t,space));
  async function ids(lane,by,value){
   const rows=[];let after;
   do{
    const page=await read((t,s)=>directoryPage(t,s,lane,{by,value,after,limit:1}));
    rows.push(...page.cells.map(c=>directoryEntry(c).id));after=page.after;
   }while(after);
   return rows;
  }
  async function draft(...edits){
   const keys=edits.map(([lane,id])=>dirKey(lane,id));
   const {entries}=await readChanges(space,keys);
   const items=edits.map(([, ,change],i)=>{
    const prior=entries[i]?.value;
    return {key:keys[i],value:change?{rank:prior?.rank??100,row:{...prior?.row,...change}}:undefined};
   });
   return patchFor(items,new Map(entries.filter(Boolean).map(c=>[c.key,c])));
  }
  async function accepted(promise){
   try{await promise;return true}catch(e){if(e instanceof StoreConflict)return false;throw e}
  }
  const save=patch=>accepted(transact(space,[patch],()=>{}));
  const write=async(...edits)=>save(await draft(...edits));
  Object.assign(window,{draft,save,write,ids,user,cls});
  const first=await read((t,s)=>directoryPage(t,s,'classes',{by:'teacherId',value:'T',limit:1}));
  const wrong=await Promise.all([
   accepted(read(t=>directoryPage(t,'elsewhere','classes',{by:'teacherId',value:'T',after:first.after}))),
   accepted(read((t,s)=>directoryPage(t,s,'classes',{by:'studentId',value:'S',after:first.after}))),
   accepted(read((t,s)=>directoryPage(t,s,'users',{limit:0})))
  ]);
  return [await ids('classes','teacherId','T'),await ids('classes','studentId','S'),await ids('classes','teacherId','T2'),
   await ids('users','role','教师端'),await ids('orgs','parentId','O00'),await ids('personal','shared',1),
   await ids('courses','courseGroupId','g'),await ids('courses','teacherId','T2'),await read(maxDirectoryCourseId),
   await read((t,s)=>directoryCount(t,s,'classes')),wrong];
 });
 assert.deepEqual(initial,[['B1','B2'],['B1','B2'],['B2'],['T','T2'],['O1','O2','O3','O4'],['S2'],[8,3],[8],33,3,[false,false,false]]);
 const races=await page.evaluate(async()=>{
  async function race(a,b){
   const pending=await Promise.all([draft(a),draft(b)]);
   const outcomes=await Promise.all(pending.map(save));
   return outcomes.filter(Boolean).length;
  }
  const phone=await race(['users','T',{phone:'new'}],['users','T2',{phone:'new'}]);
  const duplicate=await race(['classes','B1',{name:'同名'}],['classes','B2',{name:'同名'}]);
  const cycle=await race(['orgs','O1',{parentId:'O2'}],['orgs','O2',{parentId:'O1'}]);
  const disable=await race(['orgs','O3',{status:'停用'}],['users','S2',{orgId:'O3'}]);
  const remove=await race(['orgs','O4'],['classes','B3',{orgId:'O4'}]);
  return [phone,duplicate,cycle,disable,remove,(await ids('users','phone','new')).length,
   (await ids('orgs','parentId','O1')).length+(await ids('orgs','parentId','O2')).length,
   await write(['users','S2',{studentNumber:'s'}]),await write(['classes','B3',{studentIds:['S3']}]),
   await write(['classes','B1']),await write(['users','T']),await ids('classes','studentId','S3')];
 });
 assert.deepEqual(races,[1,1,1,1,1,1,1,false,false,false,false,[]]);
 const batch=await page.evaluate(async()=>{
  // References across the 64-row write boundary must see the completed patch.
  const students=Array.from({length:70},(_,i)=>user('U'+i,'学生端','new'));
  const roster={...cls,id:'bulk',name:'批量',orgId:'new',studentIds:students.map(u=>u.id)};
  const added=await write(['classes',roster.id,roster],...students.map(u=>['users',u.id,u]),['orgs','new',{id:'new',name:'新组织'}]);
  const member=await ids('classes','studentId','U69');
  const rejected=await write(['classes','bulk',{studentIds:[]}],['orgs','new']);
  const retained=await ids('classes','studentId','U69');
  const detached=await write(['classes','bulk',{studentIds:[],teacherIds:[]}],['courses',8,{courseGroupId:undefined}]);
  const archived=await write(['courses',8],['archivedCourses',8,{id:8,name:'课程甲',classId:'B2'}]);
  return [added,member,rejected,retained,detached,archived,await ids('classes','studentId','U69'),
   await ids('courses','courseGroupId','g'),await ids('courses','classId','B2'),await ids('archivedCourses')];
 });
 assert.deepEqual(batch,[true,['bulk'],false,['bulk'],true,true,[],[3],[],[18,8]]);
 // Derive both edits from the same projection. The loser cannot rely on
 // matching entity tags because these two commands write disjoint rows.
 const conflicts=await page.evaluate(async()=>{
  const {seedStore}=await import('/src/identity.ts');
  const {seedRecords,readRecords,transact,patchFor,StoreConflict}=await import('/src/learning-database.ts');
  const {accountChanges,accountView,accountRoot}=await import('/src/account-records.ts');
  const {directoryRoot}=await import('/src/directory-records.ts');
  const {deleteCourse}=await import('/src/course-deletion.ts');
  const {removeClass}=await import('/src/class-roster.ts');
  const failed=[];
  async function check(kind,deleteFirst){
   const s=seedStore(),id=900,space=kind+'-'+deleteFirst,owner='S001',isClass=kind==='class';
   s.classes.push({id:String(id),name:'待移除班级',orgId:'O00',teacherId:'',studentIds:[]});
   s.courses=[{id,name:'初始课程',classId:'C01',teacherIds:['T001'],courseGroupId:'group',materials:[]}];
   // Numeric course and string class IDs occupy different domains.
   s.personal[owner].ledger.push({id:3,amount:1,reason:'历史记录',...(isClass?{courseId:id}:{classId:String(id)})});
   await seedRecords(space,s);
   const {cells,head}=await readRecords(space);
   const view=accountView(directoryRoot(accountRoot(s)),cells,null,space,head.sequence);
   const remove=isClass?removeClass(view,view.users.find(u=>u.id==='A001'),String(id)):
    deleteCourse(view,view.users.find(u=>u.id==='T001'),id);
   if(remove===view)throw Error('unexpected pre-existing reference: '+kind);
   const p={...view.personal[owner]},next={...view,personal:{...view.personal,[owner]:p}};
   const item={courseId:id,id:'item',time:'2026-01-01T00:00:00Z',content:'课程内容',title:'学习记录'};
   if(kind==='class'||kind==='ledger'){
    p.ledger=[{id:4,amount:1,reason:'积分',...(isClass?{classId:String(id)}:{courseId:id})},...p.ledger];
   }else if(kind==='artifact')p.learningArtifacts=[item];
   else if(kind==='personal')p.experimentAdvice=[{experiment:{courseId:id}}];
   else if(kind==='note')p.learningNotes=[item];
   else if(kind==='chat')p.courseChats=[{courseId:id,q:'题',a:'答',time:1,sources:[]}];
   else if(kind==='quiz')next.quizAttempts=[{...item,createdAt:item.time,studentId:owner,point:'章',questionId:'q',
    question:'题',explanation:'解析',version:1,options:['a','b'],selected:0,correct:0}];
   else if(kind==='media')next.mediaUsage=[{...item,userId:owner,points:1,modelName:'演示'}];
   else if(kind==='service')next.serviceUsage=[{...item,buyerId:owner,ownerId:'T001',points:1,productId:'p',productName:'演示',sessionId:'s'}];
   const patch=target=>patchFor(accountChanges(view,target,cells),cells);
   const [first,second]=deleteFirst?[patch(remove),patch(next)]:[patch(next),patch(remove)];
   await transact(space,[first],()=>{});
   let rejected=false;
   try{await transact(space,[second],()=>{})}
   catch(e){if(!(e instanceof StoreConflict))throw e;rejected=true}
   const result=await readRecords(space);
   const key=isClass?'dir-classes:["900"]':'dir-courses:[900]';
   if(!rejected||result.head.sequence!==1||result.cells.has(key)===deleteFirst||
    second.items.some(i=>result.cells.get(i.key)?.tag===second.id))failed.push(space);
  }
  for(const kind of ['ledger','artifact','personal','note','chat','quiz','media','service','class']){
   await check(kind,true);
   await check(kind,false);
  }
  return failed;
 });
 assert.deepEqual(conflicts,[]);
 const links=await page.evaluate(async()=>{
  const {useTable}=await import('/src/history-storage.ts');
  const {indexDirectory,loadCourseLinks,dirKey}=await import('/src/directory-index.ts');
  return useTable('readwrite',async table=>{
   const space='links',mounted=new Map();
   for(let i=0;i<65;i++){
    const uid='user'+i;
    mounted.set(dirKey('personal',uid),{});
    indexDirectory(table,space,{key:'catalog:'+JSON.stringify([uid]),tag:space,value:{courses:[1,2]}});
   }
   const hidden={key:'catalog:["z"]',tag:space,value:{courses:[2]}};
   indexDirectory(table,space,hidden);
   const query=async()=>{
    await loadCourseLinks(table,space,new Set([1,2]),mounted);
    return mounted.get('course-links:[]').value.courses;
   };
   const before=await query();
   indexDirectory(table,space,{...hidden,value:undefined},hidden);
   return [before,await query()];
  });
 });
 assert.deepEqual(links,[[2],[]]);
 const history=await page.evaluate(async()=>{
  const {seedStore,emptyPersonal}=await import('/src/identity.ts');
  const {seedRecords,readRecords,transact,readChanges,patchFor}=await import('/src/learning-database.ts');
  const {accountView,accountRoot}=await import('/src/account-records.ts');
  const {directoryRoot}=await import('/src/directory-records.ts');
  const {courseDeletionIssue}=await import('/src/course-deletion.ts');
  const {chatQAReferenced}=await import('/src/chat-references.ts');
  const {materialReferenceCount}=await import('/src/course-materials.ts');
  const s=seedStore(),space='withdrawn',actor='T001',owner='S001';
  for(let i=0;i<70;i++)s.orgs.push({id:'extra'+i,name:'校区'+i});
  s.classes=s.classes.map(c=>({...c,studentIds:[]}));
  s.courses=[101,102,103,104,105,106].map(id=>({id,name:'Course '+id,classId:'C01',teacherIds:[actor],courseGroupId:'g'+id,materials:[]}));
  // These five histories have different storage paths and no live membership.
  s.personal[owner]={...emptyPersonal(),ledger:[{id:1,courseId:101,amount:2,reason:'积分'}],
   learningArtifacts:[{id:'a',courseId:102,content:'正文'}],experimentAdvice:[{experiment:{courseId:103}}],
   courseChats:[{time:1,courseId:104,q:'q',a:'a',sources:['旧资料'],qaRef:{id:'history',version:1}}]};
  s.quizAttempts=[{id:'q',studentId:owner,courseId:105,material:'旧测验',questionId:'q',version:1,point:'章',
   question:'测验',options:['a','b'],selected:0,correct:0,explanation:'题解',createdAt:'2026-01-01T00:00:00Z'}];
  await seedRecords(space,s);
  const root=directoryRoot(accountRoot(s));
  async function snapshot(){
   const {scope,cells,head}=await readRecords(space,undefined,{root,actor});
   const view=accountView(root,cells,scope,space,head.sequence);
   const teacher=view.users.find(u=>u.id===actor);
   return {loaded:!!view.personal[owner],blocked:s.courses.map(c=>!!courseDeletionIssue(view,teacher,c.id)),
    qa:chatQAReferenced(view,'history'),material:materialReferenceCount(view,104,'旧资料'),quiz:materialReferenceCount(view,105,'旧测验')};
  }
  const prior=await snapshot();
  // Removing the last profile reference must release only that course.
  const key='dir-personal:["S001"]',old=(await readChanges(space,[key])).entries[0];
  const change={key,value:{...old.value,row:{...old.value.row,experimentAdvice:[]}}};
  await transact(space,[patchFor([change],new Map([[key,old]]))],()=>{});
  return [prior,await snapshot()];
 });
 const first={loaded:false,blocked:[true,true,true,true,true,false],qa:true,material:1,quiz:1};
 assert.deepEqual(history,[first,{...first,blocked:[true,true,false,true,true,false]}]);
 console.log('Directory relation paging, stale concurrent management, rollback and cross-page batch updates passed');
}finally{await browser?.close();await server.close()}
