import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {coursePointerKey,rememberCourseTurn,pendingCourseTurn,forgetCourseTurn,stopCourseObservation} from '../src/school-course-pending.ts';
test('course reload retains an opaque receipt; explicit stop forgets only the active request',()=>{
 const entries=new Map();Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{setItem:(k,v)=>entries.set(k,v),getItem:k=>entries.get(k)??null,removeItem:k=>entries.delete(k)}});
 try {
  const actor={school:'school-a',role:'teacher',userId:'1'},course=10,key=coursePointerKey(actor,course);
  const original=randomUUID(),next=randomUUID(),a=new AbortController(),b=new AbortController();
  rememberCourseTurn(actor,course,original,undefined,a.signal);a.abort();
  assert.equal(pendingCourseTurn(actor,course).id,original); // Unmount/refresh, not an explicit stop.
  assert.deepEqual(Object.keys(JSON.parse(entries.get(key))).sort(),['at','id']);
  for(const other of [{...actor,userId:'2'},{...actor,school:'school-b'},{...actor,role:'student'}])assert.equal(pendingCourseTurn(other,course),undefined);
  assert.equal(pendingCourseTurn(actor,course+1),undefined);
  rememberCourseTurn(actor,course,next,undefined,b.signal);
  stopCourseObservation(actor,course,a.signal);forgetCourseTurn(actor,course,original);
  assert.equal(pendingCourseTurn(actor,course).id,next);
  stopCourseObservation(actor,course,b.signal);assert.equal(pendingCourseTurn(actor,course),undefined);
  rememberCourseTurn(actor,course,original,undefined,a.signal);assert.equal(pendingCourseTurn(actor,course),undefined);
  entries.set(key,JSON.stringify({id:original,at:Date.now()-25*3600000}));assert.equal(pendingCourseTurn(actor,course),undefined);
 } finally {delete globalThis.sessionStorage;}
 assert.doesNotThrow(()=>rememberCourseTurn({school:'a',role:'teacher',userId:'1'},1,randomUUID()));
});
