import {lessonRepair,normalizeTeachingOutput,teachingOutputIssue,teachingQuizBatchSpec} from '../shared/teaching-format.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser,courseIds,visibleCourseChats} from '../src/identity.ts';
import {teachingCoverageContext,teachingCoverageMatcher,teachingContext,teachingMessages,parseTeachingResult,commitTeachingTurn,teachingQuote} from '../src/teaching-intelligence.ts';
import {teacherAIStudyInsightPrompt} from '../src/teacher-ai-study-insight.ts';

test('教学资料按问题排序，模型引用仅限所选原文',()=>{
 const files=[{material:'第一章.pdf',assetId:'a',sections:[{label:'1',text:'公共产品具有非竞争性。\n税收用于公共支出。'}]}];
 const hits=teachingContext(files,'公共产品的非竞争性');
 assert.match(hits[0].excerpt,/非竞争性/);
 const parsed=parseTeachingResult(JSON.stringify({answer:'解释',lesson:'教案',sources:[1,999,1],
  quizzes:[{point:'公共产品',question:'特征是什么？',options:['非竞争性','排他性'],correct:0,explanation:'原文说明',source:1},
   {point:'错误引用',question:'题目',options:['甲','乙'],correct:0,explanation:'解析',source:999}]}),hits);
 assert.equal(parsed.citations.length,1);assert.equal(parsed.quizzes.length,1);
 assert.equal(parsed.quizzes[0].material,'第一章.pdf');
 const messages=teachingMessages('备课','准备课程',hits,[]);
 assert.ok(messages[1].content.includes('非竞争性'));assert.ok(teachingQuote(messages,{inputRate:'1',outputRate:'2'})>0);
 const combined=teachingMessages('答疑','公共产品的非竞争性',hits,[],{question:'什么是非竞争性？',answer:'消费不减少他人可用量。'});
 const context=JSON.parse(combined[1].content);
 assert.ok(context.materials.length);assert.equal(context.publishedQA.answer,'消费不减少他人可用量。');
 assert.equal(parseTeachingResult('普通文本',hits).answer,'普通文本');
});

test('教学模型结算校验权限、版本、费率及重复请求',()=>{
 const s=seedStore(),teacher=activeUser(s,'T001'),course=s.courses.find(c=>courseIds(s,teacher).includes(c.id)&&Object.keys(c.materialAssets||{}).length);
 assert.ok(course);
 const material=Object.keys(course.materialAssets)[0],assetId=course.materialAssets[material].id;
 const model=s.models[0];Object.assign(model,{enabled:true,name:'test-model',connection:{kind:'cloud-compatible',endpoint:'https://example.com/v1'},pointRates:{inputRate:'1',outputRate:'2'}});
 s.modelRouting={scenes:{},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false,courseModels:{[course.id]:model.id}};
 const input={id:'teaching-test',courseId:course.id,mode:'备课',question:'解释概念',hits:[{material,assetId,label:'第一章',excerpt:'课程原文'}],
  modelId:model.id,modelFingerprint:JSON.stringify(model),result:{text:'{"answer":"教学回答","sources":[1]}',inputTokens:100,outputTokens:50,model:'test-model'}};
 const before=s.personal[teacher.id].points,next=commitTeachingTurn(s,teacher,input);
 assert.notEqual(next,s);assert.equal(next.personal[teacher.id].points,before-0.2);
 assert.equal(next.teachingUsage[0].points,0.2);assert.equal(next.personal[teacher.id].courseChats.at(-1).teachingResult.citations[0].assetId,assetId);
 const review={...input,id:'review-docs',mode:'学情分析',question:'请基于已选课程资料整理定向复习建议：第一章'};
 const reviewed=commitTeachingTurn(s,teacher,review);
 const visible=state=>visibleCourseChats(state,teacher,course.id,{includeStudyInsight:true}).some(t=>t.teachingRequestId===review.id);
 assert.ok(visible(reviewed));
 assert.equal(visibleCourseChats(reviewed,teacher,course.id).some(t=>t.teachingRequestId===review.id),false);
 assert.equal(visible({...reviewed,teachingUsage:[]}),false);
 assert.equal(visible({...reviewed,courses:reviewed.courses.map(c=>c.id===course.id?{...c,materialAssets:{}}:c)}),false);
 assert.equal(commitTeachingTurn(s,teacher,{...review,hits:[]}),s);
 assert.equal(commitTeachingTurn(s,teacher,{...review,studyInsightKind:'manual'}),s);

 assert.equal(commitTeachingTurn(next,teacher,input),next);
 assert.equal(commitTeachingTurn(s,activeUser(s,'S001'),input),s);
 assert.equal(commitTeachingTurn(s,teacher,{...input,hits:[{...input.hits[0],assetId:'old'}]}),s);
 assert.equal(commitTeachingTurn(s,teacher,{...input,modelFingerprint:'changed'}),s);
});

test('settled source-less class insight is an explicit teacher-only display, never ordinary course history',()=>{
 const s=seedStore(),teacher=activeUser(s,'T001'),course=s.courses.find(c=>c.id===1),model=s.models[0];
 Object.assign(model,{enabled:true,name:'test-model',connection:{kind:'cloud-compatible',endpoint:'https://example.com/v1'},pointRates:{inputRate:'1',outputRate:'2'}});
 s.modelRouting={scenes:{},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false,courseModels:{[course.id]:model.id}};
 const insight=teacherAIStudyInsightPrompt(s,teacher,course,14);
 assert.equal(insight.hasData,true);
 const input={id:'class-insight-test',courseId:course.id,mode:'学情分析',question:insight.prompt,hits:[],modelId:model.id,modelFingerprint:JSON.stringify(model),result:{text:'{"answer":"教学建议","sources":[]}',inputTokens:100,outputTokens:50,model:'test-model'}};
 const next=commitTeachingTurn(s,teacher,input),record=next.personal[teacher.id].courseChats.at(-1),byDisplay=x=>visibleCourseChats(x,teacher,course.id,{includeStudyInsight:true}).some(m=>m.time===record.time);
 assert.notEqual(next,s);assert.deepEqual(record.sources,[]);assert.equal(record.a,'教学建议');assert.equal(next.teachingUsage[0].id,input.id);
 assert.equal(byDisplay(next),true);assert.equal(visibleCourseChats(next,teacher,course.id).some(m=>m.time===record.time),false);
 assert.equal(byDisplay({...next,teachingUsage:[]}),false);
 assert.equal(byDisplay({...next,teachingUsage:next.teachingUsage.map(t=>({...t,inputTokens:t.inputTokens+1}))}),false);
 assert.equal(visibleCourseChats(next,activeUser(next,'S001'),course.id,{includeStudyInsight:true}).some(m=>m.time===record.time),false);
 assert.equal(byDisplay({...next,courses:next.courses.map(c=>c.id===course.id?{...c,teacherIds:[]}:c)}),false);
 const withRecord=patch=>({...next,personal:{...next.personal,[teacher.id]:{...next.personal[teacher.id],courseChats:[{...record,...patch}]}}});
 assert.equal(byDisplay(withRecord({mode:'课堂答疑'})),false);
 assert.equal(byDisplay(withRecord({qaRef:{id:'fake',version:1,question:'fake'}})),false);
 assert.equal(byDisplay(withRecord({q:'请基于以下匿名汇总数据，分析本课程学情并给教师可执行的教学建议。\n\n匿名课程学情数据：{"point":"PRIVATE"}'})),false);
});

test('teaching gateway and draft editor agree on all 11 bank types and reject invalid answer keys',()=>{
 const source={assetId:'1',material:'课件',label:'概念',excerpt:'所选资料原文'};
 const options=['甲','乙','丙'];
 const response=q=>JSON.stringify({answer:'已生成',sources:['D1'],quizzes:[{point:'知识点',question:'测验题',explanation:'解析',source:'D1',...q}]});
 for(const row of [
  {options,correct:1},{type:'多选题',options,correctAnswers:[1,2]},
  {type:'判断题',options:['正确','错误'],correct:0},{type:'填空题',blankAnswers:[['甲','乙'],['丙']]},
  {type:'排序题',options},{type:'连线题',matchingLeft:['甲','乙'],matchingRight:['一','二'],correctAnswers:[1,0]},
  {type:'计算题',answer:'-2.1',tolerance:.01},...['简答题','论述题','案例分析题','材料分析题'].map(type=>({type,answer:'参考答案'}))
 ]){
  const normalized=normalizeTeachingOutput(response(row),1,'出题','出题');
  assert.equal(teachingOutputIssue(normalized,1,'出题','出题'),'');
  const {quizzes:[draft]}=parseTeachingResult(normalized,[source]);
  assert.equal(draft.type,row.type??'单选题');
  if(row.type==='排序题')assert.deepEqual(draft.correctAnswers,[0,1,2]);
  if(row.type==='材料分析题')assert.equal(draft.materialText,source.excerpt);
 }
 for(const row of [{type:'未知',options,correct:0},{type:'多选题',options,correctAnswers:[0,0]},
  {type:'计算题',answer:'计算过程得出约 3 元'},{type:'连线题',matchingLeft:options,matchingRight:options,correctAnswers:[0,0,1]}]){
  const normalized=normalizeTeachingOutput(response(row),1,'出题','出题');
  assert.equal(teachingOutputIssue(normalized,1,'出题','出题'),'quiz-invalid');
  assert.deepEqual(parseTeachingResult(normalized,[source]).quizzes,[]);
 }
});

test('paged coverage samples sections fairly and never drops characters at a sentence boundary',()=>{
 const text='甲乙丙丁。戊己庚辛壬癸';
 const files=[{material:'课程',assetId:'a',sections:[{label:'一',text},{label:'二',text:'下一章'}]}];
 const full=teachingCoverageContext(files,{excerptChars:7});
 assert.equal(full.hits.filter(x=>x.label==='一').map(h=>h.excerpt).join(''),text);
 assert.equal(full.scope.exhaustive,true);
 const matcher=teachingCoverageMatcher({maxHits:2,excerptChars:7});
 for(const row of files[0].sections)matcher.add('课程','a',row.label,row.text);
 assert.deepEqual(matcher.result().hits.map(h=>h.label),['一','二']);
 assert.deepEqual(matcher.result().scope,{fileCount:1,sectionCount:2,totalChunks:3,sentChunks:2,exhaustive:false});
});

test('lesson repair only edits an unambiguous fragment and rechecks the entire response',()=>{
 const prefix='学生先阅读所选课程资料，核对每笔费用的计算依据。'.repeat(5);
 const original={answer:'复习资料',review:'已核对',lesson:prefix+'净收益为11',sources:[1]};
 const raw=JSON.stringify(original),mode='备课',prompt='生成学生学习资料';
 assert.equal(teachingOutputIssue(raw,1,mode,prompt),'lesson-dangling-amount');
 const {applyRepair}=lessonRepair(raw,[{id:'D1',material:'资料1',section:'1',text:'净收益为11元。'}],mode,prompt);
 const repair=(original,replacement)=>applyRepair(JSON.stringify({replacements:[{original,replacement}]}));
 assert.deepEqual(JSON.parse(repair('净收益为11','净收益为11元。')),{...original,lesson:prefix+'净收益为11元。'});
 assert.throws(()=>repair('学生','学员'),/repair-target/);
 assert.throws(()=>repair('净收益为11','净收益为12'),/lesson-dangling-amount/);
});

test('only an explicit classroom shortcut Q&A request admits three bounded teacher answers tied to this turn’s materials',()=>{
 const q='为学生端生成三条课堂答疑快捷问题：结合已选资料，每题附教师参考答案。';
 const prompts=['内容','难点','自测'].map(label=>({label,prompt:label+'是什么？',answer:label+'的隔离参考答案。'}));
 const issue=(rows=prompts,mode='答疑',question=q,sources=[1])=>teachingOutputIssue(JSON.stringify({answer:'已生成',studentPrompts:rows,sources}),1,mode,question);
 assert.equal(issue(),'');assert.equal(issue(prompts,'答疑','现在解释这个章节'),'student-prompts-invalid');assert.equal(issue(prompts,'学情分析'),'student-prompts-invalid');
 assert.equal(issue(prompts.slice(0,2)),'student-prompts-invalid');assert.equal(issue([{...prompts[0],answer:''},...prompts.slice(1)]),'student-prompt-answer-invalid');
 assert.equal(issue([{...prompts[0],answer:'长'.repeat(2001)},...prompts.slice(1)]),'student-prompt-answer-invalid');assert.equal(issue(prompts,'答疑',q,[]),'source-index-invalid');
});

test('upstream three step preparation displays explicit review-only and complete supplement receipts',()=>{
 const hit={material:'讲义',assetId:'original',label:'第一章',excerpt:'课程原文'},hits=[hit];
 const reviewQuestion='检查已选资料对教学目标、重点难点、案例、练习和预习任务的覆盖情况，指出已覆盖与待补充内容；只做核查，不自动补齐。';
 const supplementQuestion='根据上一条核查报告，补齐缺失的案例、练习和预习任务；课程事实以已选资料为准，并返回完善后的完整资料正文。';
 const review='范围已核对，预习活动需补充。',lesson='完善后的学生学习资料。'.repeat(10);
 const reviewOutput=JSON.stringify({answer:'已核查',sources:[1],review,coverageComplete:false});
 const result=parseTeachingResult(reviewOutput,hits,reviewQuestion,'review');
 assert.equal(result.review,review);assert.equal(result.coverageComplete,false);assert.equal(result.lesson,undefined);
 assert.match(teachingMessages('备课',reviewQuestion,hits,[])[0].content,/不自动补齐/);
 const completed=JSON.stringify({answer:'已补齐',sources:[1],lesson});
 assert.equal(parseTeachingResult(completed,hits,supplementQuestion,'supplement').lesson,lesson);
 assert.equal(parseTeachingResult(completed,hits,supplementQuestion).lesson,lesson);
 assert.equal(parseTeachingResult(completed,hits,reviewQuestion,'supplement').lesson,lesson);
 assert.equal(parseTeachingResult(completed,hits,'生成学生自学讲解','guide').lesson,lesson);
});

test('bounded upstream quiz segment refuses excess, wrong types and duplicate rows',()=>{
 const marker='批次要求\n本批单选题第 1 至 2 道（共 10 道）；补充次序 1；批次标识 12345678-1234-4234-8234-123456789abc。';
 const q={type:'单选题',point:'资料知识点',question:'原件对应概念为何？',options:['甲','乙'],correct:0,explanation:'原文支持。',source:1};
 const issue=quizzes=>teachingOutputIssue(JSON.stringify({answer:'生成',sources:[1],quizzes}),1,'出题',marker);
 assert.deepEqual(teachingQuizBatchSpec(marker),{type:'单选题',count:2});
 assert.equal(issue([q]),''); // Accept a genuinely partial result, never pretend missing questions exist.
 assert.equal(issue([q,{...q,question:'另一题？'},{...q,question:'额外题？'}]),'quiz-batch-mismatch');
 assert.equal(issue([q,{...q,type:'判断题',question:'判断资料准确吗？',options:['正确','错误']}]),'quiz-batch-mismatch');
 assert.equal(issue([q,q]),'quiz-batch-mismatch');
 assert.equal(teachingQuizBatchSpec(marker.replace('至 2 道','至 11 道').replace('共 10 道','共 20 道')),null);
 assert.equal(teachingQuizBatchSpec(marker.replace('共 10 道','共 21 道')),null);
 assert.equal(teachingQuizBatchSpec('普通自然语言出题'),undefined);
});
