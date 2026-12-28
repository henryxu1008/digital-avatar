import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {
 assignmentReviewItems,hasObjectiveReference,matchesAssignmentQuestion,parseAssignmentQuestion,parseAssignmentAdvice,parseLocalAssignmentAdvice,localAssignmentReviewSelection,
} from '../shared/assignment-review.mjs';
import {assignmentTypes} from '../shared/question-types.ts';
import {buildPaper,formatItemAnswer,projectAssignmentItems} from '../shared/assignment-rules.ts';
import {gradePractice} from '../server/teaching/practice-grading.ts';
import {reviewBatches} from '../src/remote-teaching/assignment-advice.ts';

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

test('ambiguous short student identifiers preserve ordinary math and only redact identity context',()=>{
 const w={studentId:'1',studentName:'甲',items:[{...work.items[0],question:'甲乙算式 11 + 1',referenceAnswer:'12',answer:'1'},
  {...work.items[1],options:['甲','乙','1'],answer:'["甲","1"]'},
  {...work.items[2],answer:'姓名：甲，学号：1，账号: 1；1 + 1 = 2'}]};
 const [a,b,c]=assignmentReviewItems(w);
 assert.equal(a.question,'甲乙算式 11 + 1');assert.equal(a.referenceAnswer,'12');assert.equal(a.answer,'1');
 assert.deepEqual(b.options,['甲','乙','1']);assert.equal(b.answer,'甲、1');
 assert.equal(c.answer,'姓名：[已隐去]，学号：[已隐去]，账号: [已隐去]；1 + 1 = 2');
});

test('explicit short identities are masked with the same separators without swallowing longer account values',()=>{
 const input='学号=1；學號＝1；Student ID = 1；student number: 1；账号＝1；姓名=甲；account id: 10；1 + 11 = 12';
 const [masked]=assignmentReviewItems({...work,studentId:'1',studentName:'甲',items:[{...work.items[0],answer:input}]});
 assert.equal(masked.answer,'学号=[已隐去]；學號＝[已隐去]；Student ID = [已隐去]；student number: [已隐去]；账号＝[已隐去]；姓名=[已隐去]；account id: 10；1 + 11 = 12');
});

test('English identity labels preserve ordinary course vocabulary while hiding actual identity values',()=>{
 const input='student identification method；student notebook；Student ID mapping；Student ID = ABC；student no. S123；account ID 1；1 + 1 = 2';
 const [masked]=assignmentReviewItems({...work,studentId:'1',studentName:'甲',items:[{...work.items[0],answer:input}]});
 assert.equal(masked.answer,'student identification method；student notebook；Student ID mapping；Student ID = [已隐去]；student no. [已隐去]；account ID [已隐去]；1 + 1 = 2');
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

test('old receipt inputs keep the exact serialized fields and order, including free-text blanks',()=>{
 const payload=encode(assignmentReviewItems({...work,paperVersion:1,items:[
  work.items[1],{id:third,type:'填空题',max:30,question:'写两个词',answer:'["一","二"]'}
 ]}));
 assert.equal(payload,'{"items":[{"itemId":"'+second+'","type":"多选题","question":"请选择","max":29.75,'+
  '"options":["甲","乙","[已隐去]"],"referenceAnswer":"甲和乙","answer":"乙、甲"},'+
  '{"itemId":"'+third+'","type":"填空题","question":"写两个词","max":30,"answer":"[\\"一\\",\\"二\\"]"}]}');
 assert.equal(JSON.stringify(parseAssignmentQuestion(payload)),payload);
});

test('delimiters inside choices, steps, pairs or blanks never collapse a different response into the key',async()=>{
 const cases=[
  ['多选题',{options:['甲','乙','甲、乙'],correctAnswers:[0,1]},['甲','乙'],['甲、乙']],
  ['多选题',{options:['甲','乙','甲、乙'],correctAnswers:[2]},['甲、乙'],['甲','乙']],
  ['排序题',{options:['甲','甲 → 甲'],correctAnswers:[0,1]},['甲','甲 → 甲'],['甲 → 甲','甲']],
  ['连线题',{matchingLeft:['甲','乙'],matchingRight:['丙','丙；乙 → 丙'],correctAnswers:[0,1]},
   ['丙','丙；乙 → 丙'],['丙；乙 → 丙','丙']],
  ['填空题',{blankAnswers:[['甲；乙','私有别名'],['丙']]},['甲；乙','丙'],['甲','乙；丙']],
 ];
 for(const [type,fields,right,wrong] of cases){
  const q={type,id:'bank',version:1,question:'练习',point:'要点',enabled:true,
   assignmentEnabled:true,selfTestEnabled:true,explanation:'解析',...fields};
  const paper=buildPaper([{max:100,question:'',sourceQuestion:{id:q.id,version:1}}],[],
   ()=>({...q,definition:q}),randomUUID,2);
  const item=paper[0];
  const previews=[];
  for(const response of [right,wrong]){
   const answer=JSON.stringify(response),answers={[item.id]:answer};
   const result=await gradePractice(null,q,answer);
   assert.equal(result.isCorrect,response===right,type);
   const items=projectAssignmentItems(paper,answers,null,false,false),submitted={...work,items};
   assert.equal(items[0].referenceAnswer,result.expectedAnswer);
   const preview=assignmentReviewItems(submitted)[0],payload=encode([preview]);
   assert.equal(preview.answer,formatItemAnswer(items[0],answer));
   assert.equal(preview.referenceAnswer,items[0].referenceAnswer);
   assert.equal(preview.answer===preview.referenceAnswer,response===right,type);
   assert.ok(matchesAssignmentQuestion(submitted,payload),type);
   assert.doesNotMatch(payload,/私有别名|blankAnswers|answerKey/);
   previews.push(preview);
   const student=projectAssignmentItems(paper,answers,{[item.id]:{releaseAnswer:true}},false,true);
   assert.doesNotMatch(JSON.stringify(student),/私有别名|blankAnswers|answerKey|referenceAnswer/);
  }
  assert.notEqual(previews[0].answer,previews[1].answer,type);
  assert.deepEqual(item.answerKey,right);
 }
});

test('manual keys preserve embedded quotes and separators, but stay private even after release',()=>{
 const rows=[
  {type:'排序题',options:['甲 → 甲','甲']},
  {type:'连线题',matchingLeft:['甲','乙'],matchingRight:['一；乙 → 一','一']},
  {type:'填空题',blankCount:2,blankAnswers:[['"甲；乙"','备用答法'],['丙']]}
 ];
 for(const row of rows){
  const key=row.options??row.matchingRight??row.blankAnswers.map(values=>values[0]);
  const paper=buildPaper([{...row,max:100,question:'请作答'}],[],()=>{},randomUUID,2);
  const [{id,answerKey}]=paper;
  assert.deepEqual(answerKey,key);
  const answers={[id]:JSON.stringify(key)},grades={[id]:{awardedUnits:10000,releaseAnswer:true}};
  const [visible]=projectAssignmentItems(paper,answers,grades,true,true);
  assert.equal(visible.referenceAnswer,formatItemAnswer(visible,visible.answer));
  assert.notEqual(visible.referenceAnswer,formatItemAnswer(visible,JSON.stringify([...key].reverse())));
  assert.doesNotMatch(JSON.stringify(visible),/answerKey|blankAnswers|备用答法/);
  const [{answer}]=assignmentReviewItems({...work,items:[visible]});
  assert.equal(answer,visible.referenceAnswer);
 }
 const legacy=[{id:first,type:'多选题',question:'旧版',options:['甲','乙','甲、乙'],referenceAnswer:'甲、乙',maxUnits:10000}];
 assert.equal(projectAssignmentItems(legacy,null,null,false,false)[0].referenceAnswer,'甲、乙');
});

const structured={...work,paperVersion:2,items:[
 {type:'单选题',options:['春','秋'],answer:'秋',referenceAnswer:'春'},
 {type:'多选题',options:['东','西'],answer:'["西","东"]',referenceAnswer:'东、西'},
 {type:'判断题',options:['正确','错误'],answer:'错误',referenceAnswer:'错误'},
 {type:'填空题',blankCount:2,blankAnswers:[['数据','私有别名'],['分析']],answer:'["采样","学生甲"]',referenceAnswer:'数据；分析'},
 {type:'简答题',answer:'先检查输入',referenceAnswer:'检查输入和输出'},
 {type:'论述题',answer:'说明实验依据'},
 {type:'案例分析题',answer:'案例体现了差异'},
 {type:'排序题',options:['发布','复核'],answer:'["复核","发布"]',referenceAnswer:'复核 → 发布'},
 {type:'连线题',matchingLeft:['城市','学生甲'],matchingRight:['S001','上海'],answer:'["上海","S001"]',
  referenceAnswer:'城市 → 上海；学生甲 → S001'},
 {type:'计算题',tolerance:0,answer:'共 2 组，2 × 3 = 6',referenceAnswer:'6'},
 {type:'材料分析题',materialText:'根据图表判断。\n联系人 学生甲 S001@example.edu.cn 138-0013-8000',answer:'甲组平均值较高'},
 {type:'其他',answer:'补充说明'},
].map((q,i)=>({id:randomUUID(),max:i===11?12:8,question:'请作答',explanation:'内部解析',...q}))};
const preview=assignmentReviewItems(structured);
const find=type=>preview.find(row=>row.type===type);

test('all paper types round-trip exactly, with masked material and matching columns and no private aliases',()=>{
 const payload=encode(preview);
 assert.deepEqual(preview.map(q=>q.type),assignmentTypes);
 assert.equal(JSON.stringify(parseAssignmentQuestion(payload)),payload);
 assert.ok(matchesAssignmentQuestion(structured,payload));
 assert.doesNotMatch(payload,/学生甲|S001|138-0013|example|私有别名|blankAnswers|内部解析/);
 assert.equal(find('填空题').blankCount,2);
 assert.equal(find('填空题').answer,'采样；[已隐去]');
 assert.equal(find('排序题').answer,'复核 → 发布');
 const matching=find('连线题');
 assert.deepEqual(matching.matchingLeft,['城市','[已隐去]']);
 assert.deepEqual(matching.matchingRight,['[已隐去]','上海']);
 assert.equal(matching.answer,'城市 → 上海；[已隐去] → [已隐去]');
 assert.equal(find('计算题').tolerance,0);
 assert.equal(find('材料分析题').materialText,'根据图表判断。\n联系人 [已隐去] [已隐去] [已隐去]');
 assert.deepEqual(structured.items.filter(hasObjectiveReference).map(q=>q.type),
  ['单选题','多选题','判断题','填空题','排序题','连线题','计算题']);
 assert.equal(hasObjectiveReference({type:'计算题'}),false);
 assert.equal(hasObjectiveReference(work.items[2]),false);
});

test('only the submitted answer may be masked, without changing the structure, tolerance or reference',()=>{
 for(const [type,patch] of [
  ['连线题',{matchingLeft:['城市','学生甲']}],['连线题',{matchingRight:['上海','[已隐去]']}],
  ['连线题',{matchingRight:undefined}],['排序题',{options:['复核','发布']}],['填空题',{blankCount:1}],
  ['填空题',{blankAnswers:[['采样'],['分析']]}],['计算题',{tolerance:0.1}],['计算题',{tolerance:undefined}],
  ['材料分析题',{materialText:'少了一段材料'}],['材料分析题',{materialText:undefined}],
  ['排序题',{answer:'发布 → 复核'}],['计算题',{referenceAnswer:'7'}]
 ])assert.equal(matchesAssignmentQuestion(structured,encode([{...find(type),...patch}])),false,type);
 for(const [type,patch] of [
  ['连线题',{matchingRight:['上海']}],['排序题',{options:undefined}],['填空题',{blankCount:0}],
  ['计算题',{tolerance:-1}],['论述题',{blankCount:1}],['材料分析题',{materialText:'字'.repeat(6001)}]
 ])assert.equal(parseAssignmentQuestion(encode([{...find(type),...patch}])),null,type);
 const calc=find('计算题'),edited={...calc,answer:'[已隐去]2 × 3 = 6'};
 assert.ok(matchesAssignmentQuestion(structured,encode([edited])));
 const result={...one,itemId:calc.itemId,evidence:'2 × 3 = 6',score:7};
 assert.deepEqual(parseAssignmentAdvice(encode([result]),encode([edited])),{items:[result]});
 assert.equal(parseAssignmentAdvice(encode([{...result,evidence:'共 2 组'}]),encode([edited])),null);
 for(const [type,evidence] of [['连线题','城市 → 上海'],['排序题','复核 → 发布'],['填空题','采样'],['材料分析题','甲组平均值']]){
  const row=find(type),advice={...result,itemId:row.itemId,evidence};
  assert.deepEqual(parseAssignmentAdvice(encode([advice]),encode([row])),{items:[advice]});
  assert.equal(parseAssignmentAdvice(encode([{...advice,evidence:'根据图表判断'}]),encode([row])),null);
 }
});

test('a complete 12000-character preview fits, but one extra material character skips that entire question',()=>{
 const row={...find('材料分析题'),question:'题'.repeat(6000),materialText:''};
 row.materialText='材'.repeat(12000-encode([row]).length);
 const oversized={...row,itemId:randomUUID(),materialText:row.materialText+'料'};
 const other=find('案例分析题');
 assert.equal(encode([row]).length,12000);
 assert.deepEqual(reviewBatches([row,oversized,other],{}),{
  groups:[encode([row]),encode([other])],skipped:[oversized.itemId]
 });
});

test('fixed matching labels and generated separators cannot stand in for a masked student answer',()=>{
 for(const [type,evidence,answer] of [
  ['连线题','城市','城市 → [已隐去]；[已隐去] → [已隐去]'],
  ['填空题','；','[已隐去]；[已隐去]'],
  ['排序题','→','[已隐去] → [已隐去]'],
 ]){
  const row=find(type),advice={...one,itemId:row.itemId,score:6,evidence};
  assert.equal(parseAssignmentAdvice(encode([advice]),encode([row])),null);
  assert.equal(parseAssignmentQuestion(encode([{...row,answer}])),null);
 }
});

test('local scores bind to opaque IDs and answer evidence; legacy prose or foreign IDs cannot fill a score',()=>{
 const items=[{...original[0],itemId:'q1',question:'相同题干',answer:'甲的答复'},{
  ...original[0],itemId:'q2',question:'相同题干',answer:'乙的答复'}];
 const input=encode(items),a={...one,itemId:'q1',evidence:'甲的答复'},b={...one,itemId:'q2',evidence:'乙的答复',score:10};
 assert.deepEqual(parseLocalAssignmentAdvice(encode([b,a]),input).items.map(x=>x.score),[a.score,10]);
 for(const response of ['【第 1 题】建议得分：30',encode([a]),encode([a,a]),encode([a,{...b,itemId:'other'}])])
  assert.equal(parseLocalAssignmentAdvice(response,input),null);
 assert.deepEqual(parseLocalAssignmentAdvice(encode([{...a,evidence:'乙的答复'},b]),input).items.map(x=>x.score),[null,10]);
 assert.equal(parseAssignmentAdvice(encode([a,b]),input),null,'campus IDs remain UUID-only');
});

test('local review submits only items with visible answer evidence; empty papers make no request input',()=>{
 const a={...original[0],itemId:'q1',answer:'甲的答复'},b={...original[0],itemId:'q2',answer:'[已隐去]'},c={...original[0],itemId:'q3',answer:'乙的答复'};
 const {input,skipped}=localAssignmentReviewSelection([a,b,c]);
 assert.equal(skipped,1);assert.deepEqual(JSON.parse(input).items.map(i=>i.itemId),['q1','q3']);
 const response=encode([{...one,itemId:'q3',evidence:c.answer},{...one,itemId:'q1',evidence:a.answer}]);
 assert.deepEqual(parseLocalAssignmentAdvice(response,input).items.map(i=>i.itemId),['q1','q3']);
 assert.equal(parseLocalAssignmentAdvice(encode([{...one,itemId:'q2',evidence:b.answer}]),input),null);
 assert.deepEqual(localAssignmentReviewSelection([b,{...c,answer:''}]),{input:'',skipped:2});
 assert.deepEqual(localAssignmentReviewSelection([a,{...a,answer:'另一答复'},c]).skipped,2);
});
