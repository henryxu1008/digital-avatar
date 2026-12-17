import type {Store,Personal} from './identity.ts';
import {activeUser,courseIds} from './identity.ts';
import {setAvatarMemoryEnabled,ensureMemorySession,finishMemorySession,setCourseMemoryEnabled,syncCourseLearningMemories,memoriesFor} from './avatar-memory.ts';
import {reviewRows} from './study-review.ts';

/** Explicitly labelled, one-time local prototype fixtures. No real accounts, grades or balances are changed. */
const plans=[
 {id:'S001',name:'学生甲',phone:'19900000001',org:'O01',avatar:101,avatarName:'甲的学习伙伴',enabled:true,course:1,requests:[
  ['用户级','学习方式偏好','学习新概念时希望先看一个实际案例'],
  ['用户级','输出形式偏好','复习提纲希望按章节和知识点整理'],
  ['分身级','知识讲解习惯','讲解机器学习时先用生活化比喻，再给出术语'],
  ['分身级','实训辅导偏好','编写实验报告时先列出验证步骤与注意事项'],
  ['会话级','本次学习目标','本次会话只讨论模型输出的可靠性']
 ]},
 {id:'S002',name:'学生乙',phone:'19900000002',org:'O02',avatar:201,avatarName:'乙的实训伙伴',enabled:false,requests:[
  ['用户级','实训学习偏好','练习时希望先看任务流程，再独立完成操作'],
  ['分身级','工具调用习惯','调用工具前先核对输入参数和权限']
 ]}
] as const;
const stamp='2026-12-16T08:00:00.000Z';
export function migrateDemoMemories(s:Store):Store{
 let next=s;
 for(const plan of plans){
  const user=activeUser(next,plan.id),p=next.personal[plan.id];
  if(!user||user.role!=='学生端'||user.name!==plan.name||user.phone!==plan.phone||user.orgId!==plan.org||!p||p.demoMemoryFixturesV1||!p.avatars.some(a=>a.id===plan.avatar&&a.name===plan.avatarName))continue;
  const key='personal-'+plan.avatar,session='demo-memory-v1-'+plan.id,refs=p.memoryProcessedRefs||[],existing=p.memories||[];
  const turns=plan.requests.map(([scope,,fact])=>({q:'请记住'+scope+'：'+fact,a:'【演示】这是用于检查记忆提取与来源追溯的样例对话。',sessionId:session,memoryEligible:true}));
  const scratch:Personal={...p,memories:[],memoryProcessedRefs:[],memorySessions:{},agentChats:{[key]:turns}};
  let work:Store={...next,personal:{...next.personal,[plan.id]:scratch}};
  work=setAvatarMemoryEnabled(work,user,plan.avatar,true);
  work=ensureMemorySession(work,user,plan.avatar,session);
  work=finishMemorySession(work,user,plan.avatar,session+'-ended');
  if('course' in plan&&courseIds(next,user).includes(plan.course)&&next.works.some(w=>w.id===4&&w.studentId===plan.id&&w.courseId===plan.course&&w.assignmentId==='demo-assignment-v2-4'&&w.status==='已发布')){
   const rows=reviewRows(next,user,user.id,[plan.course]).filter(r=>r.workId===4&&r.point&&r.status!=='已通过自测');
   work=setCourseMemoryEnabled(work,user,plan.course,true);
   work=syncCourseLearningMemories(work,user,plan.course,rows.map(r=>({point:r.point!,ref:r.id})));
  }
  const samples=memoriesFor(work,user).filter(m=>!existing.some(x=>x.id===m.id||x.sourceRef===m.sourceRef||(x.sourceRefs||[]).includes(m.sourceRef||''))&&!(m.sourceRefs||[m.sourceRef]).some(r=>r&&refs.includes(r))).map((m,i)=>{
   const title=plan.requests.find(([, ,fact])=>fact===m.content)?.[1]||m.title;
   return {...m,id:'demo-memory-v1-'+plan.id+'-'+i,title:'【演示】'+title,createdAt:stamp,updatedAt:stamp};
  });
  const acceptedRefs=samples.flatMap(m=>m.sourceRefs||[m.sourceRef].filter((r):r is string=>!!r));
  const personal:Personal={...p,demoMemoryFixturesV1:true,memories:[...existing,...samples],memoryProcessedRefs:[...new Set([...refs,...acceptedRefs])],agentChats:{...p.agentChats,[key]:[...turns,...(p.agentChats?.[key]||[])]}};
  // Never change an existing permission preference, even when all prior records were deleted.
  if(!p.memorySettings&&!existing.length&&!Object.values(p.agentChats||{}).some(messages=>messages.length)&&plan.enabled)personal.memorySettings={enabled:true,disabledAvatarIds:p.avatars.filter(a=>a.id!==plan.avatar).map(a=>a.id)};
  next={...next,personal:{...next.personal,[plan.id]:personal}};
 }
 return next;
}
