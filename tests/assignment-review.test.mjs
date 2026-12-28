import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {
 assignmentReviewItems,matchesAssignmentQuestion,parseAssignmentQuestion,parseAssignmentAdvice,
} from '../shared/assignment-review.mjs';

const first=randomUUID(),second=randomUUID(),third=randomUUID();
const work={studentId:'S001',studentName:'学生甲',studentNumber:'20240801',title:'内部作业名',items:[
 {id:first,type:'简答题',max:40.25,question:'学生甲描述现象',answer:'观察甲😀隐私乙得出结论',referenceAnswer:'结合实际',
  explanation:'仅教师可见',material:'课件',comment:'私有意见',releaseAnswer:true},
 {id:second,type:'多选题',max:29.75,question:'请选择',options:['甲','乙','S001'],answer:'["乙","甲"]',referenceAnswer:'甲和乙'},
 {id:third,type:'填空题',max:30,question:'邮箱 S001+edu@example.edu.cn',
  answer:'学生甲 S001 学号：20240801 138-0013-8000 11010119900101123X 实验共 8 次',referenceAnswer:'学生甲的结果'}
]};
const original=assignmentReviewItems(work);
const encode=items=>JSON.stringify({items});
const question=encode(original);
const one={itemId:first,score:20.1,reason:'有观察记录',evidence:'观察甲',feedback:'请补充依据'};
const two={itemId:second,score:29.75,reason:'正确',evidence:'乙、甲',feedback:''};
const three={itemId:third,score:0,reason:'记录有误',evidence:'8 次',feedback:'检查次数'};

test('review input keeps only paper fields, formats multiple choices and masks identifiers in every value',()=>{
 assert.deepEqual(original[0],{itemId:first,type:'简答题',max:40.25,question:'[已隐去]描述现象',
  answer:'观察甲😀隐私乙得出结论',referenceAnswer:'结合实际'});
 assert.deepEqual(original[1].options,['甲','乙','[已隐去]']);
 assert.equal(original[1].answer,'乙、甲');
 assert.doesNotMatch(question,/学生甲|S001|20240801|138-0013|1101011990|example|内部作业名|私有意见|仅教师可见|课件|releaseAnswer/);
 assert.match(original[2].answer,/实验共 8 次/);
 assert.equal(work.items[1].options[2],'S001');
 assert.deepEqual(parseAssignmentQuestion(question),{items:original});
});

test('single-character identifiers and fully hidden responses cannot be sent as evidence',()=>{
 const [masked]=assignmentReviewItems({...work,studentId:'9',studentName:'甲',items:[{...work.items[0],answer:'甲9'}]});
 assert.equal(masked.answer,'[已隐去][已隐去]');
 assert.equal(parseAssignmentQuestion(encode([masked])),null);
});

test('strictly validate the input and match only ordered subsets of the current paper',()=>{
 const [a,b,c]=original;
 assert.ok(matchesAssignmentQuestion(work,encode([a,c])));
 assert.ok(matchesAssignmentQuestion(work,encode([b])));
 for(const invalid of [undefined,'{',' '.repeat(12000)+question,JSON.stringify({items:original,studentId:work.studentId}),
  encode([]),encode([a,a]),...[{itemId:'1'},{answer:''},{answer:'\0'},{question:'x'.repeat(6001)},
   {type:'新题型'},{max:0},{max:1.001},{options:['甲']},{comment:'多余'}].map(p=>encode([{...a,...p}]))]){
  assert.equal(parseAssignmentQuestion(invalid),null);
 }
 for(const changed of [[c,b],[{...a,itemId:randomUUID()}],[{...a,type:'判断题'}],[{...a,max:20}],
  [{...a,question:'伪造题目'}],[{...a,referenceAnswer:undefined}],[{...b,options:[...b.options].reverse()}]])
  assert.equal(matchesAssignmentQuestion(work,encode(changed)),false);
});

test('manual redaction can only replace nonempty original spans, never insert, rewrite or silently remove text',()=>{
 const accepts=answer=>matchesAssignmentQuestion(work,encode([{...original[0],answer}]));
 for(const answer of ['观察甲😀[已隐去]乙得出结论','[已隐去]得出结论','观察甲[已隐去]',
  '[已隐去]甲[已隐去]乙[已隐去]结论','观察甲[已隐去][已隐去]乙得出结论'])assert.ok(accepts(answer),answer);
 for(const answer of ['甲😀隐私乙得出结论','观察甲😀乙得出结论','观察甲[已隐去]新增乙得出结论',
  '观察甲[已隐去]😀隐私乙得出结论','观察甲[已隐去][已隐去]隐私乙得出结论','观察甲😀隐私乙得出结论[已隐去]'])
  assert.equal(accepts(answer),false,answer);
 const last=original[2];
 for(const text of ['学生甲','[已隐去][已隐去]','[已隐去]隐去]'])
  assert.equal(matchesAssignmentQuestion(work,encode([{...last,answer:last.answer.replace('[已隐去]',text)}])),false);
});

test('restore paper order, preserve explicit zero and revalidate the same receipt on another device',()=>{
 const edited=encode([{...original[0],answer:'观察甲[已隐去]乙得出结论'},...original.slice(1)]);
 const result=parseAssignmentAdvice(encode([three,two,one]),edited);
 assert.deepEqual(result,{items:[one,two,three]});
 assert.deepEqual(parseAssignmentAdvice(JSON.stringify(result),question),result);
 const partial=parseAssignmentAdvice(encode([two,{...one,evidence:'隐私'}]),edited);
 assert.deepEqual(partial.items.map(i=>i.score),[null,29.75,null]);
 assert.deepEqual(parseAssignmentAdvice(JSON.stringify(partial),question),partial);
});

test('isolate bad scores, absent feedback and invented evidence without publishing untrusted text',()=>{
 for(const patch of [{score:null},{score:-1},{score:40.26},{score:3.001},{score:undefined},
  {feedback:' '},{feedback:'字'.repeat(2001)},{reason:''},{evidence:''},{evidence:undefined},
  {evidence:'结合实际'},{evidence:'观察结论'},{evidence:'乙、甲'}]){
  const bad={...one,...patch};
  const result=parseAssignmentAdvice(encode([bad,two]),question);
  assert.equal(result.items[0].score,null);
  assert.equal(result.items[0].feedback,'');
  assert.equal(result.items[0].evidence,'');
  assert.deepEqual(result.items[1],two);
  assert.equal(result.items[2].score,null);
  assert.deepEqual(parseAssignmentAdvice(JSON.stringify(result),question),result);
  assert.equal(parseAssignmentAdvice(encode([bad]),question),null);
 }
 for(const evidence of ['[已隐去]','隐去','[已隐去] 实验共 8 次'])
  assert.equal(parseAssignmentAdvice(encode([{...three,evidence}]),question),null);
});

test('reject ambiguous, foreign, malformed and wholly unusable responses',()=>{
 const foreign={...one,itemId:randomUUID()};
 for(const raw of ['','not JSON',null,' '.repeat(100000)+encode([one]),encode([]),encode([one,one]),
  encode([one,foreign]),encode([{...one,score:'1'}]),encode([{...one,grade:true}]),encode([{...one,reason:'\u0000'}]),
  JSON.stringify({items:[one],total:20}),encode([{...one,evidence:'伪造'},{...two,score:null}])])
  assert.equal(parseAssignmentAdvice(raw,question),null);
 assert.equal(parseAssignmentAdvice(encode([one,two]),encode([original[0]])),null);
 assert.equal(parseAssignmentAdvice(encode([one]),'invalid'),null);
});
