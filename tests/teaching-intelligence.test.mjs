import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser,courseIds,visibleCourseChats} from '../src/identity.ts';
import {teachingContext,teachingMessages,parseTeachingResult,commitTeachingTurn,teachingQuote} from '../src/teaching-intelligence.ts';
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
