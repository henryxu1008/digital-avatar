import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {assignmentReviewItems,parseAssignmentQuestion,matchesAssignmentQuestion} from '../shared/assignment-review.mjs';
import {reviewBatches,fillAdvice,estimate} from '../src/remote-teaching/assignment-advice.ts';
import {checkedGrade} from '../src/remote-teaching/grading.ts';

const item=(size=10)=>({id:randomUUID(),question:'题',type:'简答题',max:50,answer:'答'.repeat(size)});
const work={studentId:'S001',studentName:'学生甲',status:'待批阅',revision:2,items:[item(),item()]};
test('billable groups preserve whole answers in order and isolate an oversized item',()=>{
 const long={...work,items:[item(6000),item(6000),{...item(6000),question:'长'.repeat(6000)},item()]};
 const items=assignmentReviewItems(long);
 const {groups,skipped}=reviewBatches(items,{[items[1].itemId]:'答[已隐去]'});
 assert.deepEqual(skipped,[items[2].itemId]);
 assert.equal(groups.length,2);
 assert.ok(groups.every(q=>matchesAssignmentQuestion(long,q)&&estimate(q,{inputRate:'1',outputRate:'2'})>0));
 const results=groups.map(q=>parseAssignmentQuestion(q).items);
 assert.deepEqual(results,[[items[0]],[{...items[1],answer:'答[已隐去]'},items[3]]]);
 assert.equal(reviewBatches([],{}).groups.length,0);
 assert.equal(reviewBatches(Array.from({length:9},()=>({...items[3],itemId:randomUUID()})),{}).groups.length,2);
});
test('adoption fills only an empty score and public feedback, with A retaining sole grade construction',()=>{
 const fields={得分1:'0',评语1:'人工扣分',公开1:'是',总评:'人工总评'};
 const advice={itemId:work.items[1].id,score:38.75,feedback:'补充指标',reason:'教师私有',evidence:'答'};
 const next=fillAdvice(work,fields,advice);
 assert.deepEqual(next,{...fields,得分2:'38.75',评语2:'补充指标'});
 assert.equal(fillAdvice(work,{得分2:'0'},advice),undefined);
 assert.equal(fillAdvice(work,{评语2:'我先填的'},advice),undefined);
 assert.equal(fillAdvice(work,fields,{...advice,score:null}),undefined);
 assert.equal(fillAdvice(work,fields,{...advice,itemId:randomUUID()}),undefined);
 assert.equal(checkedGrade(work,fields),undefined);
 const grade=checkedGrade(work,next);
 assert.deepEqual(grade.body.grades[advice.itemId],{awarded:38.75,comment:'补充指标',releaseAnswer:false});
 assert.equal(grade.score,38.75);
 assert.doesNotMatch(JSON.stringify(grade),/教师私有|答/);
});
