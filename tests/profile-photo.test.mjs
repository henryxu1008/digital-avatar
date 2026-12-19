import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {saveStudentProfile} from '../src/student-profile.ts';
import {saveTeacherProfile} from '../src/teacher-profile.ts';
import {validProfilePhoto,profilePhotoFileIssue,PROFILE_PHOTO_MAX_BYTES} from '../src/profile-photo.ts';

test('profile photos are bounded and only accept raster data URLs',()=>{
 assert.equal(validProfilePhoto('data:image/webp;base64,YWJj'),true);
 assert.equal(validProfilePhoto('https://example.com/photo.png'),false);
 assert.equal(validProfilePhoto('data:image/svg+xml;base64,YWJj'),false);
 assert.ok(profilePhotoFileIssue({name:'photo.png',type:'image/png',size:PROFILE_PHOTO_MAX_BYTES+1}));
 assert.ok(profilePhotoFileIssue({name:'photo.svg',type:'image/svg+xml',size:100}));
});
test('student and teacher photos persist, can be removed, and respect profile conflicts',()=>{
 let s=seedStore();const student=activeUser(s,'S001'),teacher=activeUser(s,'T001'),photo='data:image/webp;base64,YWJj';
 s=saveStudentProfile(s,student,{...student,profilePhoto:photo},student);
 assert.equal(activeUser(s,student.id).profilePhoto,photo);
 assert.equal(saveStudentProfile(s,student,{...student,name:'新姓名'},student),s);
 const current=activeUser(s,student.id);
 s=saveStudentProfile(s,current,{...current,profilePhoto:''},current);
 assert.equal(activeUser(s,student.id).profilePhoto,undefined);
 s=saveTeacherProfile(s,teacher,{...teacher,profilePhoto:photo},teacher);
 assert.equal(activeUser(s,teacher.id).profilePhoto,photo);
 assert.equal(saveTeacherProfile(s,teacher,{...teacher,profilePhoto:'https://example.com/a.png'}),s);
});
