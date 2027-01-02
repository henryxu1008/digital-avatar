import {parseStudioCards,studioSystem,studioOutputTokens} from './studio-format.mjs';
import {parseCourseQuizJson,courseQuizValidationIssue,quizPrompt} from './studio-batch.mjs';

const sourceFor=spec=>[{id:'D1',material:'个人输入',section:'个人提供内容',text:spec.content}];
export function personalPrompt(spec){
 const purpose=spec.kind==='自测题'?quizPrompt(spec.quizType):studioSystem(spec.kind,spec.count);
 return purpose.replaceAll('课程原文','本人提供的个人输入').replaceAll('课程资料','个人输入')+
  '\n这是不关联课程的个人学习场景。区分用户提供的原文和仅提出的主题。可用通用知识解释主题，但主题名称本身不是事实证据。来源只表示创作所用的个人输入，不得声称来自教材、教师或外部文献。需要恰好 '+(spec.kind==='自测题'||spec.kind==='记忆闪卡'?spec.count:'4 至 10')+' 个条目。';
}
export const personalOutputLimit=spec=>spec.kind==='自测题'?Math.min(16384,Math.max(2048,spec.count*1024)):studioOutputTokens(spec.kind,spec.count);
export const personalInput=spec=>({mode:'个人学习资源',question:'生成个人使用的'+spec.kind,kind:spec.kind,count:spec.count,quizType:spec.quizType,sources:sourceFor(spec)});
export function readPersonalOutput(spec,text){
 const sources=sourceFor(spec),kind=spec.kind,focus=spec.content.slice(0,120),label='个人提供内容',source='个人输入';
 if(kind==='自测题'){
  const data=parseCourseQuizJson(text);
  if(!data||courseQuizValidationIssue(data,spec.count,sources,undefined,spec.quizType))return;
  const quiz=data.questions.map(q=>{const correctAnswers=(q.correctAnswers??[q.correct]).map(i=>q.options[i]);return {type:spec.quizType,question:q.question,options:q.options,answer:correctAnswers.join('、'),correctAnswers,explanation:q.explanation,evidence:q.evidence,source,label}});
  return {kind,focus,cards:[{heading:label,text:spec.content,source,label}],quiz};
 }
 const cards=parseStudioCards(text,sources,kind,spec.count);
 if(!cards)return;
 return {kind,focus,cards:cards.map(c=>({...c,source,label}))};
}
