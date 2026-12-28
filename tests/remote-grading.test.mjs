import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {checkedGrade} from '../src/remote-teaching/grading.ts';

const first=randomUUID(),second=randomUUID();
const work={status:'待批阅',revision:3,items:[{id:first,max:66.67},{id:second,max:33.33}]};
const fields={得分1:' 0 ',评语1:' 缺少过程 ',得分2:'33.33',公开2:'是',总评:' 核对推导 '};

test('grading keeps explicit zero and binds the numbered draft to the current paper IDs',()=>{
 const review=checkedGrade(work,fields);
 assert.deepEqual(review,{score:33.33,body:{expectedRevision:3,comment:'核对推导',grades:{
  [first]:{awarded:0,comment:'缺少过程',releaseAnswer:false},
  [second]:{awarded:33.33,comment:'',releaseAnswer:true},
 }}});
 assert.equal(checkedGrade(work,{...fields,得分1:'66.67'}).score,100);
});

test('missing scores never become zero and invalid or duplicate item IDs block grading',()=>{
 for(const 得分1 of [undefined,'','  ','abc','-1','0.001','66.68'])
  assert.equal(checkedGrade(work,{...fields,得分1}),undefined);
 assert.equal(checkedGrade(work,{...fields,评语1:'  '}),undefined);
 for(const id of ['',first,'not-an-item-id'])
  assert.equal(checkedGrade({...work,items:[work.items[0],{id,max:33.33}]},fields),undefined);
});

test('publication checks the saved grades and ignores local edits made after saving',()=>{
 const {body,score}=checkedGrade(work,fields);
 const saved={status:'待发布',revision:4,score,comment:body.comment,
  items:work.items.map(q=>({...q,...body.grades[q.id]}))};
 const review=checkedGrade(saved,{得分1:'66.67',公开1:'是',总评:'旧草稿'});
 assert.deepEqual(review,{body:{...body,expectedRevision:4},score});
 assert.equal(checkedGrade({...saved,score:34},fields),undefined);
 assert.equal(checkedGrade({...saved,items:[work.items[0],saved.items[1]]},fields),undefined);
 assert.equal(checkedGrade({...saved,status:'已发布'},fields),undefined);
});
