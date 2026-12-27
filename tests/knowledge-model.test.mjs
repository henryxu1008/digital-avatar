import assert from 'node:assert/strict';
import test from 'node:test';
import {activeUser,decodeStoredData,saveCourseTeachingPlans,seedStore} from '../src/identity.ts';
import {knowledgeFor,removeKnowledge,saveKnowledge} from '../src/personal-knowledge.ts';
import {saveOfficialKnowledge,changeOfficialEntry} from '../src/official-knowledge.ts';
import {canManageKnowledgeModel as canManage,readKnowledgeModel as read,saveKnowledgeModel as save,validateKnowledgeModel as validate} from '../src/knowledge-model.ts';

const blank={revision:0,entities:[],relations:[]};
const entity=(id,name=id)=>({id,name,description:''});
const edge=(id,source,target,relation='先修')=>({id,source,target,relation});
const draft=()=>({
 revision:0,entities:[entity('a','向量'),entity('b','矩阵'),entity('c','线性变换')],
 relations:[edge('ab','a','b'),edge('bc','b','c','依赖')]
});
const course=(store,id='T001',courseId=1)=>({scope:'course',courseId,user:activeUser(store,id)});
function official(){
 let store=seedStore();
 const user=activeUser(store,'A001');
 store=saveOfficialKnowledge(store,user,{name:'参考资料',intro:'',visibility:'公开使用',enabled:true});
 const baseId=store.officialKnowledge[0].id;
 return {store,management:{scope:'management',user,baseId},catalog:{scope:'public',baseId}};
}
function denied(store,scope){
 assert.equal(canManage(store,scope),false);
 assert.deepEqual(read(store,scope),blank);
 assert.throws(()=>save(store,scope,draft()),/无权/);
}

test('validation checks stable identities, names, text limits, quiz and keyword uniqueness',()=>{
 const check=(entities,pattern)=>assert.throws(()=>validate({...blank,entities}),pattern);
 const a=entity('a','Vector');
 check([entity(' ')],/格式/);
 check([a,entity('a','other')],/实体编号重复/);
 check([a,entity('b',' ＶECTOR ')],/名称重复/);
 check([entity('a',' ')],/名称/);
 check([entity('a','啊'.repeat(101))],/100/);
 check([{...a,description:'啊'.repeat(501)}],/500/);
 check([{...a,keyword:''}],/关键词/);
 check([{...a,keyword:'a'.repeat(25)}],/24/);
 check([{...a,keyword:'Term'},{...entity('b'),keyword:'term'}],/同一关键词/);
 const quiz={point:'向量',questionIds:['q']};
 check([{...a,quiz:{...quiz,questionIds:[]}}],/绑定格式/);
 check([{...a,quiz:{...quiz,questionIds:['q','q']}}],/同一道/);
 check([{...a,quiz},{...entity('b'),quiz}],/同一道/);
 check([{...a,quiz:{...quiz,answer:'PRIVATE_ANSWER'}}],/格式/);
 validate({...blank,entities:[{...a,name:'名'.repeat(100),description:'文'.repeat(500),keyword:'a'.repeat(24)}]});
});

test('both relation types use the same direction, endpoint namespace and cycle check',()=>{
 const model=draft(),add=(e,pattern)=>assert.throws(()=>validate({...model,relations:[...model.relations,e]}),pattern);
 add(edge('ab','a','c'),/关系编号重复/);
 add(edge('x','a','missing'),/当前图谱/);
 add(edge('x','a','a'),/自身/);
 add(edge('x','a','b','依赖'),/相同方向/);
 add(edge('x','a','c','其他'),/格式/);
 add(edge('x','c','a'),/循环/);
 add(edge('x','c','b','依赖'),/循环/);
 validate({...model,relations:[...model.relations,edge('ac','a','c')]});
});

test('saving is atomic, revisioned, detached from caller objects, audited without text and restorable',()=>{
 const store=seedStore(),teacher=course(store),student=course(store,'S001'),model=draft();
 const before=structuredClone(store);
 assert.deepEqual(read(store,teacher),blank);
 assert.ok(canManage(store,teacher));
 const saved=save(store,teacher,model),expected={...draft(),revision:1};
 assert.deepEqual(store,before);
 model.entities[0].name='changed';
 const copy=read(saved,teacher);
 copy.relations[0].target='missing';
 assert.deepEqual(read(saved,teacher),expected);
 assert.deepEqual(read(saved,student),expected);
 assert.equal(canManage(saved,student),false);
 assert.throws(()=>save(saved,student,expected),/无权/);
 assert.throws(()=>save(saved,teacher,draft()),/已更新/);
 assert.throws(()=>save(saved,teacher,copy),/当前图谱/);
 assert.equal(saved.audits.length,store.audits.length+1);
 assert.doesNotMatch(JSON.stringify(saved.audits[0]),/向量|矩阵|线性变换/);
 const restored=decodeStoredData(JSON.stringify(saved));
 assert.deepEqual(read(restored,teacher),expected);
 const changed=save(restored,teacher,{...expected,relations:[edge('ab','a','b','依赖')]});
 assert.equal(read(changed,teacher).revision,2);
 assert.equal(read(changed,teacher).relations[0].relation,'依赖');
});

test('linked teaching plans never inherit a class graph, and course authorization is checked afresh',()=>{
 const store=seedStore(),teacher=course(store);
 store.classes.push({...store.classes[0],id:'NEW',name:'另一个班',studentIds:[]});
 const saved=save(store,teacher,draft());
 const linked=saveCourseTeachingPlans(saved,teacher.user,1,[{classId:'NEW',start:'',end:''}]);
 const other=course(linked,'T001',linked.courses.find(c=>c.classId==='NEW').id);
 assert.deepEqual(read(linked,other),blank);
 assert.deepEqual(read(linked,teacher),{...draft(),revision:1});
 denied(linked,course(linked,'S001',other.courseId));
 denied(linked,course(linked,'A001'));
 const revoked=structuredClone(linked);
 revoked.courses[0].teacherIds=[];
 revoked.classes[0].studentIds=[];
 denied(revoked,teacher);
 denied(revoked,course(linked,'S001'));
});

test('quiz imports must match enabled course points, but a retired binding never locks unrelated edits',()=>{
 const store=seedStore(),scope=course(store),student=course(store,'S001'),q=store.quizQuestions[0];
 const model=draft(),a=model.entities[0];
 for(const [id,point] of [[q.id,'错误的知识点'],['missing',q.point],[store.quizQuestions[2].id,store.quizQuestions[2].point]]){
  a.quiz={point,questionIds:[id]};
  assert.throws(()=>save(store,scope,model),/失效或知识点不匹配/);
 }
 a.quiz={point:q.point,questionIds:[q.id]};
 const saved=save(store,scope,model);
 assert.deepEqual(read(saved,student).entities[0].quiz,a.quiz);
 assert.doesNotMatch(JSON.stringify(read(saved,student)),/图像识别|手工装订/);
 const retired={...saved,quizQuestions:saved.quizQuestions.map(item=>item.id===q.id?{...item,enabled:false}:item)};
 assert.equal(read(retired,student).entities[0].quiz,undefined);
 const edit=read(retired,scope);
 edit.entities[1].name='新名称';
 const next=save(retired,scope,edit);
 assert.deepEqual(read(next,scope).entities[0].quiz,a.quiz);
 const move=read(next,scope);
 move.entities[1].quiz=move.entities[0].quiz;
 delete move.entities[0].quiz;
 assert.throws(()=>save(next,scope,move),/失效/);
 const keyword=draft();
 keyword.entities[0].keyword='光学';
 assert.throws(()=>save(store,scope,keyword),/仅知识库/);
});

test('a personal graph belongs only to its owner and survives edits to its library',()=>{
 let store=seedStore();
 const user=activeUser(store,'S001');
 store=saveKnowledge(store,user,{name:'个人库',intro:''});
 const baseId=knowledgeFor(store,user)[0].id,scope={scope:'personal',user,baseId};
 const model=draft();
 model.entities[0].quiz={point:'向量',questionIds:['q']};
 assert.throws(()=>save(store,scope,model),/仅课程/);
 delete model.entities[0].quiz;
 model.entities[0].keyword='Vector';
 store=save(store,scope,model);
 store=saveKnowledge(store,user,{id:baseId,name:'已改名',intro:''});
 assert.deepEqual(read(store,scope),{...model,revision:1});
 for(const id of ['T001','A001'])denied(store,{...scope,user:activeUser(store,id)});
 denied({...store,users:store.users.map(u=>u.id===user.id?{...u,status:'停用'}:u)},scope);
 denied(removeKnowledge(store,user,baseId),scope);
});

test('official graphs require current governance rights and follow catalog restrictions on every read',()=>{
 const {store,management,catalog}=official();
 const saved=save(store,management,draft());
 assert.deepEqual(read(saved,catalog),{...draft(),revision:1});
 assert.equal(canManage(saved,catalog),false);
 assert.throws(()=>save(saved,catalog,draft()),/无权/);
 denied({...saved,users:saved.users.map(u=>u.id===management.user.id?{...u,access:'受限管理'}:u)},management);
 const toggle=changes=>saveOfficialKnowledge(saved,management.user,{...saved.officialKnowledge[0],...changes});
 const internal=toggle({visibility:'内部使用'});
 denied(internal,catalog);
 assert.ok(canManage(internal,management));
 const disabled=toggle({enabled:false});
 denied(disabled,catalog);
 denied(disabled,management);
 const withEntry=changeOfficialEntry(saved,management.user,catalog.baseId,{type:'add',title:'正文',sections:[{label:'正文',text:'禁止发布'}]});
 const filtered={...withEntry,safetyRules:[{id:'rule',term:'禁止发布',scope:'公开发布',enabled:true}]};
 denied(filtered,catalog);
 assert.deepEqual(read(filtered,management),{...draft(),revision:1});
});

test('public graphs filter restricted text, keywords, incident edges and unrecognised metadata',()=>{
 const {store,management,catalog}=official();
 const safetyRules=[{id:'rule',term:'Restricted',scope:'公开发布',enabled:true}];
 for(const key of ['name','description','keyword']){
  const model=draft();
  model.entities[1][key]='Restricted';
  assert.throws(()=>save({...store,safetyRules},management,model),/不允许公开发布/);
  const filtered={...save(store,management,model),safetyRules};
  const view=read(filtered,catalog);
  assert.deepEqual(view.entities.map(e=>e.id),['a','c']);
  assert.deepEqual(view.relations,[]);
  assert.doesNotMatch(JSON.stringify(view),/Restricted/);
  assert.deepEqual(read(filtered,management).entities,model.entities);
 }
 const saved=save(store,management,draft());
 const raw=saved.officialKnowledge[0].knowledgeModel;
 raw.privateMetadata='internal';
 raw.entities[0].creator='private';
 raw.relations[0].notes='private';
 assert.deepEqual(read(saved,catalog),{...draft(),revision:1});
 assert.equal(canManage(saved,management),false);
});

test('malformed stored graphs remain intact and cannot be replaced by a blank editor',()=>{
 const store=seedStore(),scope=course(store);
 for(const invalid of [null,{}, {...draft(),revision:-1},{...draft(),relations:[edge('loop','a','a')]}]){
  store.courses[0].knowledgeModel=invalid;
  const before=structuredClone(store);
  assert.deepEqual(read(store,scope),blank);
  assert.equal(canManage(store,scope),false);
  assert.throws(()=>save(store,scope,blank),/备份原始数据/);
  assert.deepEqual(store,before);
 }
});
