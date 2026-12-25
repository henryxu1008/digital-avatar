import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {linkCourseAvatar,linkCourseAvatars,activeCourseAvatar} from '../src/course-avatar-link.ts';
import {studentAIMessages} from '../src/student-ai-qa.ts';

test('teacher links a private avatar directly to an authorized class course',()=>{
 const seed=legacySeedStore();
 const avatar={id:991,name:'教师私有分身',intro:'课程辅导',identity:'教师',style:'清晰',visibility:'仅自己'};
 const s={...seed,personal:{...seed.personal,T001:{...seed.personal.T001,avatars:[avatar]}},courses:seed.courses.map(c=>({...c,courseGroupId:'test-'+c.id}))};
 const teacher=activeUser(s,'T001'),student=activeUser(s,'S001');
 assert.equal(linkCourseAvatar(s,student,1,avatar.id),s);
 assert.equal(linkCourseAvatar(s,teacher,1,-1),s);
 const linked=linkCourseAvatar(s,teacher,1,avatar.id);
 assert.notEqual(linked,s);
 const link=activeCourseAvatar(linked,1);
 assert.equal(link.avatarId,avatar.id);
 assert.equal(linked.personal.T001.trainingProducts,s.personal.T001.trainingProducts);
 assert.ok(studentAIMessages('问题','课堂答疑',[],link.personality)[0].content.includes('课程分身设定'));
 assert.equal(linkCourseAvatar(linked,teacher,1,null).courses.find(c=>c.id===1).courseAvatar,undefined);
 const denied=linkCourseAvatars(s,teacher,[1,-1],avatar.id);
 assert.equal(denied,s);
 const batch=linkCourseAvatars(s,teacher,[1,1],avatar.id);
 assert.equal(activeCourseAvatar(batch,1).avatarId,avatar.id);
 assert.equal(batch.courses.filter(c=>c.courseAvatar).length,1);
});
