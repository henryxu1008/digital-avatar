import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {
 buildPaper,gradePaper,projectAssignmentItems,validateAnswers,
} from '../shared/assignment-rules.ts';
import {snapshotQuestions,studentWork} from '../src/assignment-items.ts';

function fixture(){
 const source={
  id:'q',version:3,enabled:true,courseId:1,question:'请选择',options:['乙','甲'],correct:1,
  explanation:'解析',material:'讲义',point:'知识点',
 };
 const questions=[
  {question:'旧题干',max:33.33,sourceQuestion:{id:'q',version:3},referenceAnswer:'旧答案',options:['甲','乙']},
  {question:'多选',type:'多选题',max:33.33,options:['一','二','三']},
  {question:'描述',max:33.34,referenceAnswer:'参考',explanation:'示例'},
 ];
 const paper=buildPaper(questions,['讲义'],()=>source,randomUUID);
 const [one,two,three]=paper.map(item=>item.id);
 const answers={[one]:'甲',[two]:'["二","一"]',[three]:' 描述 '};
 const grades={
  [one]:{awarded:33.33,comment:'',releaseAnswer:true},
  [two]:{awarded:33.33,comment:'',releaseAnswer:false},
  [three]:{awarded:0.29,comment:' 需补全 ',releaseAnswer:false},
 };
 return {source,questions,paper,one,two,three,answers,grades};
}

test('bank snapshots use immutable ordered choices, authorized materials and exact integer points',()=>{
 const {source,questions,paper}=fixture();
 const local=snapshotQuestions({quizQuestions:[source]},{id:1,materials:['讲义']},questions);
 const detail=projectAssignmentItems(paper,null,null,false,false);
 assert.deepEqual(local.map(({id,...item})=>item),detail.map(({id,...item})=>item));
 assert.deepEqual(paper.map(q=>q.maxUnits),[3333,3333,3334]);
 assert.ok(paper.every(q=>!('max' in q)));
 assert.equal(buildPaper(questions,[],()=>source,randomUUID),undefined);
 assert.equal(buildPaper(questions,['讲义'],()=>({...source,version:4}),randomUUID),undefined);
 assert.equal(buildPaper(questions,['讲义'],()=>undefined,randomUUID),undefined);
 for(const max of [33.331,33.32,33.34,Number.NaN]){
  assert.equal(buildPaper([{...questions[0],max},...questions.slice(1)],['讲义'],()=>source,randomUUID),undefined);
 }
 source.options.reverse();
 source.version++;
 source.question='已修改';
 assert.deepEqual(paper[0].options,['乙','甲']);
 assert.equal(paper[0].referenceAnswer,'甲');
 assert.equal(paper[0].question,'请选择');
 assert.deepEqual(paper[0].sourceQuestion,{id:'q',version:3});
});

test('answers and grades must match every item once with valid options, precision and deduction comments',()=>{
 const {paper,answers,grades,one,two,three}=fixture();
 assert.deepEqual(validateAnswers(paper,answers),{...answers,[three]:'描述'});
 assert.equal(validateAnswers(paper,{...answers,[one]:'不存在'}),undefined);
 assert.equal(validateAnswers(paper,{...answers,extra:'多余'}),undefined);
 assert.equal(validateAnswers(paper,{[one]:'甲',[two]:'["一"]',extra:'替换'}),undefined);
 for(const invalid of ['[]','["一","一"]','["四"]','[1]','一、二'])
  assert.equal(validateAnswers(paper,{...answers,[two]:invalid}),undefined);
 assert.equal(gradePaper(paper,{...grades,extra:grades[three]},''),undefined);
 for(const invalid of [{awarded:33.35},{awarded:0.291},{awarded:-1},{comment:' '},{releaseAnswer:'true'}])
  assert.equal(gradePaper(paper,{...grades,[three]:{...grades[three],...invalid}},''),undefined);
 const result=gradePaper(paper,grades,' 总评 ');
 assert.equal(result.scoreUnits,6695);
 assert.equal(result.comment,'总评');
 assert.deepEqual(result.grades[three],{awardedUnits:29,comment:'需补全',releaseAnswer:false});
});

test('local and remote student projections agree before and after selective release',()=>{
 const {paper,answers,grades}=fixture();
 const result=gradePaper(paper,grades,'总评');
 const teacher=projectAssignmentItems(paper,answers,result.grades,false,false);
 const before=projectAssignmentItems(paper,answers,result.grades,false,true);
 const after=projectAssignmentItems(paper,answers,result.grades,true,true);
 assert.deepEqual(before,studentWork({status:'待发布',items:teacher}).items);
 assert.deepEqual(after,studentWork({status:'已发布',items:teacher}).items);
 for(const item of before){
  assert.equal(item.answer,answers[item.id]);
  for(const key of ['referenceAnswer','explanation','comment','releaseAnswer','awarded','maxUnits','awardedUnits'])
   assert.ok(!(key in item));
 }
 assert.equal(after[0].referenceAnswer,'甲');
 assert.equal(after[0].explanation,'解析');
 assert.equal(after[2].awarded,0.29);
 assert.equal(after[2].comment,'需补全');
 assert.ok(!('explanation' in after[2])&&!('referenceAnswer' in after[2]));
 assert.equal(teacher[2].referenceAnswer,'参考');
});
