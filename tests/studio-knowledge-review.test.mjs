import test from 'node:test';
import assert from 'node:assert/strict';
import {activeUser,saveCourseTeachingPlans,seedStore} from '../src/identity.ts';
import {readKnowledgeModel,saveKnowledgeModel} from '../src/knowledge-model.ts';
import {applyReview,isReviewDeclined,reviewDraft,reviewPoint,saveStudioReview} from '../src/studio-knowledge-review.ts';

function fixture(){
 const store=seedStore(),course=store.courses[0],teacher=activeUser(store,'T001'),student=activeUser(store,'S001');
 const [a,b,c]=course.materials;
 const index={chapters:[[a,'定义','模型学习数据中的规律。'],[b,'定义','A model learns patterns from data.'],
  [b,'参数','训练过程调整模型参数。'],[c,'应用']].map(([material,section,focus],i)=>({
   id:i+1,part:1,material,section,focus
  })),links:[],repeats:[]};
 const draft=reviewDraft(course);
 const apply=(prev,action,extra={})=>applyReview(course,prev,index,{action,kind:'same',from:1,to:2,...extra});
 const save=next=>saveStudioReview(store,teacher,course.id,next);
 return {store,course,teacher,student,index,draft,apply,save};
}
const merge={name:'模型',description:'从数据中学习到的表示。',aliases:['Model','模型表示'],
 conditions:'需要训练样本。',counterexample:'孤立的训练记录。'};

test('review binds exact chapters to one course entity and ordinary graph edits keep surviving annotations',()=>{
 const {store,teacher,student,course,index,draft,apply,save}=fixture();
 const original=structuredClone({store,index,draft});
 const merged=apply(draft,'merge',merge);
 const saved=save(merged),c=saved.courses[0];
 assert.deepEqual({store,index,draft},original);
 assert.equal(merged.review.revision,0);
 assert.equal(c.studioReview.revision,1);
 assert.equal(c.knowledgeModel.revision,1);
 assert.equal(saved.audits.length,store.audits.length+1);
 assert.equal(saved.audits[0].actorId,teacher.id);
 const {model,review}=reviewDraft(c);
 const [point]=review.points;
 assert.deepEqual(model.entities,[{id:point.id,name:merge.name,description:merge.description}]);
 assert.deepEqual(point.aliases,merge.aliases);
 assert.equal(point.conditions,merge.conditions);
 assert.equal(point.counterexample,merge.counterexample);
 assert.deepEqual(point.sources,index.chapters.slice(0,2).map(({material,section,focus})=>
  ({material,assetId:course.materialAssets[material].id,section,focus})));
 for(const chapter of index.chapters.slice(0,2))assert.equal(reviewPoint(c,{model,review},chapter),point);
 assert.equal(reviewPoint(c,{model,review},{...index.chapters[0],focus:'另一段话。'}),undefined);
 const scope={scope:'course',courseId:c.id,user:teacher};
 assert.deepEqual(readKnowledgeModel(saved,{...scope,user:student}),model);
 model.entities[0].name='模型表示方法';
 const renamed=saveKnowledgeModel(saved,scope,model);
 const after=reviewDraft(renamed.courses[0]);
 assert.equal(after.review.revision,2);
 assert.deepEqual(after.review.points,[point]);
 assert.equal(after.model.entities[0].name,'模型表示方法');
 assert.equal(c.knowledgeModel.entities[0].name,'模型');
 const removed=saveKnowledgeModel(renamed,scope,{revision:2,entities:[],relations:[]});
 assert.deepEqual(reviewDraft(removed.courses[0]).review.points,[]);
});

test('splitting moves just the requested source and editing never mutates a prior draft',()=>{
 const {apply,draft,course,index}=fixture();
 let grouped=apply(draft,'merge',merge);
 grouped=apply(grouped,'merge',{to:4});
 const split=apply(grouped,'split',{other:'Model'});
 const [a,b]=split.review.points;
 assert.equal(grouped.review.points[0].sources.length,3);
 assert.equal(a.sources.length,2);
 assert.equal(b.sources.length,1);
 assert.equal(reviewPoint(course,split,index.chapters[3]),a);
 assert.equal(a.sources[1].focus,'');
 assert.equal(reviewPoint(course,split,index.chapters[1]),b);
 assert.equal(reviewPoint(course,split,index.chapters[2]),undefined);
 const edited=apply(split,'edit',{from:2,name:'另外一个知识点',description:'不同语境。',aliases:['Term']});
 assert.equal(edited.model.entities[1].name,'另外一个知识点');
 assert.equal(split.model.entities[1].name,'Model');
 assert.deepEqual(edited.review.points[1].aliases,['Term']);
 const changed=apply(split,'require',{kind:'infer',other:'学习模型'});
 assert.equal(changed.model.entities[1].name,'学习模型');
 assert.equal(changed.model.entities[1].id,b.id);
 assert.throws(()=>apply(split,'edit',{from:3}),/先确认/);
 assert.throws(()=>apply(grouped,'require',{kind:'infer'}),/不同/);
 assert.throws(()=>apply(grouped,'reject'),/拆分/);
 assert.throws(()=>apply(draft,'split'),/重名/);
});

test('rejections are symmetric only for same/related and remove only the matching suggested prerequisite',()=>{
 const {course,index,draft,apply,save}=fixture();
 const check=(d,kind,from=1,to=2)=>isReviewDeclined(course,d,index,{from,to,kind});
 for(const kind of ['same','related','infer']){
  const rejected=apply(draft,'reject',{kind,...merge});
  assert.equal(check(rejected,kind),true);
  assert.equal(check(rejected,kind,2,1),kind!=='infer');
  assert.equal(rejected.model.entities.length,0);
  assert.deepEqual(apply(rejected,'undoReject',{kind}),draft);
  assert.deepEqual(apply(rejected,'reject',{kind}),rejected);
 }
 const rejected=apply(draft,'reject',{kind:'infer'});
 const first=apply(rejected,'require',{kind:'infer',name:'模型',other:'模型训练'});
 assert.equal(check(first,'infer'),false);
 const linked=apply(first,'require',{kind:'infer',from:2,to:3});
 assert.equal(linked.model.relations.length,2);
 assert.throws(()=>apply(linked,'require',{kind:'infer',from:3,to:1}),/循环/);
 const persisted=save(linked),savedCourse=persisted.courses[0];
 const correction=applyReview(savedCourse,reviewDraft(savedCourse),index,{action:'reject',from:1,to:2,kind:'infer'});
 assert.deepEqual(correction.model.relations,[linked.model.relations[1]]);
 assert.equal(correction.review.declined.length,1);
 assert.equal(saveStudioReview(persisted,activeUser(persisted,'T001'),course.id,correction).courses[0].knowledgeModel.revision,2);
});

test('prerequisite corrections follow both entities across chapters without clearing reverse or unrelated verdicts',()=>{
 const {course,index,draft,apply,save}=fixture();
 const left=apply(draft,'merge',{from:1,to:3,name:'基础'});
 const both=apply(left,'merge',{from:2,to:4,name:'进阶'});
 const alias={from:3,to:4,kind:'infer'};
 const reverse={from:4,to:3,kind:'infer'};
 const related={...alias,kind:'related'};
 const prior=apply(apply(apply(both,'reject',alias),'reject',reverse),'reject',related);
 const approved=apply(prior,'require',{kind:'infer'});
 const check=(state,decision)=>isReviewDeclined(course,state,index,decision);
 assert.equal(check(approved,alias),false);
 assert.equal(check(approved,reverse),true);
 assert.equal(check(approved,related),true);
 const corrected=apply(approved,'reject',alias);
 assert.equal(check(corrected,alias),true);
 assert.equal(corrected.model.relations.length,0);
 const saved=save(corrected).courses[0];
 assert.deepEqual(reviewDraft(saved).review.declined,corrected.review.declined);
 const reapproved=apply(corrected,'require',{from:1,to:4,kind:'infer'});
 assert.equal(check(reapproved,alias),false);
 assert.equal(reapproved.model.relations.length,1);
 // An ordinary graph edit can also establish the relationship afterwards.
 const [a,b]=saved.knowledgeModel.entities;
 saved.knowledgeModel.relations.push({id:'manual',source:a.id,target:b.id,relation:'依赖'});
 saved.knowledgeModel.revision++;
 const updated=reviewDraft(saved);
 assert.equal(isReviewDeclined(saved,updated,index,alias),false);
 assert.equal(isReviewDeclined(saved,updated,index,reverse),true);
 assert.throws(()=>applyReview(saved,updated,index,{...alias,action:'reject'}),/已有人工依赖/);
});

test('existing manual edges cannot be silently declined or removed, and quiz bindings survive review',()=>{
 const {course,apply,save}=fixture();
 const left={id:'manual-A',name:'人工智能',description:'手工录入',quiz:{point:'人工智能基本概念',questionIds:['seed-q1']}};
 const right={id:'manual-B',name:'大语言模型',description:''};
 const edge={id:'manual',source:left.id,target:right.id,relation:'先修'};
 course.knowledgeModel={revision:4,entities:[left,right],relations:[edge]};
 const linked=apply(reviewDraft(course),'require',{name:left.name,other:right.name,kind:'infer'});
 assert.deepEqual(linked.model,course.knowledgeModel);
 assert.throws(()=>apply(linked,'reject',{kind:'infer'}),/已有人工依赖/);
 assert.deepEqual(linked.model.relations,[edge]);
 assert.deepEqual(linked.review.declined,[]);
 const invalid=structuredClone(linked);
 const [from,to]=invalid.review.points.map(p=>p.sources[0]);
 invalid.review.declined.push({from,to,kind:'infer'});
 assert.throws(()=>save(invalid),/已有人工依赖/);
 const merged=apply(linked,'merge');
 assert.deepEqual(merged.model.entities,[left,right]);
 assert.deepEqual(save(merged).courses[0].knowledgeModel.entities,[left,right]);
 const changed=structuredClone(merged);
 delete changed.model.entities[0].quiz;
 assert.throws(()=>save(changed),/自测题/);
 changed.model.entities[0]=left;
 changed.model.relations=[];
 assert.throws(()=>save(changed),/人工关系/);
});

test('saved merges, splits and re-merges keep a single verdict and free a discarded label for reuse',()=>{
 const {store,course,index,teacher}=fixture();
 let next=store;
 const pair={kind:'same',from:1,to:2};
 function act(action,fields){
  const current=next.courses[0];
  const result=applyReview(current,reviewDraft(current),index,{...pair,action,...fields});
  next=saveStudioReview(next,teacher,course.id,result);
  const after=reviewDraft(next.courses[0]);
  assert.equal(isReviewDeclined(next.courses[0],after,index,pair),action==='split');
  return after;
 }
 const split=act('split',{name:'表示',other:'表示学习'});
 const merged=act('merge',{name:'表示学习'});
 assert.equal(merged.model.entities.length,1);
 assert.equal(merged.model.entities[0].id,split.model.entities[1].id);
 assert.equal(merged.review.points[0].sources.length,2);
 const again=act('split',{name:'表示学习',other:'表示'});
 assert.equal(again.model.entities.length,2);
 assert.equal(again.review.declined.length,1);
 const combined=act('merge',{name:'统一表示'});
 assert.equal(combined.review.declined.length,0);
 assert.deepEqual(combined.model.entities.map(e=>e.name),['统一表示']);
 assert.equal(act('edit',{name:'表示'}).model.entities[0].name,'表示');
});

test('course, account, assignment and revision are rechecked before an audited graph write',()=>{
 const {store,teacher,student,course,draft,apply,save}=fixture();
 const merged=apply(draft,'merge',merge);
 for(const actor of [student,activeUser(store,'A001'),{...student,role:'教师端'}])
  assert.throws(()=>saveStudioReview(store,actor,course.id,merged),/无权/);
 const disabled=structuredClone(store);
 disabled.users.find(u=>u.id===teacher.id).status='停用';
 assert.throws(()=>saveStudioReview(disabled,teacher,course.id,merged),/无权/);
 const reassigned=structuredClone(store);
 reassigned.courses[0].teacherIds=[];
 assert.throws(()=>saveStudioReview(reassigned,teacher,course.id,merged),/无权/);
 const persisted=save(merged);
 assert.throws(()=>saveStudioReview(persisted,teacher,course.id,merged),/已更新/);
 const foreign=structuredClone(merged);
 foreign.review.courseId=999;
 assert.throws(()=>save(foreign),/当前教学班/);
 const copied={...persisted.courses[0],id:999};
 assert.deepEqual(reviewDraft(copied).review.points,[]);
 const extra={...store.classes[0],id:'C99',name:'新教学班',studentIds:[]};
 const expanded=saveCourseTeachingPlans({...persisted,classes:[...store.classes,extra]},teacher,course.id,
  [{classId:extra.id,start:'',end:''}]);
 const other=expanded.courses.find(c=>c.classId===extra.id);
 assert.ok(other);
 assert.equal(other.knowledgeModel,undefined);
 assert.equal(other.studioReview,undefined);
});

test('source version replacement drops only affected bindings and old decisions do not leak to a new file',()=>{
 const {store,course,teacher,index,draft,apply,save}=fixture();
 const split=apply(draft,'split',{name:'表示',other:'表示学习'});
 const saved=save(split);
 const current=saved.courses[0],material=course.materials[0];
 const stale=reviewDraft(current);
 current.materialAssets={...current.materialAssets,[material]:{...current.materialAssets[material],id:'replacement'}};
 assert.throws(()=>saveStudioReview(saved,teacher,course.id,stale),/资料已变更/);
 assert.throws(()=>applyReview(current,stale,index,{kind:'same',from:1,to:2,action:'merge'}),/资料已变更/);
 const next=reviewDraft(current);
 assert.equal(next.model.entities.length,2);
 assert.deepEqual(next.review.points,[split.review.points[1]]);
 assert.deepEqual(next.review.declined,[]);
 assert.equal(reviewPoint(current,stale,index.chapters[0]),undefined);
 current.materials=[];
 assert.deepEqual(reviewDraft(current).review.points,[]);
 assert.equal(store.courses[0].materials.length,3);
});

test('bad metadata, ambiguous chapters and invalid graph edits fail closed',()=>{
 const {course,index,draft,apply,save}=fixture();
 const split=apply(draft,'split',{name:'甲',other:'乙'});
 for(const change of [
  d=>d.review.points[0].aliases=['Ａ','a'],
  d=>d.review.points[0].conditions='长'.repeat(501),
  d=>d.review.points[0].counterexample='长'.repeat(501),
  d=>d.review.points[0].sources[0].private='student',
  d=>d.review.points[0].id='orphan',
  d=>d.review.points[1].sources=d.review.points[0].sources,
  d=>d.review.declined.push(d.review.declined[0]),
  d=>d.review.declined[0].kind='wrong',
  d=>d.review.declined[0].to.assetId='replaced',
  d=>d.model.entities[1].name='甲',
  d=>d.model.entities[1].keyword='其他图谱'
 ]){
  const invalid=structuredClone(split);
  change(invalid);
  assert.throws(()=>save(invalid));
 }
 const ambiguous={...index,chapters:[...index.chapters,{...index.chapters[0],id:5}]};
 assert.throws(()=>applyReview(course,draft,ambiguous,{action:'merge',kind:'same',from:1,to:2}),/无法区分/);
 assert.throws(()=>apply(draft,'merge',{to:1}),/不同章节/);
 assert.throws(()=>apply(draft,'merge',{from:999}),/章节/);
 assert.throws(()=>apply(split,'merge',{from:3,to:4,name:'甲'}),/其他章节/);
 assert.throws(()=>reviewDraft({...course,knowledgeModel:{revision:1,entities:[],relations:[{}]}}));
});
