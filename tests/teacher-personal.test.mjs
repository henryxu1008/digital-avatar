import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {activeUser,scopedState,saveClass,recordCourseChat,visibleCourseChats} from '../src/identity.ts';
import {saveAvatarProfile,ownAvatar,testAvatar} from '../src/personal-avatar.ts';
import {saveKnowledge,knowledgeFor,addKnowledgeEntry} from '../src/personal-knowledge.ts';
import {saveLearningNote,notesFor} from '../src/learning-notes.ts';
import {saveSkill,skillsFor} from '../src/student-skills.ts';
import {saveMemory,memoriesFor} from '../src/avatar-memory.ts';
import {createRoom,roomsFor,sendRoomMessage,eligibleRoomStudents} from '../src/discussion-rooms.ts';
import {navigation,parseRoute,routeHash} from '../src/navigation.ts';

test('teacher personal workspace is independent of teaching permissions and other accounts',()=>{
 let s=seedStore();const teacher=activeUser(s,'T001'),other=activeUser(s,'T002'),student=activeUser(s,'S001'),admin=activeUser(s,'A001');
 for(const p of ['AI学习工作台','我的分身','群聊','知识库','技能库','记忆管理','学习笔记','学习产物','沙盒工作区','个人积分','实验积分'])assert.equal(parseRoute(routeHash('教师端',p))?.page,p==='实验积分'?'课程积分发放':p);
 assert.equal(navigation['教师端'].find(g=>g.title==='积分管理').pages[0].title,'课程积分发放');
 s=saveAvatarProfile(s,teacher,{name:'备课分身',intro:'个人助手',visibility:'仅自己'});
 const id=s.personal[teacher.id].avatars[0].id;
 assert.equal(scopedState(s,teacher).avatars[0].id,id);
 assert.equal(ownAvatar(s,student,id),undefined);assert.equal(testAvatar(s,other,id,'问题'),undefined);
 s=saveKnowledge(s,teacher,{name:'备课资料',intro:''});const k=knowledgeFor(s,teacher)[0];
 s=addKnowledgeEntry(s,teacher,k.id,{sourceType:'手工文本',title:'测试',content:'个人备课资料'});
 assert.equal(knowledgeFor(s,student).some(x=>x.id===k.id),false);
 s=saveLearningNote(s,teacher,{title:'备课记录',content:'教学目标',courseId:1});
 assert.equal(notesFor(s,teacher)[0].title,'备课记录');assert.equal(notesFor(s,other).length,0);
 s=saveMemory(s,teacher,{scope:'用户级',title:'偏好',content:'使用案例',enabled:true});
 assert.equal(memoriesFor(s,teacher).length,1);assert.equal(memoriesFor(s,student).length,0);
 assert.equal(saveAvatarProfile(s,admin,{name:'管理员分身',intro:'',visibility:'仅自己'}),s);
 const source=s.courses.find(c=>c.id===1).materials[0];
 assert.equal(recordCourseChat(s,other,{courseId:1,q:'问题',mode:'课堂答疑',sources:[source]}),s);
 assert.equal(visibleCourseChats(s,student,1).length,0);
 const room=createRoom(s,teacher,[],{name:'备课讨论',courseId:1,studentIds:[student.id],agentIds:[]});
 assert.ok(room.id);s=sendRoomMessage(room.store,teacher,[],room.id,'讨论内容');
 assert.ok(roomsFor(s,student,[]).some(r=>r.id===room.id));assert.equal(roomsFor(s,other,[]).some(r=>r.id===room.id),false);
 assert.ok(eligibleRoomStudents(s,student,1).some(u=>u.id===teacher.id));
});

test('local teacher course study remains free and private',()=>{
 let s=seedStore();const teacher=activeUser(s,'T001'),student=activeUser(s,'S001'),other=activeUser(s,'T002');
 const course=s.courses.find(c=>c.id===1),input={courseId:1,q:'备课问题',mode:'课堂答疑',sources:[course.materials[0]]};
 s={...s,personal:{...s.personal,[teacher.id]:{...s.personal[teacher.id],points:5,ledger:[{id:1,amount:5,reason:'测试积分'}]}}};
 const next=recordCourseChat(s,teacher,input);
 assert.equal(next.personal[teacher.id].points,5);
 assert.deepEqual(next.personal[teacher.id].ledger,s.personal[teacher.id].ledger);
 assert.equal(visibleCourseChats(next,teacher,1).length,1);
 assert.equal(visibleCourseChats(next,student,1).length,0);
 assert.equal(visibleCourseChats(next,other,1).length,0);
 assert.equal(next.personal[student.id],s.personal[student.id]);
});
