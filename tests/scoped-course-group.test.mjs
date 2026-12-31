import {test} from 'node:test';
import assert from 'node:assert/strict';
import {scopedCourseGroup} from '../src/course-display.ts';
test('assignment and report scopes never link same-name courses without both an authorized group and term',()=>{
 const a={id:1,name:'A',courseGroupId:'g',semester:'2027T1'},b={...a,id:2};
 assert.equal(scopedCourseGroup(a,true),scopedCourseGroup(b,true));
 assert.notEqual(scopedCourseGroup(a,true),scopedCourseGroup({...b,semester:'2028T1'},true));
 for(const field of ['semester','courseGroupId'])assert.notEqual(scopedCourseGroup({...a,[field]:undefined},true),scopedCourseGroup({...b,[field]:undefined},true));
 assert.notEqual(scopedCourseGroup({...a,courseGroupId:undefined},false),scopedCourseGroup({...b,courseGroupId:undefined},false));
});
