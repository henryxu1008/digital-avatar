import test from 'node:test';
import assert from 'node:assert/strict';
import {gradePractice,practiceFace} from '../server/teaching/practice-grading.ts';
import {practiceTypes} from '../shared/question-types.ts';
import {teachingDatabase} from './teaching-postgres.mjs';

const source=(type,fields)=>({
 id:'practice',type,version:1,question:'题目',point:'知识点',enabled:true,
 assignmentEnabled:true,selfTestEnabled:true,explanation:'校方解析',...fields,
});
const grade=(q,answer)=>gradePractice(null,q,answer);
const status=code=>error=>error.status===code;
const types=[
 [source('单选题',{options:['甲','乙'],correct:1}),'乙','甲','乙','1'],
 [source('多选题',{options:['甲','乙','丙'],correctAnswers:[2,0]}),'["丙","甲"]','["乙","甲"]','丙、甲','["甲","甲"]'],
 [source('判断题',{options:['正确','错误'],correct:0}),'正确','错误','正确','对'],
 [source('填空题',{blankAnswers:[['神经网络','ANN','Ann'],['模型']]}),'["Ann。","模 型"]','["模型","ANN"]','神经网络；模型','["模型"," "]'],
 [source('排序题',{options:['乙','丙','甲'],correctAnswers:[2,0,1]}),'["甲","乙","丙"]','["丙","甲","乙"]','甲 → 乙 → 丙','["甲","乙"]'],
 [source('连线题',{matchingLeft:['1','2'],matchingRight:['乙','甲'],correctAnswers:[1,0]}),'["甲","乙"]','["乙","甲"]','1 → 甲；2 → 乙','["乙","乙"]'],
];
test('the six non-numeric practice types grade complete answers, never malformed attempts or ineligible questions',async()=>{
 assert.deepEqual(types.map(([q])=>q.type),practiceTypes.filter(type=>type!=='计算题'));
 for(const [q,answer,wrong,expectedAnswer,bad] of types){
  const initial=structuredClone(q);
  const expected=q.type==='多选题'?'["甲","丙"]':answer;
  assert.deepEqual(await grade(q,answer),{answer:expected,isCorrect:true,expectedAnswer});
  assert.equal((await grade(q,wrong)).isCorrect,false);
  assert.doesNotMatch(JSON.stringify(practiceFace(q)),/correct|explanation|blankAnswers|answer|tolerance|校方解析/);
  for(const value of [bad,'','\0'])await assert.rejects(grade(q,value),status(400));
  for(const flags of [{enabled:false},{selfTestEnabled:false}])await assert.rejects(grade({...q,...flags},answer),status(409));
  assert.deepEqual(q,initial);
 }
 await assert.rejects(grade(source('简答题',{answer:'原文'}),'原文'),status(409));
 await assert.rejects(grade(source('多选题',{options:['甲','乙'],correctAnswers:[]}), '["甲"]'),status(409));
});

test('blank aliases apply per position, including one legacy alias list, and punctuation cannot merge numbers',async()=>{
 const old=source('填空题',{answer:'人工智能\nAI\nai'});
 assert.equal((await grade(old,'["ai"]')).isCorrect,true);
 assert.equal((await grade(source('填空题',{blankAnswers:[['AI']]}),'["ai"]')).isCorrect,false);
 const number=source('填空题',{blankAnswers:[['1.5'],['+']]});
 assert.equal((await grade(number,'["1.5","+"]')).isCorrect,true);
 assert.equal((await grade(number,'["15","+"]')).isCorrect,false);
 assert.equal((await grade(number,'["1.5","-"]')).isCorrect,false);
 for(const value of ['["1.5"]','["1.5",null]','[1.5,"+"]','["1.5","\\u0000"]'])
  await assert.rejects(grade(number,value),status(400));
});

test('significant decimal points, ratios and punctuation within blanks survive normalization',async()=>{
 for(const [key,wrong] of [['.5','5'],['1:2','12'],['1：2','12'],['x,y','xy'],['x!','x'],['.','.5'],
  ['1 2','12'],['2²','22'],['1 MW','1 mW'],['a part','apart']]){
  const sourceBlank=source('填空题',{blankAnswers:[[key,'可接受的别名']]});
  assert.equal((await grade(sourceBlank,JSON.stringify([wrong]))).isCorrect,false,key);
  assert.equal((await grade(sourceBlank,JSON.stringify([key]))).isCorrect,true,key);
  assert.equal((await grade(sourceBlank,'["可 接受的别名。"]')).isCorrect,true,key);
 }
 assert.equal((await grade(source('填空题',{blankAnswers:[['1:2']]}),'["１ ： ２"]')).isCorrect,true);
});

test('calculation uses PostgreSQL decimal comparison on the exact text on both sides of the tolerance',async t=>{
 const {pool}=await teachingDatabase(t);
 const boundary=source('计算题',{answer:'0.3',tolerance:0.1});
 for(const answer of ['0.2','0.40','3e-1',' +.3 ']){
  assert.deepEqual(await gradePractice(pool,boundary,answer),{answer:answer.trim(),expectedAnswer:'0.3',isCorrect:true});
 }
 for(const answer of ['0.19999999999999999','0.40000000000000001','3','-0.3'])
  assert.equal((await gradePractice(pool,boundary,answer)).isCorrect,false);
 const exact=source('计算题',{answer:'1.00000000000000001',tolerance:0});
 assert.equal((await gradePractice(pool,exact,'1')).isCorrect,false);
 assert.equal((await gradePractice(pool,exact,'+1.00000000000000001')).isCorrect,true);
 for(const value of ['',' ','1,2','0xFF','Infinity','1e309','1e-9999999','12 米','NaN','1/2'])
  await assert.rejects(gradePractice(pool,boundary,value),status(400));
});
