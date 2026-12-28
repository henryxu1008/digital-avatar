import assert from 'node:assert/strict';
import test from 'node:test';
import {activeUser,seedStore} from '../src/identity.ts';
import {courseKnowledgeGraph} from '../src/course-knowledge-graph.ts';
import {matchingLabelsFixture} from './teacher-activity-fixture.mjs';

function parentOf(graph,node,relation='包含'){
 const incoming=graph.edges.filter(e=>e.target===node.id);
 assert.equal(incoming.length,1);
 assert.equal(incoming[0].relation,relation);
 return graph.nodes.find(n=>n.id===incoming[0].source);
}

test('demo course collapses redundant levels and only links files with source metadata',()=>{
 const store=seedStore(),student=activeUser(store,'S001'),course=store.courses[0];
 const graph=courseKnowledgeGraph(store,student,course.id);
 const [root]=graph.nodes;
 assert.equal(root.kind,'课程');
 assert.equal(root.label,course.name);
 assert.equal(root.description,course.courseIntro);
 assert.equal(graph.nodes.length,6);
 const materials=graph.nodes.filter(n=>n.kind==='资料');
 assert.deepEqual(materials.map(n=>n.sourceId),course.materials);
 for(const file of materials)assert.equal(parentOf(graph,file),root);
 for(const q of store.quizQuestions.filter(q=>q.courseId===course.id)){
  const point=graph.nodes.find(n=>n.kind==='知识点'&&n.label===q.point);
  assert.deepEqual(point.questionIds,[q.id]);
  assert.equal(parentOf(graph,point,'考查').label,q.material);
 }
 const noFiles=courseKnowledgeGraph(store,student,4);
 assert.ok(noFiles.nodes.some(n=>n.kind==='资料'));
 assert.ok(noFiles.nodes.every(n=>!n.sourceId));
});

test('different books retain their own chapters and unassigned materials stay under the course',()=>{
 const store=seedStore(),course=store.courses[0];
 const [a,b,c]=course.materials;
 const chapter=a.replace(/\.pdf$/,'');
 course.materialOutline={
  [a]:{book:course.name,chapter},[b]:{book:course.name,chapter},[c]:{book:'补充教材',chapter}
 };
 course.materials.push('补充阅读.pdf');
 const graph=courseKnowledgeGraph(store,activeUser(store,'T001'),course.id);
 assert.equal(new Set(graph.nodes.map(n=>n.id)).size,graph.nodes.length);
 const [first,second,third,other]=graph.nodes.filter(n=>n.kind==='资料');
 const section=parentOf(graph,first),supplement=parentOf(graph,third);
 assert.equal(section.kind,'章节');
 assert.equal(section,parentOf(graph,second));
 assert.equal(supplement.label,section.label);
 assert.notEqual(section.id,supplement.id);
 assert.equal(parentOf(graph,section).kind,'教材');
 assert.equal(parentOf(graph,section).label,course.name);
 assert.equal(parentOf(graph,supplement).label,'补充教材');
 assert.equal(parentOf(graph,other),graph.nodes[0]);
});

test('enabled questions merge only within one point and material, with no answers or private attempts',()=>{
 const {store,teacher,first,second,unknown}=matchingLabelsFixture();
 const question=store.quizQuestions.find(q=>q.courseId===1&&q.point==='跨班知识点'&&q.material===first);
 store.quizQuestions.push(
  {...question,id:'additional',question:'PRIVATE_TEXT'},
  {...question,id:'paused',question:'PRIVATE_PAUSED',point:'PRIVATE_DISABLED',enabled:false}
 );
 const graph=courseKnowledgeGraph(store,teacher,1);
 assert.deepEqual(graph,courseKnowledgeGraph(store,activeUser(store,'S001'),1));
 assert.doesNotMatch(JSON.stringify(graph),/PRIVATE_|COURSE_QUESTION|TEACHER_EXPLANATION|paused/);
 const points=graph.nodes.filter(n=>n.label==='跨班知识点');
 assert.equal(points.length,2);
 const byFile=new Map(points.map(p=>[parentOf(graph,p,'考查').label,p.questionIds]));
 assert.deepEqual(byFile.get(first),[question.id,'additional']);
 assert.equal(byFile.get(second).length,1);
 assert.equal(parentOf(graph,graph.nodes.find(n=>n.label===unknown),'考查'),graph.nodes[0]);
 const shared=activeUser(store,'T101'),otherClass=courseKnowledgeGraph(store,shared,2);
 assert.ok(otherClass.nodes.some(n=>n.label==='跨班知识点'));
 const ids=new Set(graph.nodes.map(n=>n.id));
 assert.ok(otherClass.nodes.every(n=>!ids.has(n.id)));
});

test('course graphs recheck current account, enrollment and teaching assignment on every read',()=>{
 const store=seedStore(),student=activeUser(store,'S001'),teacher=activeUser(store,'T001');
 const empty={nodes:[],edges:[]};
 assert.deepEqual(courseKnowledgeGraph(store,activeUser(store,'A001'),1),empty);
 assert.deepEqual(courseKnowledgeGraph(store,student,2),empty);
 assert.deepEqual(courseKnowledgeGraph(store,teacher,2),empty);
 const disabled={...store,users:store.users.map(u=>({...u,status:'停用'}))};
 assert.deepEqual(courseKnowledgeGraph(disabled,student,1),empty);
 assert.deepEqual(courseKnowledgeGraph(disabled,teacher,1),empty);
 store.classes[0].studentIds=[];
 store.courses[0].teacherIds=[];
 assert.deepEqual(courseKnowledgeGraph(store,student,1),empty);
 assert.deepEqual(courseKnowledgeGraph(store,teacher,1),empty);
});
