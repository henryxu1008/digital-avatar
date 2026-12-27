import type {LearningMode,Course} from './identity.ts';
import {defaultSceneGuidance} from './identity.ts';
export type SceneAction={label:string;prompt?:string;kind?:'quiz'|'wrong'|'retryWrong'|'assignment'};
export const learningScenes:Record<LearningMode,{placeholder:string;actions:SceneAction[]}>={
 '课前预习':{placeholder:'输入你的课前预习问题……',actions:[{label:'先带我预习',prompt:'带我预习这一章，先说清楚这部分要学什么，再给我一个简单的学习顺序。'},{label:'讲讲容易卡住的地方',prompt:'这一章里最容易弄混或卡住的地方是什么？请用一个简单例子讲明白。'},{label:'考考我有没有看懂',prompt:'围绕这一章考考我，一次问一道；等我回答后再告诉我哪里掌握了、哪里还要复习。'}]},
 '课堂答疑':{placeholder:'输入你的课堂答疑问题……',actions:[{label:'解释一个知识点',prompt:'请用容易理解的话给我讲讲这个知识点，并说明它在实际中有什么用：'},{label:'换个例子说明',prompt:'我还没完全理解这个概念。请换一个贴近日常或专业学习的例子说明：'},{label:'一步步分析难点',prompt:'请把这个问题拆成几个小步骤讲清楚，每一步都说明为什么：'}]},
 '课后复习':{placeholder:'输入你的课后复习问题……',actions:[{label:'帮我回顾本章',prompt:'请带我回顾这一章，先列出最该记住的内容，再用几句话说明它们之间的联系。'},{label:'查看错题与薄弱点',kind:'wrong'},{label:'开始课程自测',kind:'quiz'}]},
 '作业辅导':{placeholder:'输入你的作业辅导问题……',actions:[{label:'分析作业题目',kind:'assignment'},{label:'梳理解题步骤',prompt:'请带我分析题目条件，提示我下一步怎么想；先不要直接替我写完整答案。题目：'},{label:'检查我的答案',prompt:'请帮我检查下面的解题思路，指出哪里正确、哪里还可以改进，并解释原因。题目及我的答案：'}]},
 '考前冲刺':{placeholder:'输入你的考前冲刺问题……',actions:[{label:'梳理课程重点',prompt:'请根据我选中的课程资料，梳理考前复习重点、易混淆概念和建议复习顺序，并标明资料依据。'},{label:'按我的错题复习',kind:'wrong'},{label:'重练错题',kind:'retryWrong'},{label:'开始教师开放自测',kind:'quiz'}]}
};
export function sceneFor(course:Pick<Course,'name'|'sceneGuidance'>,mode:string,prepNotes:{title:string;chapter?:string;content?:string;studentPrompts?:{label:string;prompt:string}[]}[]=[]){
 const key=Object.prototype.hasOwnProperty.call(learningScenes,mode)?mode as LearningMode:'课堂答疑';
 if(key==='课后复习'&&prepNotes.length){
  const plan=prepNotes[0],title=plan.title.trim()||'教师复习计划';
  return {...learningScenes[key],actions:[{label:'按教师计划复习',prompt:`请按照教师发布的复习计划“${title}”带我复习。请结合计划内容和我已选的课程资料，按计划顺序一次讲解一个重点；每个重点先用简明语言讲解，再问我一个检查理解的问题，等我回答后指出掌握情况和需要补充的地方。不要一次性把整份计划直接复述完。`}],guidance:`教师已发布「${title}」。点击下方指令，AI 会结合计划和已选资料带你逐项复习。`};
 }
 if(key==='课后复习')return {...learningScenes[key],actions:[{label:'按教师计划复习',prompt:'请按照教师发布的课后复习计划带我复习。如果本轮没有收到教师计划，不要编造或假装看到了计划；请明确说明当前未读取到教师计划，再根据我已选的课程资料整理复习顺序，一次讲解一个重点，并在每个重点后问我一个检查理解的问题，等我回答后再继续。'}],guidance:'点击后会优先按教师发布的复习计划逐项复习；如果教师尚未发布计划，AI 会说明情况，并根据已选课程资料安排复习。'};
 if((key==='课前预习'||key==='课堂答疑')&&prepNotes.length){
  const publishedPrompts=prepNotes.find(note=>note.studentPrompts?.length===3)?.studentPrompts||[];
  if(publishedPrompts.length===3)return {...learningScenes[key],actions:publishedPrompts.map(item=>({label:item.label,prompt:item.prompt})),guidance:course.sceneGuidance?.[key]?.trim()||defaultSceneGuidance[key]};
  if(key==='课堂答疑')return {...learningScenes[key],guidance:course.sceneGuidance?.[key]?.trim()||defaultSceneGuidance[key]};
  const clean=(value:string)=>value.replace(/^\s{0,3}#{1,6}\s*/,'').replace(/^\s*(?:[-*•]|\d+[、.．)]|\([一二三四五六七八九十]+\))\s*/,'').replace(/\*\*(.*?)\*\*/g,'$1').replace(/__(.*?)__/g,'$1').replace(/`([^`]+)`/g,'$1').replace(/\s+/g,' ').replace(/[：:。；;]+$/,'').trim();
  const rawLines=prepNotes.flatMap(n=>(n.content||'').split(/\r?\n/));
  const headingLines=[...new Set(rawLines.filter(raw=>/^\s{0,3}(?:#{1,6}\s|\d+[、.．)]\s|[-*•]\s)/.test(raw)).map(clean).filter(line=>line.length>=4&&line.length<=48&&!/^(教学目标|学习目标|课时安排|教学活动|预习任务|教学重点|教学难点|课程导论|总结|小结)$/.test(line)))];
  const unique=(items:string[])=>[...new Set(items)];
  const base=unique(prepNotes.map(n=>(n.chapter||n.title).replace(course.name,'').replace(/^[\s·•—–-]+|[\s·•—–-]+$/g,'').trim()).filter(Boolean));
  const topics=unique([...headingLines,...base]);
  const first=topics[0]||'这一章';
  const second=topics.find((x,i)=>i>0&&/重点|难点|易错|概念|原理|区别/.test(x))||topics[1]||first;
  const third=topics.find((x,i)=>i>0&&x!==second&&/练习|任务|问题|案例|应用|实践|讨论/.test(x))||topics.find((x,i)=>i>0&&x!==second)||first;
  return {...learningScenes[key],actions:[
   {label:'先带我预习',prompt:`我准备学习“${first}”。先用简单的话告诉我这部分在讲什么，再帮我安排一个容易跟上的预习顺序。`},
   {label:'讲讲容易卡住的地方',prompt:`学习“${second}”时，哪些地方最容易弄混？请挑一个关键点，用具体例子讲清楚。`},
   {label:'考考我有没有看懂',prompt:`围绕“${third}”和我做几轮小练习，一次问一道；等我回答后，再指出我已经掌握的和还需要复习的地方。`}
  ],guidance:course.sceneGuidance?.[key]?.trim()||defaultSceneGuidance[key]};
 }
 return {...learningScenes[key],guidance:course.sceneGuidance?.[key]?.trim()||defaultSceneGuidance[key]};
}
