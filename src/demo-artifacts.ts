import type {Store} from './identity.ts';
import {activeUser,courseIds} from './identity.ts';
import {createStudioTasks,startStudioTask,completeStudioTask,failStudioTask,deriveStudioOutput,studioTasksFor} from './studio-tasks.ts';
import type {StudioKind} from './studio-tasks.ts';

// Only the built-in fictitious student, with the unchanged published demo PPT.
export function migrateDemoArtifacts(s:Store):Store{
 const u=activeUser(s,'S001'),p=s.personal.S001,c=s.courses.find(c=>c.id===1&&c.name==='人工智能导论'&&c.classId==='C01');
 if(!u||u.role!=='学生端'||u.phone!=='19900000001'||!p||p.demoArtifactsSeeded||!c||!courseIds(s,u).includes(c.id))return s;
 const material='第二章 大语言模型.pptx',asset=c.materialAssets?.[material];
 if(!asset?.demo||asset.id!=='demo-ai-pptx'||!c.materials.includes(material))return s;
 const source={name:material,assetId:asset.id,sections:[
 {label:'第 1 张幻灯片',text:'第二章 大语言模型（预置课程资料）'},
 {label:'第 2 张幻灯片',text:'大语言模型能够理解与生成自然语言；其输出仍需核对来源。'},
 {label:'第 3 张幻灯片',text:'提示词应明确任务、上下文和输出要求。'}]};
 const jobs:{id:string;kinds:StudioKind[];fail?:StudioKind}[]=[
 {id:'demo-artifact-v1-review',kinds:['自测题','记忆闪卡','思维导图']},
 {id:'demo-artifact-v1-study',kinds:['课件PPT','知识信息图','知识卡片与学习笔记','音频播客'],fail:'音频播客'},
 {id:'demo-artifact-v1-retry',kinds:['课件PPT'],fail:'课件PPT'}];
 let next=s;
 for(const job of jobs){
  next=createStudioTasks(next,u,{courseId:c.id,kinds:job.kinds,materials:[material],mode:'课后复习',goal:'【参考内容】核对教材与学习成果',difficulty:'基础',batchId:job.id});
  for(const task of studioTasksFor(next,u).filter(t=>t.batchId===job.id&&t.status==='待生成')){
   next=startStudioTask(next,u,task.id);
   if(task.kind===job.fail){next=failStudioTask(next,u,task.id,task.kind==='音频播客'?'【参考内容】语音合成服务尚未接入':'【参考内容】读取超时，可重试');continue}
   try{next=completeStudioTask(next,u,task.id,deriveStudioOutput(task,[source]))}catch(e){next=failStudioTask(next,u,task.id,e instanceof Error?e.message:'生成失败')}
  }
 }
 const live=next.personal[u.id],demoTasks=new Set((live.studioTasks||[]).filter(t=>t.batchId.startsWith('demo-artifact-v1-')).map(t=>t.id));
 return {...next,personal:{...next.personal,[u.id]:{...live,demoArtifactsSeeded:true,learningArtifacts:(live.learningArtifacts||[]).map(a=>a.taskId&&demoTasks.has(a.taskId)?{...a,title:'【参考内容】大语言模型学习 · '+a.kind}:a)}}};
}
