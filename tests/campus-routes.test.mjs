import assert from 'node:assert/strict';
import test from 'node:test';
import {teachingMode} from '../src/teaching-mode.ts';
import {campusPath,readCampusView} from '../src/remote-teaching/routes.ts';

const teacher={role:'教师端',courses:[{id:5,phase:'进行中'},{id:11,phase:'已结束'}]};
const student={...teacher,role:'学生端'};

test('campus and remote deployments never load the demo through a role URL or query',()=>{
 for(const path of ['/','/student/assignments','/teacher/assignments']){
  assert.equal(teachingMode('campus',path,'?teaching=demo'),'campus');
  assert.equal(teachingMode('remote',path,'?teaching=campus'),'remote');
  assert.equal(teachingMode(undefined,path,'?teaching=campus'),'campus');
  assert.equal(teachingMode(undefined,path,''),'demo');
 }
 assert.equal(teachingMode('campus','/teaching',''),'remote');
 assert.equal(teachingMode('campus','/teaching/courses/5/assignments','?teaching=campus'),'remote');
 assert.equal(teachingMode('campus','/','?teaching=remote'),'remote');
});

test('campus URLs select only authorized courses and never persist the private work or student',()=>{
 for(const preview of [true,false]){
  const path=campusPath(teacher,{courseId:11,page:901},preview);
  assert.equal(path,'/teacher/assignments?'+(preview?'teaching=campus&':'')+'course=11');
  const url=new URL(path,'https://school.test');
  assert.deepEqual(readCampusView(teacher,url.pathname,url.search),{courseId:11,page:'list'});
  assert.deepEqual(readCampusView(student,url.pathname,url.search),{courseId:5,page:'list'});
 }
 assert.deepEqual(readCampusView(student,'/student/assignments','?course=99'),{courseId:5,page:'list'});
 assert.deepEqual(readCampusView({...student,courses:[]},'/student/assignments','?course=11'),{courseId:undefined,page:'list'});
 assert.equal(readCampusView(teacher,'/teacher/assignments','?course=5&view=new-assignment').page,'batch');
 assert.equal(readCampusView(teacher,'/teacher/assignments','?course=11&view=new-assignment').page,'list');
 assert.equal(readCampusView(student,'/student/assignments','?course=5&view=new-assignment').page,'list');
});
