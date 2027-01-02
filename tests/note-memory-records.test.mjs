import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {activeUser,recordCourseChat} from '../src/identity.ts';
import {documentSummary,recordKey,joinResource} from '../src/resource-body.ts';
import {buildChatReferences} from '../src/chat-references.ts';
import {canonicalNoteProfile,noteSourceAllowed,saveLearningNote,saveAgentChatNote,teacherPublishedNotesForStudent,removeLearningNote} from '../src/learning-notes.ts';
import {resourceAccess,resourceRows,resourceView,restrictResources} from '../src/resource-records.ts';
import {saveMemory,editMemoryContent,matchesMemoryText,setCourseMemoryEnabled,syncCourseLearningMemories} from '../src/avatar-memory.ts';
import {reference} from '../src/learning-summary.ts';

function summarize(kind,value){
 const cell={key:recordKey(kind,'S001',value.id),tag:'original',value};
 return {cell,row:documentSummary('project',cell)};
}

function studentCatalog(store,actor){
 const links=new Set(),resources=resourceAccess(store,actor,links);
 const scope={actor,owners:new Set([actor]),visitor:null,links,resources};
 const cells=new Map();
 for(const {key,value} of resourceRows(null,store,new Map())){
  const cell={key,value,tag:'one'};
  if(key.startsWith('doc-note:'))cell.value=documentSummary('local',cell);
  cells.set(key,cell);
 }
 return restrictResources(resourceView(store,cells,scope),scope);
}

test('the student catalog projects only current handouts without teacher snapshots and honors withdrawal',()=>{
 let s=legacySeedStore();
 const teacher=activeUser(s,'T001'),student=activeUser(s,'S001');
 const draft={courseId:1,classIds:['C01'],title:'定向复习',content:'复习提纲',studentIds:['S001'],publishedForStudents:true,
  chatSnapshot:{courseId:1,time:11,q:'原始教学问题',a:'内部批阅意见',mode:'课前预习',sources:[]}};
 s=saveLearningNote(s,teacher,draft);
 const note=s.personal.T001.learningNotes[0];
 s=saveLearningNote(s,teacher,{id:note.id,courseId:1,title:draft.title,content:'更新的复习提纲'});
 s=saveLearningNote(s,teacher,{courseId:1,classIds:['C01'],title:'教师私有标题',content:'内部资料'});
 const visible=studentCatalog(s,student.id),[row]=teacherPublishedNotesForStudent(visible,student,1);
 assert.equal(row.content,'更新的复习提纲');
 assert.doesNotMatch(JSON.stringify(visible.personal.T001.learningNotes),/原始教学问题|内部批阅意见|教师私有标题|内部资料|__learningRef/);
 assert.deepEqual(teacherPublishedNotesForStudent(visible,student,3),[]);
 for(const other of ['S002','S003'])assert.equal(studentCatalog(s,other).personal.T001.learningNotes,undefined);
 const replaced={...s,courses:s.courses.map(c=>c.id===1?{...c,teacherIds:[]}:c)};
 assert.equal(studentCatalog(replaced,student.id).personal.T001.learningNotes,undefined);
 s=removeLearningNote(s,teacher,note.id);
 assert.equal(Object.hasOwn(s.personal.T001,'publishedStudentMaterials'),false);
 assert.equal(studentCatalog(s,student.id).personal.T001.learningNotes,undefined);
});

test('deleting a canonical note does not recreate legacy handouts and retains valid siblings',()=>{
 let s=legacySeedStore();const teacher=activeUser(s,'T001');
 s=saveLearningNote(s,teacher,{courseId:1,classIds:['C01'],title:'待撤回资料',content:'原始说明',publishedForStudents:true});
 const profile=s.personal.T001,note=profile.learningNotes[0];
 const empty=canonicalNoteProfile({...profile,publishedStudentMaterials:undefined});
 assert.equal(Object.hasOwn(empty,'publishedStudentMaterials'),false);
 assert.deepEqual(empty.learningNotes,profile.learningNotes);
 for(const bad of [null,{},'broken legacy data'])assert.throws(()=>canonicalNoteProfile({...profile,publishedStudentMaterials:bad}),/导入的讲义格式无效/);
 assert.throws(()=>canonicalNoteProfile({...profile,publishedStudentMaterials:[{id:'invalid',publishedForStudents:true}]}),/导入的讲义格式无效/);
 const sibling={...note,id:'legacy-sibling',title:'单独保留资料',content:'保留正文'};
 s.personal.T001={...profile,publishedStudentMaterials:[note,sibling]};
 const next=removeLearningNote(s,teacher,note.id),current=next.personal.T001;
 assert.equal(Object.hasOwn(current,'publishedStudentMaterials'),false);
 assert.equal(current.learningNotes.some(item=>item.id===note.id),false);
 assert.equal(current.learningNotes.find(item=>item.id===sibling.id)?.content,sibling.content);
 assert.equal(teacherPublishedNotesForStudent(studentCatalog(next,'S001'),activeUser(s,'S001'),1).some(item=>item.id===sibling.id),true);
});

test('projected note preserves original verification, rejects mismatches, private answers and a lossy edit',()=>{
 let s=legacySeedStore();
 const student=activeUser(s,'S001'),turn={q:'独立原问题',a:'独立原回答',reusable:true};
 s.personal.S001.agentChats={helper:[turn]};
 s=saveAgentChatNote(s,student,'helper',0);
 const p=s.personal.S001,original={...p.learningNotes[0],title:'整理后的内容',content:'仅保留笔记'};
 const {cell,row}=summarize('note',original);
 p.learningNotes=[row];
 assert.doesNotMatch(JSON.stringify(row),/独立原问题|独立原回答/);
 assert.equal(noteSourceAllowed(s,student,row),true);
 assert.deepEqual(buildChatReferences(p).agentNotes,[row.id]);
 assert.equal(saveLearningNote(s,student,{id:row.id,title:'修改',content:'新正文'}),s);
 assert.deepEqual(joinResource(row,cell).agentSnapshot,original.agentSnapshot);
 assert.equal(joinResource(row,cell).content,original.content);
 assert.throws(()=>joinResource(row,{...cell,tag:'changed'}));
 turn.a='原回答已变更';
 assert.equal(noteSourceAllowed(s,student,row),false);
 assert.deepEqual(buildChatReferences(p).agentNotes,[]);
 turn.a='【本人课程学习记忆】敏感内容';
 const restricted={...original,agentSnapshot:{...original.agentSnapshot,a:turn.a}};
 assert.equal(noteSourceAllowed(s,student,restricted),false);
 assert.equal(noteSourceAllowed(s,student,summarize('note',restricted).row),false);
});

test('memory digest keeps duplicate checks correct and an explicit edit detaches the old reference',()=>{
 let s=legacySeedStore();
 const u=activeUser(s,'S001'),input={scope:'用户级',enabled:true,title:'手动偏好',content:'我喜欢图示'};
 s=saveMemory(s,u,input);
 const p=s.personal.S001,{row}=summarize('memory',p.memories[0]);
 p.memories=[row];
 assert.equal(row.content,'');
 assert.equal(reference(row).preview,undefined);
 assert.equal(saveMemory(s,u,input),s);
 const changed=editMemoryContent(s,u,row.id,row.title,'我喜欢算例').personal.S001.memories[0];
 assert.equal(reference(changed),undefined);
 assert.equal(matchesMemoryText(changed,'我喜欢算例'),true);
 assert.equal(matchesMemoryText(changed,input.content),false);
});

test('retired course memory stays available as an original record but never changes new chat or its evidence',()=>{
 const s=legacySeedStore(),u=activeUser(s,'S001');
 const original={id:'archived',scope:'用户级',courseId:1,title:'历史学习记录',content:'只属于旧记忆的词条',
  source:'学习记录',sourceRefs:['course:1:original'],enabled:true,createdAt:'2026-01-01',updatedAt:'2026-01-01'};
 const {row,cell}=summarize('memory',original);
 s.personal.S001.memories=[row];
 const history=[{id:'course-summary-old',courseId:1,turnIds:[1],sources:[],createdAt:'2026-01-01',status:'已完成',method:'本地原文摘录',content:'原摘要'}];
 s.personal.S001.courseSummaryTasks=history;
 assert.equal(setCourseMemoryEnabled(s,u,1,true),s);
 assert.equal(syncCourseLearningMemories(s,u,1,[{point:'新证据',ref:'new'}]),s);
 const input={q:'例题',courseId:1,mode:'课后复习',sources:[s.courses[0].materials[0]]};
 const next=recordCourseChat(s,u,input);
 assert.notEqual(next,s);
 assert.doesNotMatch(next.personal.S001.courseChats.at(-1).a,/本人课程学习记忆|只属于旧记忆的词条/);
 assert.equal(next.personal.S001.courseSummaryTasks,history);
 // The historical resource reader derives a display-only learning point; all original fields must survive unchanged.
 assert.deepEqual(joinResource(next.personal.S001.memories[0],cell),{...original,learningPoint:original.content});
 assert.equal(next.personal.S001.memories.length,1);
});
