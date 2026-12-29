import assert from 'node:assert/strict';
import {parseArgs} from 'node:util';

const operations=9;
export const timeLimitSeconds=600;

// Input describes the synthetic class and its acceptance criteria. In
// particular no option can select a host, database, URL or credentials.
export function capacityTarget(args){
 const numeric={type:'string'};
 const {values,tokens}=parseArgs({args,tokens:true,options:{
  smoke:{type:'boolean'},students:numeric,teachers:numeric,levels:numeric,rounds:numeric,
  'min-duration-seconds':numeric,'p95-ms':numeric
 }});
 assert.equal(new Set(tokens.map(t=>t.name)).size,tokens.length,'Duplicate capacity option');
 function count(name,value,max){
  assert.ok(/^[1-9]\d*$/.test(value)&&Number(value)<=max,'Expected '+name+' between 1 and '+max);
  return Number(value);
 }
 const students=count('students',values.students??(values.smoke?8:96),256);
 const teachers=count('teachers',values.teachers??Math.min(students,values.smoke?2:8),Math.min(32,students));
 const levels=values.levels===undefined?(values.smoke?[1,4]:[1,8,16,32]).filter(n=>n<=students):
  values.levels.split(',').map(v=>count('level',v,Math.min(students,64)));
 assert.ok(levels.length<=8&&levels.every((n,i)=>!i||n>levels[i-1]),'Use up to eight increasing concurrency levels');
 return {students,teachers,levels,rounds:count('rounds',values.rounds??1,100),
  minDurationSeconds:values['min-duration-seconds']===undefined?0:count('min-duration-seconds',values['min-duration-seconds'],300),
  p95Ms:values['p95-ms']===undefined?null:count('p95-ms',values['p95-ms'],60_000),
  maxErrors:0,maxInconsistencies:0};
}

export function meetsDuration(target,observed){
 return observed.rounds>=target.rounds&&observed.measuredMs>=target.minDurationSeconds*1000;
}

// Verify every operation, grade and write. A partial run must never be
// promoted to a pass by a fast response or an average across phases.
export function capacityStatus(target,observed){
 const stages=target.levels.length*observed.rounds,grades=target.students*stages;
 if(!meetsDuration(target,observed)||observed.errors!==0||observed.inconsistencies!==0||
    !observed.worstP95||observed.verifiedStages!==stages||
    observed.requests!==operations*grades||observed.verifiedGrades!==grades||
    observed.receipts!==3*grades||observed.events!==3*grades||observed.p95Breaches!==0)return 'failed';
 return target.p95Ms===null?'measured':'passed';
}
