import {canPublishCourseWork,experimentSubmissionIssue,localDay,validTeachingDate} from './course-lifecycle.ts';
import {canManageAdminPage} from './admin-roles.ts';
import type {Store,User} from './identity.ts';
import {activeUser,courseIds,classesFor,audit,isFull,grantPoints,roundPoints,organizationParent} from './identity.ts';
import {spendablePoints,debitParts} from './wallet-allocation.ts';
export type OfficialExperimentStatus='草稿'|'已发布'|'已下架'|'已归档';
export type ExperimentVersion={version:number;publishedAt:string;title:string;references:string;guide:string;acceptance:string;teacherOnly:boolean;rewardPoints:number;teacherRewardPoints:number;selfStudentRewardPoints?:number;selfTeacherRewardPoints?:number;openRewardPoints?:number;openClaimLimit?:number;claimLimit?:number;studentsPerTeacher?:number};
export type ExperimentTemplate={lifecycle?:OfficialExperimentStatus;versions?:ExperimentVersion[];ownerId?:string;id:string;title:string;references:string;acceptance:string;guide:string;courseId?:number;enabled:boolean;teacherOnly?:boolean;archived?:boolean;rewardPoints?:number;teacherRewardPoints?:number;selfStudentRewardPoints?:number;selfTeacherRewardPoints?:number;openRewardPoints?:number;openClaimLimit?:number;claimLimit?:number;studentsPerTeacher?:number};
export type ExperimentAssignment={templateVersion?:number;id:string;courseId?:number;courseIds?:number[];classIds?:string[];templateId:string;title:string;references:string;acceptance:string;guide:string;teacherId:string;createdAt:string;dueDate:string;demo?:boolean;rewardPoints?:number;platformRewards?:boolean;teacherRewardPoints?:number;studentLimit?:number;rosterHistory?:{actorId:string;time:string;added:string[];removed:string[]}[];deadlineHistory?:{from:string;to:string;actorId:string;time:string}[]};
export type ExperimentQuestion={id:string;question:string;askedAt:string;answer?:string;answeredAt?:string;answeredBy?:string};
export type ExperimentReview={stage?:'teacher'|'platform';passed:boolean;feedback:string;reviewedAt:string;reviewerId:string;submissionAt?:string};
export type ExperimentEvidence={id:string;title:string;kind:string;createdAt:string;content:string;taskId?:string};
export type ExperimentAttachment={id:string;name:string;size:number;type:string};
export type ExperimentRun={id:string;assignmentId:string;courseId?:number;studentId:string;status:'待开始'|'进行中'|'待验收'|'待平台终验'|'需补充'|'已验收';startedAt?:string;submittedAt?:string;reviewedAt?:string;reviewerId?:string;result?:string;feedback?:string;submissions?:{result:string;submittedAt:string;evidence?:ExperimentEvidence[];attachments?:ExperimentAttachment[]}[];evidence?:ExperimentEvidence[];attachments?:ExperimentAttachment[];questions?:ExperimentQuestion[];reviews?:ExperimentReview[]};

export const officialExperiments:ExperimentTemplate[]=[{"id":"E01","title":"课程学习场景策略","references":"课程教材与学习问题","acceptance":"在同一教材中完成五种模式并核验对应策略。","guide":"准备同一教材和学习问题，分别选择课前预习、课堂答疑、课后复习、作业辅导、考前冲刺；记录每次输入、所选来源、输出及策略差异。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},{"id":"E02","title":"提示词与结构校验","references":"提示词测试题及输出结构","acceptance":"比较两组输入约束并检查结构化输出。","guide":"设计两组约束不同的提示词及预期字段；比较模型实际输出，记录结构校验结果及需要修正的字段。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},{"id":"E03","title":"资料入库事件链","references":"PDF、Word、PPT及MP4资料","acceptance":"上传资料，核对分块、索引与章节位置。","guide":"准备授权PDF、Word、PPT、MP4样例；记录上传与处理结果，检查分块、索引、章节定位。未接入解析服务时记录缺项。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},{"id":"E04","title":"QA 发布与版本更新","references":"教师QA样例与标签","acceptance":"新增、修改、删除QA并验证答疑引用更新。","guide":"新增带标签的QA，修改答案并检查版本记录，再停用或删除测试条目；核对实际答疑引用是否更新。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},{"id":"E05","title":"三栏笔记与来源引用","references":"四类文档及章节来源","acceptance":"在线预览四种文档并保存本人笔记。","guide":"选择四类授权文档，测试在线预览和章节选择；将对话成果保存为本人笔记，核对来源。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},{"id":"E06","title":"自测与学情事件","references":"题目与参考答案","acceptance":"在线作答并取得评分及错题记录。","guide":"在授权课程完成自测，提交正确及错误答案，检查评分、错题记录及知识点统计。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},{"id":"E07","title":"闪卡导图交互","references":"概念卡片与知识关系","acceptance":"执行翻卡、节点展开与导图缩放。","guide":"打开学习闪卡并翻面，展开思维导图节点，检查缩放和知识关系；记录实际可用交互。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},{"id":"E08","title":"章节资源批次恢复","references":"教材章节与资源模板","acceptance":"核对七类资源产物及章节来源。","guide":"按教材章节提交资源生成批次，核对七类产物与来源；在受控测试环境验证失败重试。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},{"id":"E09","title":"ASR 事件流","references":"本人授权录音样例","acceptance":"录音转写后编辑提问并检查结果。","guide":"使用本人授权录音进行转写，检查文本并编辑后提交提问，核对实际返回。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},{"id":"E10","title":"TTS 与授权音色","references":"授权音色样本与讲解脚本","acceptance":"使用授权样本绑定音色并生成播放音频。","guide":"使用授权音色样本和讲解脚本，记录绑定、生成、播放及撤销授权结果。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},{"id":"E11","title":"多模态输入路由","references":"脱敏图片与结构数据","acceptance":"输入图片与文件，校验结构化图表卡片。","guide":"准备脱敏图片与结构化样例文件，提交多模态输入，检查返回卡片及图表结构。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},{"id":"E12","title":"结构化人格创建","references":"人格字段及对比问题","acceptance":"核对主分身及人格字段隔离。","guide":"创建个人主分身，配置人格字段并用对比问题核对不同分身的独立性。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},{"id":"E13","title":"并行检索与 RRF","references":"固定语料与检索问题集","acceptance":"比较全文与向量排名，检查RRF融合。","guide":"对固定语料执行全文与向量检索，记录两路排名与RRF融合结果。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},{"id":"E14","title":"检索熔断及降级","references":"故障注入配置与测试问题","acceptance":"关闭一路检索，记录降级和主链路结果。","guide":"仅在隔离测试环境关闭一路检索，核对故障提示、降级结果和主链路运行。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},{"id":"E15","title":"记忆蒸馏与召回","references":"模拟记忆与授权开关","acceptance":"跨会话召回，编辑删除及关闭记忆后复验。","guide":"创建测试记忆，验证跨会话召回，编辑或删除后复验，再关闭记忆开关检查结果。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},{"id":"E16","title":"HTTP 与 MCP 入站","references":"模拟API与MCP工具","acceptance":"通过受控接口执行工具并核查限流日志。","guide":"在授权测试环境配置示例API与MCP工具，执行受控调用并记录限流、权限与返回。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},{"id":"E17","title":"四类沙盒执行回执","references":"示例脚本及隔离测试文件","acceptance":"四种后端逐一执行，核查用户隔离与产物归属。","guide":"使用示例脚本和隔离测试文件逐一验证四类沙盒后端，核查执行回执及产物归属。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},{"id":"E18","title":"多层委派与群聊","references":"小组议题与父级事实","acceptance":"完成三层委派与多用户群聊，核查上下文。","guide":"选定小组议题，记录三层委派及群聊过程，核查独立上下文和父级事实传递。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},{"id":"E19","title":"重复投递与断线恢复","references":"作业样例与学习记录","acceptance":"重复投递任务并中断SSE，验证任务接续与不重复计量。","guide":"在测试环境重复投递任务并中断SSE，核对接续结果、任务标识及计量记录。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true},{"id":"E20","title":"运营订单与幂等对账","references":"模拟SKU订单及钱包","acceptance":"完成确认、履约、失败退款及账本核对。","guide":"仅使用模拟SKU订单及钱包，验证确认、履约、失败退款与账本核对，不进行真实支付。 未接入的能力应明确记录为待验证，不得作为通过证据。","enabled":true}];
export function templatesFor(s:Store,u:User,courseId?:number){
 const actor=activeUser(s,u.id);if(!actor)return [];
 const all=s.experimentTemplates||officialExperiments;
 const official=all.filter(t=>t.courseId===undefined&&!t.ownerId&&!t.archived&&(canManageAdminPage(s,actor,'官方实验项目')||t.enabled));
 if(actor.role==='学生端')return official.filter(t=>t.enabled&&!t.teacherOnly);
 if(actor.role!=='教师端')return canManageAdminPage(s,actor,'官方实验项目')?official:[];
 const personal=all.filter(t=>t.ownerId===actor.id&&!t.archived);
 const legacy=all.filter(t=>!t.ownerId&&t.courseId!==undefined&&!t.archived&&courseIds(s,actor).includes(t.courseId)&&(courseId===undefined||t.courseId===courseId));
 return [...official,...personal,...legacy];
}
export function saveExperimentTemplate(s:Store,u:User,input:{id?:string;courseId?:number;title:string;references:string;acceptance:string;guide:string;enabled:boolean;teacherOnly?:boolean;rewardPoints?:number;teacherRewardPoints?:number;selfStudentRewardPoints?:number;selfTeacherRewardPoints?:number;openRewardPoints?:number;openClaimLimit?:number;claimLimit?:number;studentsPerTeacher?:number;lifecycle?:OfficialExperimentStatus}):Store{
 const actor=activeUser(s,u.id);if(!actor)return s;const all=s.experimentTemplates||officialExperiments,old=all.find(t=>t.id===input.id);
 if(input.id&&!old||old&&(old.courseId!==input.courseId||old.archived))return s;
 if(old?.ownerId){
  if(actor.role!=='教师端'||old.ownerId!==actor.id||input.courseId!==undefined)return s;
 }else if(input.courseId!==undefined){
  if(actor.role!=='教师端'||!courseIds(s,actor).includes(input.courseId))return s;
 }else if(old){
  if(!canManageAdminPage(s,actor,'官方实验项目'))return s;
 }else if(actor.role!=='教师端'&&!canManageAdminPage(s,actor,'官方实验项目'))return s;
 const title=input.title.trim(),references=input.references.trim(),acceptance=input.acceptance.trim(),guide=input.guide.trim();
 const official=input.courseId===undefined&&!old?.ownerId&&actor.role==='管理端';
 const lifecycle=official?input.lifecycle:undefined;
 if(lifecycle&&(!['草稿','已发布','已下架'].includes(lifecycle)||old?.archived))return s;
 if(lifecycle==='草稿'&&old&&officialExperimentStatus(old)!=='草稿')return s;
 if(!title||(lifecycle!=='草稿'&&(!references||!acceptance||!guide))||title.length>100||[references,acceptance,guide].some(x=>x.length>4000))return s;
 const openOfficial=official&&!(input.teacherOnly??old?.teacherOnly??false);
 const safePoints=(n:number)=>Number.isFinite(n)&&n>=0&&n<=1000000&&roundPoints(n)===n?n:0;
 const rewardPoints=openOfficial?safePoints(input.rewardPoints??0):input.rewardPoints??0;
 if(!Number.isFinite(rewardPoints)||rewardPoints<0||rewardPoints>1000000||roundPoints(rewardPoints)!==rewardPoints)return s;
 const unified=official;
 const openRewardPoints=unified?(input.openRewardPoints??old?.openRewardPoints??(old?.selfStudentRewardPoints||old?.selfTeacherRewardPoints||0)):undefined;
 const openClaimLimit=official?(input.openClaimLimit??old?.openClaimLimit??0):0;
 if(openRewardPoints!==undefined&&(!Number.isFinite(openRewardPoints)||openRewardPoints<0||openRewardPoints>1000000||roundPoints(openRewardPoints)!==openRewardPoints)||!Number.isSafeInteger(openClaimLimit)||openClaimLimit<0||openClaimLimit>1000000)return s;
 const openUsed=new Set((s.selfExperimentRuns||[]).filter(r=>r.templateId===old?.id).map(r=>r.studentId)).size;
 if(official&&!(input.teacherOnly??old?.teacherOnly??false)&&openClaimLimit>0&&openClaimLimit<openUsed)return s;
 const selfStudentRewardPoints=official?(input.selfStudentRewardPoints??old?.selfStudentRewardPoints??0):0;
 const selfTeacherRewardPoints=official?(input.selfTeacherRewardPoints??old?.selfTeacherRewardPoints??0):0;
 if([selfStudentRewardPoints,selfTeacherRewardPoints].some(n=>!Number.isFinite(n)||n<0||n>1000000||roundPoints(n)!==n))return s;
 const teacherRewardPoints=official?(openOfficial?safePoints(input.teacherRewardPoints??old?.teacherRewardPoints??0):input.teacherRewardPoints??old?.teacherRewardPoints??0):0;
 if(official&&!openOfficial&&[input.claimLimit,input.studentsPerTeacher].some(n=>n!==undefined&&(!Number.isSafeInteger(n)||n<0||n>1000000)))return s;
 const claimLimit=official?(openOfficial&&(!Number.isSafeInteger(input.claimLimit)||Number(input.claimLimit)<0||Number(input.claimLimit)>1000000)?undefined:input.claimLimit===undefined?old?.claimLimit:input.claimLimit||undefined):undefined;
 const studentsPerTeacher=official?(openOfficial&&(!Number.isSafeInteger(input.studentsPerTeacher)||Number(input.studentsPerTeacher)<0||Number(input.studentsPerTeacher)>1000000)?undefined:input.studentsPerTeacher===undefined?old?.studentsPerTeacher:input.studentsPerTeacher||undefined):undefined;
 if(!Number.isFinite(teacherRewardPoints)||teacherRewardPoints<0||teacherRewardPoints>1000000||roundPoints(teacherRewardPoints)!==teacherRewardPoints)return s;
 if([claimLimit,studentsPerTeacher].some(n=>n!==undefined&&(!Number.isSafeInteger(n)||n<1||n>1000000)))return s;
 if(official&&!openOfficial&&old&&claimLimit!==undefined&&claimLimit<experimentClaimInfo(s,old,actor.id).used)return s;
 const row:ExperimentTemplate={ownerId:old?.ownerId||( !old&&actor.role==='教师端'&&input.courseId===undefined?actor.id:undefined),id:old?.id||'EXP-'+crypto.randomUUID(),courseId:input.courseId,title,references,acceptance,guide,enabled:input.enabled,teacherOnly:actor.role==='教师端'?old?.teacherOnly:(input.teacherOnly??old?.teacherOnly??false),rewardPoints,teacherRewardPoints,selfStudentRewardPoints,selfTeacherRewardPoints,openRewardPoints,openClaimLimit:unified?openClaimLimit||undefined:undefined,claimLimit,studentsPerTeacher,archived:old?.archived,...(official&&lifecycle?{lifecycle,enabled:lifecycle==='已发布',archived:false}:{}),...(old?.versions?{versions:old.versions}:{})};
 if(official&&lifecycle==='已发布'){
  const snapshot={title,references,guide,acceptance,teacherOnly:!!row.teacherOnly,rewardPoints,teacherRewardPoints,selfStudentRewardPoints,selfTeacherRewardPoints,openRewardPoints,openClaimLimit:openClaimLimit||undefined,claimLimit,studentsPerTeacher};
  const last=old?.versions?.at(-1);
  if(!last||Object.entries(snapshot).some(([key,value])=>last[key as keyof ExperimentVersion]!==value)){
   row.versions=[...(old?.versions||[]),{...snapshot,version:(last?.version||0)+1,publishedAt:new Date().toISOString()}];
  }
 }
 return audit({...s,experimentTemplates:old?all.map(t=>t.id===row.id?row:t):[...all,row]},actor,'保存实验项目 '+title)
}
export function independentExperimentStudents(s:Store,u:User){
 const actor=activeUser(s,u.id);if(actor?.role!=='教师端')return [];
 const authorized=new Set(s.classes.filter(c=>c.teacherId===actor.id||c.teacherIds?.includes(actor.id)).flatMap(c=>c.studentIds));
 const inScope=(orgId:string)=>{const seen=new Set<string>();let id:string|undefined=orgId;
  while(id&&!seen.has(id)){if(id===actor.orgId)return true;seen.add(id);const org=s.orgs.find(o=>o.id===id);id=org?organizationParent(s,org):undefined}return false};
 return s.users.filter(x=>x.role==='学生端'&&x.status==='启用'&&(authorized.has(x.id)||inScope(x.orgId)));
}
export function experimentAssignmentsFor(s:Store,u:User){
 const actor=activeUser(s,u.id);if(!actor)return [];
 if(actor.role==='管理端')return canManageAdminPage(s,actor,'实训统计')?s.experimentAssignments||[]:[];
 const allowed=new Set(courseIds(s,actor));
 return (s.experimentAssignments||[]).filter(a=>{
  if(a.courseIds?.length){
   const own=(s.experimentRuns||[]).filter(r=>r.assignmentId===a.id&&r.studentId===actor.id);
   return actor.role==='教师端'?a.teacherId===actor.id&&a.courseIds.every(id=>allowed.has(id)):actor.role==='学生端'&&own.some(r=>r.courseId!==undefined&&allowed.has(r.courseId));
  }
  if(a.courseId===undefined)return actor.role==='教师端'?a.teacherId===actor.id:actor.role==='学生端'&&(s.experimentRuns||[]).some(r=>r.assignmentId===a.id&&r.studentId===actor.id);
  return allowed.has(a.courseId)&&(actor.role!=='教师端'||!a.platformRewards||a.teacherId===actor.id)&&(actor.role!=='学生端'||(s.experimentRuns||[]).some(r=>r.assignmentId===a.id&&r.studentId===actor.id));
 });
}
export function experimentRunsFor(s:Store,u:User){
 const actor=activeUser(s,u.id);if(!actor)return [];
 const assignments=new Map(experimentAssignmentsFor(s,actor).map(a=>[a.id,a]));
 return (s.experimentRuns||[]).filter(r=>{const a=assignments.get(r.assignmentId);if(!a)return false;
  if(actor.role==='学生端')return r.studentId===actor.id&&(!a.courseIds?.length||r.courseId!==undefined&&courseIds(s,actor).includes(r.courseId));
  if(actor.role==='管理端')return canManageAdminPage(s,actor,'实训统计');
  if(a.courseId===undefined)return a.teacherId===actor.id;
  return actor.role==='教师端'&&s.classes.some(c=>c.id===s.courses.find(k=>k.id===r.courseId)?.classId&&c.studentIds.includes(r.studentId));
 });
}
export function openExperimentReward(t:ExperimentTemplate){return t.openRewardPoints??(t.selfStudentRewardPoints||t.selfTeacherRewardPoints||0)}
export function experimentClaimInfo(s:Store,t:ExperimentTemplate,teacherId:string){
 const official=!t.ownerId&&t.courseId===undefined;
 const claims=official?(s.experimentAssignments||[]).filter(a=>!a.demo&&a.templateId===t.id):[];
 const teachers=new Set(claims.map(a=>a.teacherId));
 return {official,used:teachers.size,claimed:teachers.has(teacherId),full:official&&t.claimLimit!==undefined&&teachers.size>=t.claimLimit,remaining:t.claimLimit===undefined?undefined:Math.max(0,t.claimLimit-teachers.size)};
}
export function experimentEligibleStudents(s:Store,courseId:number){
 const course=s.courses.find(c=>c.id===courseId),cls=s.classes.find(c=>c.id===course?.classId);
 const ids=new Set(cls?.studentIds||[]);
 return s.users.filter(u=>ids.has(u.id)&&u.role==='学生端'&&u.status==='启用');
}
/** A grouped course has one course record per class. Keep those IDs for each student's task. */
export function experimentClassOptions(s:Store,u:User,courseId?:number){
 const actor=activeUser(s,u.id);if(actor?.role!=='教师端')return [];
 const allowed=new Set(courseIds(s,actor));
 if(courseId!==undefined){
  const anchor=s.courses.find(c=>c.id===courseId&&allowed.has(c.id));if(!anchor)return [];
  return s.courses.filter(c=>allowed.has(c.id)&&canPublishCourseWork(c)&&(anchor.courseGroupId?c.courseGroupId===anchor.courseGroupId:c.id===anchor.id))
   .flatMap(c=>{const cls=s.classes.find(x=>x.id===c.classId);return cls?[{id:cls.id,label:cls.name,courseId:c.id,students:experimentEligibleStudents(s,c.id)}]:[]});
 }
 const eligible=independentExperimentStudents(s,actor),seen=new Set<string>();
 const ownClasses=new Set(classesFor(s,actor).map(c=>c.id));
 const groups=s.classes.filter(c=>ownClasses.has(c.id)||c.studentIds.some(id=>eligible.some(u=>u.id===id))).map(c=>{const students=eligible.filter(x=>c.studentIds.includes(x.id));students.forEach(x=>seen.add(x.id));return {id:c.id,label:c.name,courseId:undefined as number|undefined,students}});
 const other=eligible.filter(x=>!seen.has(x.id));
 return [...groups,...(other.length?[{id:'__other__',label:'其他授权学生',courseId:undefined,students:other}]:[])];
}
export function experimentMultiScheduleIssue(s:Store,u:User,courseId:number|undefined,templateId:string,dueDate:string,classIds:string[],studentIds:string[]){
 const groups=experimentClassOptions(s,u,courseId),ids=[...new Set(classIds)],students=[...new Set(studentIds)];
 if(!ids.length||ids.some(id=>!groups.some(g=>g.id===id)))return '请选择有效的参与班级。';
 const selected=groups.filter(g=>ids.includes(g.id));
 if(!students.length||students.some(id=>!selected.some(g=>g.students.some(x=>x.id===id))))return '请选择所选班级内的授权学生。';
 if(selected.some(g=>!g.students.some(x=>students.includes(x.id))))return '请为每个已选班级至少选择一名学生，或取消该班级。';
 const template=templatesFor(s,u,courseId).find(t=>t.id===templateId);
 if(template?.studentsPerTeacher!==undefined&&students.length>template.studentsPerTeacher)return '所选学生超过每位教师可安排的人数上限。';
 const anchor=selected.find(g=>g.students.some(x=>students.includes(x.id)));if(!anchor)return '请至少选择一名学生。';
 for(const group of selected){
  const members=students.filter(id=>group.students.some(x=>x.id===id));if(!members.length)continue;
  const issue=experimentScheduleIssue(s,u,group.courseId,templateId,dueDate,members);if(issue)return issue;
 }
 if(template&&(template.ownerId||template.courseId!==undefined))return experimentPublishRewardIssue(s,u,anchor.courseId,template,students.length);
}
export function assignMultiExperiment(s:Store,u:User,courseId:number|undefined,templateId:string,dueDate:string,classIds:string[],studentIds:string[]):Store{
 if(experimentMultiScheduleIssue(s,u,courseId,templateId,dueDate,classIds,studentIds))return s;
 const groups=experimentClassOptions(s,u,courseId).filter(g=>classIds.includes(g.id));
 const anchor=groups.find(g=>g.students.some(x=>studentIds.includes(x.id)))!;
 const unique=[...new Set(studentIds)],first=unique.filter(id=>anchor.students.some(x=>x.id===id));
 const base=assignExperiment(s,u,anchor.courseId,templateId,dueDate,courseId===undefined?unique:first);
 if(base===s)return s;
 const assignment=base.experimentAssignments![0],mapped=new Map<string,number|undefined>();
 for(const g of groups)for(const student of g.students)if(unique.includes(student.id)&&!mapped.has(student.id))mapped.set(student.id,g.courseId);
 const extra=courseId===undefined?[]:unique.filter(id=>!first.includes(id)).map(studentId=>({id:crypto.randomUUID(),assignmentId:assignment.id,courseId:mapped.get(studentId),studentId,status:'待开始' as const}));
 return {...base,experimentAssignments:base.experimentAssignments!.map(a=>a.id===assignment.id?{...a,classIds:[...new Set(classIds)],...(courseId!==undefined?{courseIds:[...new Set(groups.flatMap(g=>g.courseId===undefined?[]:[g.courseId]))]}:{})}:a),experimentRuns:[...(base.experimentRuns||[]),...extra]};
}
export function experimentScheduleIssue(s:Store,u:User,courseId:number|undefined,templateId:string,dueDate:string,studentIds?:string[]):string|undefined{
 const actor=activeUser(s,u.id),course=s.courses.find(c=>c.id===courseId);
 if(actor?.role!=='教师端'||courseId!==undefined&&(!courseIds(s,actor).includes(courseId)||!course||!canPublishCourseWork(course)))return '课程未开放安排实验或授权已失效。';
 const template=templatesFor(s,actor,courseId).find(t=>t.id===templateId&&t.enabled&&(courseId!==undefined||t.courseId===undefined));
 if(!template)return '实验项目已停用或不可用于该课程。';
 if(!template.ownerId&&template.courseId===undefined&&!template.teacherOnly)return '开放项目由师生自主领取，请前往自主领取。';
 const claim=experimentClaimInfo(s,template,actor.id);
 if(claim.official&&claim.claimed)return '你已领取该官方项目，请在实验安排中查看。';
 if(claim.full)return '该项目的教师领取名额已用完。';
 const eligible=courseId===undefined?independentExperimentStudents(s,actor):experimentEligibleStudents(s,courseId);
 if(!eligible.length)return courseId===undefined?'暂无可选择的启用学生，请核对组织权限。':'班级暂无启用的学生，请先核对班级名单。';
 const selected=studentIds===undefined?eligible.map(x=>x.id):[...new Set(studentIds)];
 if(!selected.length)return '请至少选择一名参与学生。';
 if(claim.official&&template.studentsPerTeacher!==undefined&&selected.length>template.studentsPerTeacher)return '所选学生超过每位教师可安排的人数上限。';
 if(selected.some(id=>!eligible.some(x=>x.id===id)))return '所选学生不在授权范围内或已停用，请重新选择。';
 if(!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)||!Number.isFinite(Date.parse(dueDate))||new Date(dueDate).toISOString().slice(0,10)!==dueDate||dueDate<localDay())return '请选择今天或之后的有效截止日期。';
 const duplicate=(s.experimentAssignments||[]).filter(a=>!a.demo&&(courseId!==undefined?(a.courseIds?.includes(courseId)||a.courseId===courseId):a.courseId===undefined&&a.teacherId===actor.id)&&a.templateId===templateId&&a.dueDate===dueDate);
 if(duplicate.some(a=>(s.experimentRuns||[]).some(r=>r.assignmentId===a.id&&selected.includes(r.studentId))))return '该课程已安排相同项目和截止日期，所选学生已有安排，请先查看已有安排。';
 return claim.official?undefined:rewardFundingIssue(s,actor.id,courseId,template.rewardPoints||0,selected.length);
}
export function assignExperiment(s:Store,u:User,courseId:number|undefined,templateId:string,dueDate:string,studentIds?:string[]):Store{
 if(experimentScheduleIssue(s,u,courseId,templateId,dueDate,studentIds))return s;
 const actor=activeUser(s,u.id);if(actor?.role!=='教师端'||courseId!==undefined&&!courseIds(s,actor).includes(courseId))return s;
 const template=templatesFor(s,actor,courseId).find(t=>t.id===templateId&&t.enabled),course=s.courses.find(c=>c.id===courseId),cls=s.classes.find(c=>c.id===course?.classId);
 if(!template||courseId!==undefined&&(!course||!canPublishCourseWork(course)||!cls)||!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)||!Number.isFinite(Date.parse(dueDate))||new Date(dueDate).toISOString().slice(0,10)!==dueDate||dueDate<localDay())return s;

 const eligible=(courseId===undefined?independentExperimentStudents(s,actor):experimentEligibleStudents(s,courseId)).map(x=>x.id);const students=studentIds===undefined?eligible:[...new Set(studentIds)];if(!students.length||students.some(id=>!eligible.includes(id))||((!!template.ownerId||template.courseId!==undefined)&&!!rewardFundingIssue(s,actor.id,courseId,template.rewardPoints||0,students.length)))return s;
 const a:ExperimentAssignment={templateVersion:template.versions?.at(-1)?.version,id:crypto.randomUUID(),courseId,templateId,title:template.title,references:template.references,acceptance:template.acceptance,guide:template.guide,teacherId:actor.id,createdAt:new Date().toISOString(),dueDate,rewardPoints:template.rewardPoints||0,...(!template.ownerId&&template.courseId===undefined?{platformRewards:true,teacherRewardPoints:template.teacherRewardPoints||0,studentLimit:template.studentsPerTeacher}:{})};
 const runs:ExperimentRun[]=students.map(studentId=>({id:crypto.randomUUID(),assignmentId:a.id,courseId,studentId,status:'待开始'}));
 return audit({...s,experimentAssignments:[a,...(s.experimentAssignments||[])],experimentRuns:[...runs,...(s.experimentRuns||[])]},actor,(courseId===undefined?'发布独立实验 ':'安排课程实验 ')+template.title)
}
/** Started tasks and tasks with student activity must remain on the roster. */
export function experimentRunRosterLocked(r:ExperimentRun){
 return r.status!=='待开始'||!!(r.startedAt||r.submittedAt||r.questions?.length||r.submissions?.length||r.evidence?.length||r.reviews?.length);
}
export function experimentRosterIssue(s:Store,u:User,id:string,ids?:string[]):string|undefined{
 const actor=activeUser(s,u.id),a=(s.experimentAssignments||[]).find(x=>x.id===id);
 if(actor?.role!=='教师端'||!a||a.teacherId!==actor.id||a.courseId!==undefined&&!courseIds(s,actor).includes(a.courseId)||a.courseIds?.some(id=>!courseIds(s,actor).includes(id)))return '无权调整该安排。';
 if(a.courseId!==undefined&&!canPublishCourseWork(s.courses.find(c=>c.id===a.courseId))||a.dueDate<localDay())return '课程已关闭或实验已截止，无法调整名单。';
 const runs=(s.experimentRuns||[]).filter(r=>r.assignmentId===id);
 if(runs.length&&runs.every(r=>r.status==='已验收'))return '实验已全部验收，无法调整名单。';
 if(ids===undefined)return;
 const unique=[...new Set(ids)],eligible=new Set((a.classIds?experimentClassOptions(s,actor,a.courseId).filter(g=>a.classIds!.includes(g.id)).flatMap(g=>g.students):a.courseId===undefined?independentExperimentStudents(s,actor):experimentEligibleStudents(s,a.courseId)).map(x=>x.id));
 if(!unique.length)return '请至少保留一名参与学生。';
 if(a.studentLimit!==undefined&&unique.length>a.studentLimit)return '所选学生超过领取时的参与人数上限。';
 if(unique.some(x=>!eligible.has(x)&&!runs.some(r=>r.studentId===x)))return '新增学生不在授权范围内或已停用。';
 if(runs.some(r=>!unique.includes(r.studentId)&&experimentRunRosterLocked(r)))return '已有学习或答疑记录的学生不可移除，请保留其任务。';
 const groups=a.classIds?experimentClassOptions(s,actor,a.courseId).filter(g=>a.classIds!.includes(g.id)):[];
 const studentCourse=(studentId:string)=>a.classIds?groups.find(g=>g.students.some(u=>u.id===studentId))?.courseId:a.courseId;
 const otherAssignments=new Map((s.experimentAssignments||[]).filter(x=>x.id!==id&&!x.demo&&x.templateId===a.templateId&&x.dueDate===a.dueDate).map(x=>[x.id,x]));
 if((s.experimentRuns||[]).some(r=>{const x=otherAssignments.get(r.assignmentId);if(!x||!unique.includes(r.studentId))return false;const target=studentCourse(r.studentId);return target===undefined?x.courseId===undefined&&x.teacherId===a.teacherId:(r.courseId??x.courseId)===target}))return '部分学生已有相同项目和截止日期的安排。';
 if(unique.length===runs.length&&runs.every(r=>unique.includes(r.studentId)))return '参与名单未变更。';
 if(a.platformRewards&&a.teacherRewardPoints&&unique.every(id=>runs.some(r=>r.studentId===id&&r.status==='已验收'))){const issue=platformRewardIssue(s,a.teacherId,a.teacherRewardPoints,'exp-teacher-reward:'+a.id);if(issue)return issue}
 if(!a.platformRewards&&unique.some(id=>!runs.some(r=>r.studentId===id))){const unpaid=unique.filter(id=>!runs.some(r=>r.studentId===id&&r.status==='已验收')).length;const funding=rewardFundingIssue(s,a.teacherId,a.courseId,a.rewardPoints||0,unpaid);if(funding)return funding}
}
export function updateExperimentRoster(s:Store,u:User,id:string,ids:string[]):Store{
 if(experimentRosterIssue(s,u,id,ids))return s;
 const actor=activeUser(s,u.id)!,runs=(s.experimentRuns||[]).filter(r=>r.assignmentId===id);
 const selected=[...new Set(ids)],added=selected.filter(x=>!runs.some(r=>r.studentId===x)),removed=runs.filter(r=>!selected.includes(r.studentId)).map(r=>r.studentId);
 const a=(s.experimentAssignments||[]).find(x=>x.id===id)!;
 const next=audit({...s,experimentAssignments:(s.experimentAssignments||[]).map(x=>x.id===id?{...x,rosterHistory:[...(x.rosterHistory||[]),{actorId:actor.id,time:new Date().toISOString(),added,removed}]}:x),
 experimentRuns:[...(s.experimentRuns||[]).filter(r=>r.assignmentId!==id||selected.includes(r.studentId)),...added.map(studentId=>({id:crypto.randomUUID(),assignmentId:id,courseId:a.classIds?experimentClassOptions(s,actor,a.courseId).find(g=>a.classIds!.includes(g.id)&&g.students.some(u=>u.id===studentId))?.courseId:a.courseId,studentId,status:'待开始' as const}))]},actor,'调整实验参与名单 '+a.title);
 if(a.platformRewards&&a.teacherRewardPoints&&selected.every(id=>runs.some(r=>r.studentId===id&&r.status==='已验收'))){const paid=creditPlatformReward(next,a.teacherId,a.teacherRewardPoints,'exp-teacher-reward:'+a.id,'平台实验指导奖励 · '+a.title);return paid===next?s:paid}
 return next;
}
export function pendingExperimentDeadline(s:Store,u:User,id:string){
 const actor=activeUser(s,u.id),a=(s.experimentAssignments||[]).find(a=>a.id===id);
 if(a?.courseIds?.some(id=>!courseIds(s,actor||u).includes(id)||!canPublishCourseWork(s.courses.find(c=>c.id===id))))return 0;
 if(actor?.role!=='教师端'||!a||a.courseId===undefined&&a.teacherId!==actor.id||a.courseId!==undefined&&(a.platformRewards&&a.teacherId!==actor.id||!courseIds(s,actor).includes(a.courseId)||!canPublishCourseWork(s.courses.find(c=>c.id===a.courseId))))return 0;
 return experimentRunsFor(s,actor).filter(r=>r.assignmentId===id&&['待开始','进行中','需补充'].includes(r.status)).length;
}
function experimentDeadlineConflict(s:Store,a:ExperimentAssignment,dueDate:string){
 const runs=s.experimentRuns||[],own=new Map(runs.filter(r=>r.assignmentId===a.id).map(r=>[r.studentId,r.courseId??a.courseId]));
 const duplicates=new Map((s.experimentAssignments||[]).filter(x=>x.id!==a.id&&!x.demo&&x.templateId===a.templateId&&x.dueDate===dueDate).map(x=>[x.id,x]));
 return runs.some(r=>{const x=duplicates.get(r.assignmentId);if(!x||!own.has(r.studentId))return false;const target=own.get(r.studentId);return target===undefined?x.courseId===undefined&&x.teacherId===a.teacherId:(r.courseId??x.courseId)===target});
}
export function experimentDeadlineIssue(s:Store,u:User,id:string,dueDate:string):string|undefined{
 const a=(s.experimentAssignments||[]).find(a=>a.id===id);
 if(!a||!pendingExperimentDeadline(s,u,id))return '该安排已无待完成学生，或当前账号无调整权限。';
 if(!dueDate||!validTeachingDate(dueDate)||dueDate<localDay())return '请选择今天或之后的有效日期。';
 if(dueDate===a.dueDate)return '请选择与当前截止日期不同的日期。';
 if(experimentDeadlineConflict(s,a,dueDate))return '部分学生已有相同项目和截止日期的安排。';
}
export function updateExperimentDeadline(s:Store,u:User,id:string,dueDate:string):Store{
 if(experimentDeadlineIssue(s,u,id,dueDate))return s;
 const actor=activeUser(s,u.id),a=(s.experimentAssignments||[]).find(a=>a.id===id);
 if(!actor||!a||!pendingExperimentDeadline(s,actor,id)||!dueDate||!validTeachingDate(dueDate)||dueDate<localDay()||dueDate===a.dueDate)return s;
 if(experimentDeadlineConflict(s,a,dueDate))return s;
 const event={from:a.dueDate,to:dueDate,actorId:actor.id,time:new Date().toISOString()};
 return audit({...s,experimentAssignments:(s.experimentAssignments||[]).map(x=>x.id===id?{...x,dueDate,deadlineHistory:[...(x.deadlineHistory||[]),event]}:x)},actor,'调整实验截止日期 '+a.title+' · '+dueDate);
}
export function studentExperimentAction(s:Store,u:User,id:string,action:'start'|'submit',result='',attachments:ExperimentAttachment[]=[]):Store{
 const actor=activeUser(s,u.id);if(actor?.role!=='学生端')return s;
 const run=experimentRunsFor(s,actor).find(r=>r.id===id);if(!run)return s;
 const assignment=(s.experimentAssignments||[]).find(a=>a.id===run.assignmentId);
 if(!assignment||(run.courseId===undefined?localDay()>assignment.dueDate:!!experimentSubmissionIssue(s.courses.find(c=>c.id===run.courseId),assignment.dueDate)))return s;
 const now=new Date().toISOString();let patch:Partial<ExperimentRun>;
 if(action==='start'&&run.status==='待开始')patch={status:'进行中',startedAt:now};
 else if(action==='submit'&&['进行中','需补充'].includes(run.status)&&(result.trim()||attachments.length)&&result.length<=10000&&attachments.length<=5&&attachments.every(a=>a.id&&a.name&&a.size>0&&a.size<=5*1024*1024)&&attachments.reduce((n,a)=>n+a.size,0)<=20*1024*1024)patch={status:'待验收',result:result.trim(),attachments,submittedAt:now,submissions:[...(run.submissions||[]),{result:result.trim(),attachments,submittedAt:now}]};
 else return s;
 return {...s,experimentRuns:(s.experimentRuns||[]).map(r=>r.id===id?{...r,...patch}:r)}
}
export function experimentPublishRewardIssue(s:Store,teacher:User,courseId:number|undefined,t:ExperimentTemplate,selectedCount?:number):string|undefined{
 const amount=t.rewardPoints||0;if(!amount)return;
 const course=s.courses.find(c=>c.id===courseId),cls=s.classes.find(c=>c.id===course?.classId);
 if(courseId!==undefined&&!cls)return '未找到课程班级，无法发放奖励。';
 const count=cls?new Set(cls.studentIds.filter(id=>s.users.some(u=>u.id===id&&u.role==='学生端'&&u.status==='启用'))).size:0;
 return rewardFundingIssue(s,teacher.id,courseId,amount,selectedCount??count);
}
function rewardFundingIssue(s:Store,teacherId:string,courseId:number|undefined,amount:number,count:number):string|undefined{
 if(!Number.isFinite(amount)||amount<0||amount>1000000||roundPoints(amount)!==amount)return '实验奖励配置无效，请联系管理员。';
 if(!amount||!count)return;
 const wallet=s.personal[teacherId],total=roundPoints(amount*count);
 if(!wallet||Math.min(wallet.points,spendablePoints(wallet.ledger))<total)return '发布教师的可用积分不足，请补充积分后再操作。';
}
export function experimentRewardIssue(s:Store,a:ExperimentAssignment):string|undefined{
 const amount=a.rewardPoints||0;if(!amount)return;
 if(!Number.isFinite(amount)||amount<0||amount>1000000||roundPoints(amount)!==amount)return '实验奖励配置无效，请联系管理员。';
 const teacher=activeUser(s,a.teacherId),wallet=s.personal[a.teacherId];
 if(teacher?.role!=='教师端'||!wallet||a.courseId!==undefined&&!courseIds(s,teacher).includes(a.courseId))return '发布教师的课程授权已失效，暂时无法发放奖励。';
 return rewardFundingIssue(s,teacher.id,a.courseId,amount,1);
}
function grantIndependentExperimentPoints(s:Store,teacher:User,run:ExperimentRun,a:ExperimentAssignment):Store{
 const n=a.rewardPoints||0,student=activeUser(s,run.studentId),wallet=s.personal[teacher.id],target=s.personal[run.studentId],id='exp-reward:'+run.id;
 if(a.courseId!==undefined||teacher.role!=='教师端'||student?.role!=='学生端'||!wallet||!target||!n||rewardFundingIssue(s,teacher.id,undefined,n,1)||Object.values(s.personal).some(p=>p.ledger.some(l=>l.grantId===id||l.allocationId===id)))return s;
 const parts=debitParts(wallet.ledger,n),balance=roundPoints(target.points+n);if(!parts||balance>Number.MAX_SAFE_INTEGER/10000)return s;
 const time=new Date().toISOString(),stamp=(p:typeof wallet)=>p.ledger.reduce((n,l)=>Math.max(n,l.id+1),Date.now());
 return audit({...s,personal:{...s.personal,
  [teacher.id]:{...wallet,points:roundPoints(wallet.points-n),ledger:[{id:stamp(wallet),amount:-n,reason:'发放实验验收奖励 · '+a.title,allocationId:id,grantTime:time,walletParts:parts},...wallet.ledger]},
  [student.id]:{...target,points:balance,ledger:[{id:stamp(target),amount:n,reason:'实验验收奖励 · '+a.title,grantId:id,grantTime:time},...target.ledger]}
 }},teacher,'发放独立实验奖励 '+a.title);
}
export function experimentRewardReceipt(s:Store,run:ExperimentRun){
 const row=s.personal[run.studentId]?.ledger.find(l=>l.grantId==='exp-reward:'+run.id&&l.amount>0);
 return row?{amount:row.amount,time:row.id}:undefined;
}
export function platformRewardIssue(s:Store,userId:string,amount:number,grantId:string):string|undefined{
 const user=activeUser(s,userId),wallet=s.personal[userId];
 if(!user||!wallet)return '奖励接收账户不可用，请联系管理员。';
 if(!Number.isFinite(amount)||amount<0||amount>1000000||roundPoints(amount)!==amount||roundPoints(wallet.points+amount)>Number.MAX_SAFE_INTEGER/10000)return '奖励积分或账户余额无效。';
 if(Object.values(s.personal).some(p=>p.ledger.some(l=>l.grantId===grantId)))return '该奖励已有到账记录，请先核对积分流水。';
}
export function creditPlatformReward(s:Store,userId:string,amount:number,grantId:string,reason:string):Store{
 if(!amount||platformRewardIssue(s,userId,amount,grantId))return s;
 const wallet=s.personal[userId],stamp=wallet.ledger.reduce((n,l)=>Math.max(n,l.id+1),Date.now());
 return {...s,personal:{...s.personal,[userId]:{...wallet,points:roundPoints(wallet.points+amount),ledger:[{id:stamp,amount,reason,grantId,walletKind:'赠送'},...wallet.ledger]}}};
}
export function lastStudentForTeacherReward(s:Store,a:ExperimentAssignment,run:ExperimentRun){
 const runs=(s.experimentRuns||[]).filter(r=>r.assignmentId===a.id);
 return runs.length>0&&runs.every(r=>r.id===run.id||r.status==='已验收');
}
export function experimentReviewRewardIssue(s:Store,a:ExperimentAssignment,run:ExperimentRun):string|undefined{
 if(!a.rewardPoints&&!a.teacherRewardPoints)return;
 const course=s.courses.find(c=>c.id===(run.courseId??a.courseId)),cls=s.classes.find(c=>c.id===course?.classId);
 const student=activeUser(s,run.studentId);
 if(student?.role!=='学生端'||a.courseId!==undefined&&!cls?.studentIds.includes(run.studentId))return '学生已停用或不在当前课程班级，暂时无法发放奖励，请联系管理员核对。';
 if(experimentRewardReceipt(s,run))return '该实验奖励已有到账记录，请先核对积分流水。';
 if(a.platformRewards){
  if(a.rewardPoints){const issue=platformRewardIssue(s,run.studentId,a.rewardPoints,'exp-reward:'+run.id);if(issue)return issue}
  if(a.teacherRewardPoints&&lastStudentForTeacherReward(s,a,run)){if(activeUser(s,a.teacherId)?.role!=='教师端')return '领取教师账户不可用，请联系管理员。';return platformRewardIssue(s,a.teacherId,a.teacherRewardPoints,'exp-teacher-reward:'+a.id);}
  return;
 }
 return experimentRewardIssue(s,a);
}
/** Teacher assessment records teaching judgement. Only the platform can finalize and settle. */
export function reviewExperiment(s:Store,u:User,id:string,passed:boolean,feedback:string):Store{
 const actor=activeUser(s,u.id);if(actor?.role!=='教师端'||!feedback.trim()||feedback.length>2000)return s;
 const run=experimentRunsFor(s,actor).find(r=>r.id===id&&r.status==='待验收');
 const a=run&&(s.experimentAssignments||[]).find(x=>x.id===run.assignmentId);
 if(!run||!a||a.platformRewards&&a.teacherId!==actor.id)return s;
 const now=new Date().toISOString();
 return audit({...s,experimentRuns:(s.experimentRuns||[]).map(r=>r.id===id?{...r,status:passed?'待平台终验':'需补充',feedback:feedback.trim(),reviewedAt:now,reviewerId:actor.id,reviews:[...(r.reviews||[]),{stage:'teacher',passed,feedback:feedback.trim(),reviewedAt:now,reviewerId:actor.id,submissionAt:r.submittedAt}]}:r)},actor,passed?'实验成果教师初验通过':'实验成果教师退回');
}
export function canFinalizeExperiment(s:Store,u:User){
 const actor=activeUser(s,u.id);
 return !!actor&&actor.role==='管理端'&&canManageAdminPage(s,actor,'官方实验项目')&&canManageAdminPage(s,actor,'实训统计');
}
export function finalizeExperimentReview(s:Store,u:User,id:string,passed:boolean,feedback:string):Store{
 const actor=activeUser(s,u.id);if(!actor||!canFinalizeExperiment(s,actor))return s;
 const run=(s.experimentRuns||[]).find(r=>r.id===id&&r.status==='待平台终验');
 if(!run||!feedback.trim()||feedback.length>2000||!run.reviews?.some(v=>v.stage==='teacher'&&v.passed&&v.submissionAt===run.submittedAt))return s;
 const assignment=(s.experimentAssignments||[]).find(a=>a.id===run.assignmentId);if(!assignment)return s;
 let next=s;
 if(passed&&assignment.platformRewards){
  if(experimentReviewRewardIssue(s,assignment,run))return s;
  if(assignment.rewardPoints){
   next=creditPlatformReward(next,run.studentId,assignment.rewardPoints,'exp-reward:'+run.id,'平台实验验收奖励 · '+assignment.title);
   if(next===s)return s;
  }
  if(assignment.teacherRewardPoints&&lastStudentForTeacherReward(s,assignment,run)){
   const paid=creditPlatformReward(next,assignment.teacherId,assignment.teacherRewardPoints,'exp-teacher-reward:'+assignment.id,'平台实验指导奖励 · '+assignment.title);
   if(paid===next)return s;
   next=paid;
  }
 }else if(passed&&assignment.rewardPoints){
  if(experimentReviewRewardIssue(s,assignment,run))return s;
  const course=s.courses.find(c=>c.id===(run.courseId??assignment.courseId)),teacher=activeUser(s,assignment.teacherId);
  if(!teacher||assignment.courseId!==undefined&&!course)return s;
  const grantId='exp-reward:'+run.id;
  next=course?grantPoints(s,teacher,course.classId,assignment.rewardPoints,course.id,grantId,[run.studentId]):grantIndependentExperimentPoints(s,teacher,run,assignment);
  if(next===s)return s;
  const studentWallet=next.personal[run.studentId],teacherWallet=next.personal[teacher.id];
  next={...next,personal:{...next.personal,
   [run.studentId]:{...studentWallet,ledger:studentWallet.ledger.map(l=>l.grantId===grantId?{...l,reason:'实验验收奖励 · '+assignment.title}:l)},
   [teacher.id]:{...teacherWallet,ledger:teacherWallet.ledger.map(l=>l.allocationId===grantId?{...l,reason:'发放实验验收奖励 · '+assignment.title}:l)}
  }};
 }
 const now=new Date().toISOString();
 return audit({...next,experimentRuns:(next.experimentRuns||[]).map(r=>r.id===id?{...r,status:passed?'已验收':'需补充',feedback:feedback.trim(),reviewedAt:now,reviewerId:actor.id,reviews:[...(r.reviews||[]),{stage:'platform',passed,feedback:feedback.trim(),reviewedAt:now,reviewerId:actor.id,submissionAt:r.submittedAt}]}:r)},actor,passed?'实验成果平台终验通过':'实验成果平台退回');
}
/** Only initialize the built-in local demonstration workspace. Never replace existing assignments or runs. */
export function migrateDemoExperiments(s:Store):Store{
 if(s.experimentAssignments?.length||s.experimentRuns?.length||s.demoExperimentsSeeded)return s;
 const student=s.users.find(u=>u.id==='S001'&&u.phone==='19900000001'&&u.name==='学生甲'&&u.role==='学生端'&&u.status==='启用'&&u.orgId==='O01');
 const teacher=s.users.find(u=>u.id==='T001'&&u.phone==='19900000011'&&u.name==='教师甲'&&u.role==='教师端'&&u.status==='启用'&&u.orgId==='O01');
 const cls=s.classes.find(c=>c.id==='C01'&&c.orgId==='O01'&&c.teacherId==='T001'&&c.studentIds.includes('S001'));
 const c1=s.courses.find(c=>c.id===1&&c.classId==='C01'&&c.name==='人工智能导论'),c4=s.courses.find(c=>c.id===4&&c.classId==='C01'&&c.name==='智能体工程实践');
 if(!student||!teacher||!cls||!c1||!c4)return s;
 const plan:{templateId:string;courseId:number;status:ExperimentRun['status']}[]=[
  {templateId:'E01',courseId:1,status:'已验收'},
  {templateId:'E03',courseId:4,status:'进行中'},
  {templateId:'E05',courseId:1,status:'待开始'},
  {templateId:'E12',courseId:4,status:'需补充'},
  {templateId:'E17',courseId:4,status:'待验收'}
 ];
 const templates=s.experimentTemplates||officialExperiments;
 const assignments:ExperimentAssignment[]=[],runs:ExperimentRun[]=[];
 const createdAt='2026-12-14T08:00:00.000Z',startedAt='2026-12-15T08:00:00.000Z',submittedAt='2026-12-16T08:00:00.000Z',reviewedAt='2026-12-16T10:00:00.000Z';
 for(const item of plan){
  const t=templates.find(t=>t.id===item.templateId&&!t.courseId&&t.enabled);
  if(!t)continue;
  const a:ExperimentAssignment={id:'demo-exp-'+t.id,courseId:item.courseId,templateId:t.id,title:t.title,references:t.references,acceptance:t.acceptance,guide:t.guide,teacherId:teacher.id,createdAt,dueDate:'2027-01-15',demo:true};
  assignments.push(a);
  // Only the explicitly identified demonstration student receives the five sample assignments.
  const r:ExperimentRun={id:'demo-run-S001-'+t.id,assignmentId:a.id,courseId:a.courseId,studentId:student.id,status:item.status};
  if(item.status!=='待开始')r.startedAt=startedAt;
  if(['已验收','需补充','待验收'].includes(item.status)){
   r.result='【演示记录】用于展示成果提交流程；尚未核实真实操作、回执或产物。';
   r.submittedAt=submittedAt;r.submissions=[{result:r.result,submittedAt}];
  }
  if(item.status==='已验收'||item.status==='需补充'){
   r.reviewedAt=reviewedAt;r.reviewerId=teacher.id;
   r.feedback=item.status==='已验收'?'【演示反馈】展示通过状态，不代表实际实验验收。':'【演示反馈】请补充分身配置及对比问题的实际结果后重新提交。';
  }
  runs.push(r);
 }
 return {...s,demoExperimentsSeeded:true,experimentAssignments:assignments,experimentRuns:runs};
}

/** Questions are scoped to one student's assigned experiment; only currently authorized teachers can answer. */
export function askExperimentQuestion(s:Store,u:User,runId:string,question:string):Store{
 const actor=activeUser(s,u.id),value=question.trim();
 if(actor?.role!=='学生端'||!value||value.length>2000)return s;
 const run=experimentRunsFor(s,actor).find(r=>r.id===runId);
 if(!run||run.status==='已验收'||(run.questions||[]).some(q=>!q.answer&&q.question===value))return s;
 const row:ExperimentQuestion={id:crypto.randomUUID(),question:value,askedAt:new Date().toISOString()};
 return {...s,experimentRuns:(s.experimentRuns||[]).map(r=>r.id===run.id?{...r,questions:[...(r.questions||[]),row]}:r)};
}
export function answerExperimentQuestion(s:Store,u:User,runId:string,questionId:string,answer:string):Store{
 const actor=activeUser(s,u.id),value=answer.trim();
 if(actor?.role!=='教师端'||!value||value.length>2000)return s;
 const run=experimentRunsFor(s,actor).find(r=>r.id===runId);
 const q=run?.questions?.find(q=>q.id===questionId&&!q.answer);
 if(!run||!q)return s;
 const now=new Date().toISOString();
 return audit({...s,experimentRuns:(s.experimentRuns||[]).map(r=>r.id===run.id?{...r,questions:r.questions?.map(x=>x.id===q.id?{...x,answer:value,answeredAt:now,answeredBy:actor.id}:x)}:r)},actor,'回复实验问题');
}

/** Archiving removes a template from new arrangements and preserves published snapshots. */
export function archiveExperimentTemplate(s:Store,u:User,id:string):Store{
 const actor=activeUser(s,u.id);if(!actor)return s;
 const all=s.experimentTemplates||officialExperiments,row=all.find(t=>t.id===id&&!t.archived);
 if(!row)return s;
 const allowed=row.ownerId?actor.role==='教师端'&&row.ownerId===actor.id:
  row.courseId!==undefined?actor.role==='教师端'&&courseIds(s,actor).includes(row.courseId):
  canManageAdminPage(s,actor,'官方实验项目');
 if(!allowed)return s;
 return audit({...s,experimentTemplates:all.map(t=>t.id===id?{...t,archived:true,enabled:false,...(!t.ownerId&&t.courseId===undefined?{lifecycle:'已归档' as const}:{})}:t)},actor,'归档实验项目 '+row.title);
}
export function officialExperimentStatus(t:ExperimentTemplate):OfficialExperimentStatus{return t.archived?'已归档':t.lifecycle||(t.enabled?'已发布':'已下架')}
export function officialCatalogForManagement(s:Store,u:User):ExperimentTemplate[]{
 const actor=activeUser(s,u.id);
 if(!actor||!canManageAdminPage(s,actor,'官方实验项目'))return [];
 return (s.experimentTemplates||officialExperiments).filter(t=>t.courseId===undefined&&!t.ownerId);
}
export function restoreOfficialExperiment(s:Store,u:User,id:string):Store{
 const actor=activeUser(s,u.id);
 if(!actor||!canManageAdminPage(s,actor,'官方实验项目'))return s;
 const all=s.experimentTemplates||officialExperiments,row=all.find(t=>t.id===id&&t.archived&&t.courseId===undefined&&!t.ownerId);
 if(!row)return s;
 return audit({...s,experimentTemplates:all.map(t=>t.id===id?{...t,archived:false,enabled:false,lifecycle:'已下架' as const}:t)},actor,'恢复官方实验项目 '+row.title);
}
export function deleteOfficialExperimentDraft(s:Store,u:User,id:string):Store{
 const actor=activeUser(s,u.id);
 if(!actor||!canManageAdminPage(s,actor,'官方实验项目'))return s;
 const all=s.experimentTemplates||officialExperiments,row=all.find(t=>t.id===id);
 if(!row||row.ownerId||row.courseId!==undefined||officialExperimentStatus(row)!=='草稿'||row.enabled||row.versions?.length||
  (s.experimentAssignments||[]).some(a=>a.templateId===id)||(s.selfExperimentRuns||[]).some(r=>r.templateId===id))return s;
 return audit({...s,experimentTemplates:all.filter(t=>t.id!==id)},actor,'删除官方实验草稿 '+row.title);
}
export const archiveCourseExperimentTemplate=archiveExperimentTemplate;
/** Clear the former official catalogue once, retaining course templates and published snapshots. */
export function clearLegacyOfficialExperiments(s:Store):Store{
 if(s.officialExperimentsCleared)return s;
 const templates=s.experimentTemplates??officialExperiments;
 return {...s,experimentTemplates:templates.filter(t=>t.courseId!==undefined||!!t.ownerId),officialExperimentsCleared:true};
}
