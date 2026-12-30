import {authorizedGraphCourse,recordGraph} from './knowledge-graph.ts';
import {randomUUID} from 'node:crypto';
import {digest} from './digest.ts';
import {confidentialCheck,lockDisclosures,publishAnswers} from './disclosure.ts';
export {digest} from './digest.ts';
import type {Pool,PoolClient} from 'pg';
import {buildPaper,gradePaper,validateAnswers,type PaperItem,type PaperSource,type PaperGrades} from '../../shared/assignment-rules.ts';
import type {BatchInput,Command,InterventionCommand,Receipt} from '../../shared/teaching-api.ts';
import {interveneSchema,publishSchema} from '../../shared/teaching-api.ts';
import {alertDecisionSchema} from '../../shared/teaching-alerts.ts';
import {authorizeDecision,authorizeDecisionReceipt,recordDecision} from './alert-commands.ts';
import {fail,type Actor} from './context.ts';
import {
 activeStudentIds,authorizeCourse,authorizedCourses,authorizeDiscussion,authorizeWork,inTransaction,lockSchool,lockCourseActivity,type CourseRow,
} from './db.ts';
import {authorizeLearning,recordLearning} from './learning-commands.ts';
import {authorizeIntervention,authorizeInterventionBatch} from './intervention-read.ts';
import {authorizeInterventionCommand,recordIntervention} from './intervention-commands.ts';
import {authorizeExperimentAssignment,authorizeExperimentRun,authorizeExperimentTemplate} from './experiment-read.ts';
import {authorizeExperimentCommand,isExperiment,parseExperiment,recordExperiment} from './experiment-commands.ts';

type Targets=Receipt['targets'];
type WorkCommand=Extract<Command,{workId:number}>;
type StoredReceipt={
 digest:string;course_ids:number[];work_id:number|null;qa_id:string|null;
 intervention_batch_id:string|null;intervention_id:string|null;result:Receipt;
 experiment_template_id:string|null;experiment_assignment_id:string|null;experiment_run_id:string|null;
 alert_decision_id:string|null;
};

function isIntervention(command:Command):command is InterventionCommand{
 return command.kind==='intervene'||command.kind==='receive'||command.kind==='learn'||
  command.kind==='retest'||command.kind==='feedback';
}

async function coursesFor(client:PoolClient,actor:Actor,ids:number[]){
 const allowed=new Map((await authorizedCourses(client,actor)).map(c=>[c.course_id,c]));
 return ids.map(id=>allowed.get(id)??fail(404,'教学资源不存在。'));
}

async function authorizeCommand(client:PoolClient,actor:Actor,command:Command):Promise<CourseRow[]>{
 if(isExperiment(command)){
  const primary=await authorizeExperimentCommand(client,actor,command);
  if(command.kind!=='expAssign'||!command.body.additional)return [primary];
  const ids=[command.courseId,...command.body.additional.map(t=>t.courseId)];
  if(new Set(ids).size!==ids.length)fail(400,'实验安排包含重复班级。');
  return coursesFor(client,actor,ids);
 }
 if(isIntervention(command))return [await authorizeInterventionCommand(client,actor,command)];
 if(command.kind==='alertDecision')return [await authorizeDecision(client,actor,command.courseId,command.body.studentId)];
 if(command.kind==='graph'||command.kind==='restoreGraph')return [await authorizedGraphCourse(client,actor,command.courseId)];
 if('courseId' in command)return [await authorizeLearning(client,actor,command)];
 if(actor.role!==(command.kind==='submit'?'学生端':'教师端'))fail(404,'教学资源不存在。');
 if(command.kind==='batch'){
  const {targets,sourceCourse}=command.body;
  return coursesFor(client,actor,(sourceCourse?[...targets,sourceCourse]:targets).map(t=>t.courseId));
 }
 if(command.kind==='deadline'){
  const {rows}=await client.query<{course_id:number}>(`
   SELECT a.course_id FROM teaching.assignments a JOIN teaching.courses c USING(course_id)
   WHERE a.id=$1 AND c.iss=$2`,[command.assignmentId,actor.iss]);
  if(!rows.length)fail(404,'教学资源不存在。');
  return [await authorizeCourse(client,actor,rows[0].course_id,false)];
 }
 return [await authorizeWork(client,actor,command.workId,false)];
}

async function readReceipt(client:PoolClient,actor:Actor,requestId:string):Promise<StoredReceipt>{
 const {rows}=await client.query<StoredReceipt>(`
  SELECT digest,course_ids,work_id,qa_id,intervention_batch_id,intervention_id,result,
   experiment_template_id,experiment_assignment_id,experiment_run_id,alert_decision_id FROM teaching.receipts
  WHERE iss=$1 AND actor_id=$2 AND request_id=$3 AND actor_role=$4 AND result IS NOT NULL`,
  [actor.iss,actor.sub,requestId,actor.role]);
 const row=rows[0];
 if(!row)fail(404,'教学回执不存在。');
 // A teacher still assigned to the class may have lost access to this particular student.
 if(row.work_id!==null)await authorizeWork(client,actor,row.work_id,false);
 else if(row.qa_id!==null)await authorizeDiscussion(client,actor,row.qa_id);
 else if(row.intervention_batch_id!==null)await authorizeInterventionBatch(client,actor,row.intervention_batch_id);
 else if(row.intervention_id!==null)await authorizeIntervention(client,actor,row.intervention_id);
 else if(row.experiment_template_id!==null)await authorizeExperimentTemplate(client,actor,row.experiment_template_id);
 else if(row.experiment_assignment_id!==null){
  await authorizeExperimentAssignment(client,actor,row.experiment_assignment_id);
  if(row.course_ids.length>1){
   await coursesFor(client,actor,row.course_ids);
   for(const target of row.result.targets.slice(1))await authorizeExperimentAssignment(client,actor,target.learningId!);
  }
 }
 else if(row.experiment_run_id!==null)await authorizeExperimentRun(client,actor,row.experiment_run_id);
 else if(row.alert_decision_id!=null)await authorizeDecisionReceipt(client,actor,row.alert_decision_id);
 else await coursesFor(client,actor,row.course_ids);
 return row;
}

export async function getReceipt(pool:Pool,actor:Actor,requestId:string):Promise<Receipt>{
 return inTransaction(pool,async client=>{
  await lockSchool(client,actor);
  return (await readReceipt(client,actor,requestId)).result;
 });
}

async function sharedSources(client:PoolClient,courses:CourseRow[],body:BatchInput){
 const refs=body.questions.flatMap(q=>q.sourceQuestion?[q.sourceQuestion]:[]);
 const sources=new Map<string,PaperSource>();
 if(!refs.length)return sources;
 if(courses.some(c=>c.group_id!==courses[0].group_id||c.term!==courses[0].term))fail(400,'题库题目只能用于同一学期的同一课程组。');
 // Compare the approved originals, including keys and materials. Independent
 // random presentation orders are not a difference between approved versions.
 const {rows}=await client.query<PaperSource&{course_id:number;source:unknown}>(`
  SELECT q.course_id,q.id,q.version,q.question,q.options,q.correct,q.explanation,q.point,q.material,q.definition,v.source
  FROM teaching.questions q JOIN teaching.question_versions v USING(course_id,id,version)
  WHERE q.course_id=ANY($1::int[]) AND q.id=ANY($2::text[]) AND q.enabled AND q.assignment_enabled
   AND ($3 OR q.definition IS NULL)
  ORDER BY q.course_id,q.id`,[courses.map(c=>c.course_id),refs.map(q=>q.id),body.paperVersion===2]);
 const approved=new Map<string,string>();
 const byCourse=new Map<number,Map<string,typeof rows[number]>>();
 for(const row of rows){
  if(!byCourse.has(row.course_id))byCourse.set(row.course_id,new Map());
  byCourse.get(row.course_id)!.set(row.id,row);
 }
 for(const course of courses)for(const [index,item] of body.questions.entries()){
  const ref=item.sourceQuestion;
  if(!ref)continue;
  const at=course.class_name+'第 '+(index+1)+' 题';
  const row=byCourse.get(course.course_id)?.get(ref.id);
  if(!row||row.version!==ref.version)fail(409,at+'已变更、停用或版本不一致，请重新选题。');
  if(row.material&&!course.materials.includes(row.material))fail(409,at+'关联资料不可用，请重新选题。');
  const content=digest(row.source);
  if(approved.has(row.id)&&approved.get(row.id)!==content)fail(409,at+'题库内容不一致，请重新选题。');
  approved.set(row.id,content);
  sources.set(row.id,row);
 }
 return sources;
}

async function batch(client:PoolClient,actor:Actor,courses:CourseRow[],body:BatchInput):Promise<Targets>{
 if(new Set(courses.map(c=>c.course_id)).size!==courses.length)fail(400,'教学班不能重复。');
 for(const [i,c] of courses.entries()){
  if(c.phase==='已结束')fail(409,'已结课的教学班不能布置作业。');
  const target=body.targets[i]??body.sourceCourse;
  if(!target||target.courseId!==c.course_id)fail(409,'教学班已变更，请重新选择。');
  if(body.sourceCourse&&(c.group_id!==courses[0].group_id||c.term!==courses[0].term))fail(409,'课程组或学期已变更，请重新选择。');
  if(c.roster_version!==target.rosterVersion||c.bank_version!==target.bankVersion)
   fail(409,'名单或题库已更新，请刷新后核对。');
 }
 if(body.kind==='测验'&&body.paperVersion!==2)fail(400,'教师测验需要新版试卷。');
 // Compare against the original bank even when it was not selected for delivery.
 const recipients=courses.slice(0,body.targets.length);
 const sources=await sharedSources(client,body.sourceCourse?[courses[courses.length-1],...recipients]:courses,body);
 const check=body.allowPublished?undefined:await confidentialCheck(client,{
  iss:actor.iss,groups:[...new Set(courses.map(c=>c.group_id))],
 });
 const batchId=randomUUID();
 const targets:Targets=[];
 await client.query('INSERT INTO teaching.batches(id,iss,teacher_id) VALUES ($1,$2,$3)',[batchId,actor.iss,actor.sub]);
 for(const course of recipients){
  const courseId=course.course_id;
  for(const [index,q] of body.questions.entries()){
   if(q.material&&!course.materials.includes(q.material))fail(400,course.class_name+'第 '+(index+1)+' 题关联资料不可用。');
  }
  const students=await activeStudentIds(client,courseId);
  if(!students.length)fail(409,'所选教学班没有有效学生。');
  const items=buildPaper(body.questions,course.materials,id=>sources.get(id),randomUUID,body.paperVersion);
  if(!items)fail(400,'请核对题目、资料和分值，整卷总分须为 100 分。');
  check?.([course.group_id],items);
  const assignmentId=randomUUID();
  const {rows}=await client.query<{revision:number}>(`
   INSERT INTO teaching.assignments(id,batch_id,course_id,title,items,kind,paper_version,allow_published,disclosure_groups)
   SELECT $1,$2,$3,$4,$5::jsonb,$7,$8,$9,ARRAY[$10::text] WHERE $6::timestamptz IS NULL OR $6::timestamptz>statement_timestamp()
   RETURNING revision`,[assignmentId,batchId,courseId,body.title,JSON.stringify(items),body.dueAt??null,body.kind??'作业',body.paperVersion??1,body.allowPublished??false,course.group_id]);
  if(!rows.length)fail(400,'截止时间须晚于当前时间。');
  await client.query(`
   INSERT INTO teaching.works(assignment_id,course_id,student_id,due_at)
   SELECT $1,$2,student_id,$3 FROM unnest($4::text[]) AS roster(student_id)`,
   [assignmentId,courseId,body.dueAt??null,students]);
  targets.push({courseId,assignmentId,revision:rows[0].revision});
 }
 return targets;
}

async function deadline(client:PoolClient,course:CourseRow,command:Extract<Command,{kind:'deadline'}>):Promise<Targets>{
 if(course.phase==='已结束')fail(409,'已结课的教学班不能延期。');
 const courseId=course.course_id;
 const {assignmentId,body:{expectedRevision,dueAt}}=command;
 const {rows}=await client.query<{revision:number;allow_published:boolean|null;disclosure_groups:string[];items:PaperItem[]}>(`
  UPDATE teaching.assignments SET revision=revision+1
  WHERE id=$1 AND course_id=$2 AND revision=$3 RETURNING revision,allow_published,disclosure_groups,items`,[assignmentId,courseId,expectedRevision]);
 if(!rows.length)fail(409,'作业已更新，请刷新后核对。');
 if(rows[0].allow_published===false){
  const check=await confidentialCheck(client,{iss:course.iss,groups:rows[0].disclosure_groups});
  check(rows[0].disclosure_groups,rows[0].items);
 }
 const students=await activeStudentIds(client,courseId);
 // Wait out concurrent submissions. The next statement checks time after
 // taking the locks, and must extend every remaining eligible work or none.
 const pending=await client.query<{id:number}>(`
  SELECT id FROM teaching.works WHERE assignment_id=$1 AND course_id=$2
   AND status='待提交' AND student_id=ANY($3::text[]) ORDER BY id FOR NO KEY UPDATE`,[assignmentId,courseId,students]);
 if(!pending.rows.length)fail(409,'没有可延期的待提交作业。');
 const changed=await client.query(`
  UPDATE teaching.works SET due_at=$1::timestamptz,revision=revision+1
  WHERE id=ANY($2::int[]) AND status='待提交' AND $1::timestamptz>statement_timestamp()
   AND (due_at IS NULL OR due_at<$1::timestamptz)`,[dueAt,pending.rows.map(row=>row.id)]);
 if(changed.rowCount!==pending.rows.length)fail(409,'新截止时间须晚于当前时间和原截止时间。');
 return [{courseId,assignmentId,revision:rows[0].revision}];
}

async function changeWork(client:PoolClient,actor:Actor,course:CourseRow,command:WorkCommand):Promise<Targets>{
 const courseId=course.course_id;
 const {workId,body:{expectedRevision}}=command;
 const status={submit:'待提交',grade:'待批阅',publish:'待发布'}[command.kind];
 // Concurrent receipt inserts hold KEY SHARE via their work FK. NO KEY UPDATE
 // serializes state changes without both writers having to upgrade that lock.
 const {rows}=await client.query<{assignment_id:string;items:PaperItem[];paper_version:number;
  disclosure_groups:string[];grades:PaperGrades}>(`
  SELECT w.assignment_id,a.items,a.paper_version,a.disclosure_groups,w.grades FROM teaching.works w JOIN teaching.assignments a ON a.id=w.assignment_id
  WHERE w.id=$1 AND w.course_id=$2 AND w.revision=$3 AND w.status=$4 FOR NO KEY UPDATE OF w`,
  [workId,courseId,expectedRevision,status]);
 const work=rows[0];
 if(!work)fail(409,'作业已更新，请刷新后核对。');
 let updated;
 if(command.kind==='submit'){
  if(course.phase!=='进行中')fail(409,'仅进行中的课程可以交卷。');
  if((command.body.paperVersion??1)!==work.paper_version)fail(409,'试卷格式不一致，请使用新版页面重新核对。');
  const answers=validateAnswers(work.items,command.body.answers,work.paper_version);
  if(!answers)fail(400,'请逐题填写有效答案。');
  // statement_timestamp is taken after the row lock, and is identical in the
  // cutoff predicate and the recorded submission even after a long lock wait.
  updated=await client.query<{revision:number}>(`
   UPDATE teaching.works SET answers=$3::jsonb,submitted_at=statement_timestamp(),submitted_due_at=due_at,
    status='待批阅',revision=revision+1
   WHERE id=$1 AND revision=$2 AND status='待提交' AND student_id=$4
    AND (due_at IS NULL OR statement_timestamp()<=due_at) RETURNING revision`,
   [workId,expectedRevision,JSON.stringify(answers),actor.sub]);
  if(!updated.rows.length)fail(409,'已超过提交截止时间。');
 }else if(command.kind==='grade'){
  const result=gradePaper(work.items,command.body.grades,command.body.comment);
  if(!result)fail(400,'请核对每题得分并为扣分题填写评语。');
  updated=await client.query<{revision:number}>(`
   UPDATE teaching.works SET grades=$3::jsonb,comment=$4,score_units=$5,teacher_id=$6,
    graded_at=statement_timestamp(),status='待发布',revision=revision+1
   WHERE id=$1 AND revision=$2 AND status='待批阅' RETURNING revision`,
   [workId,expectedRevision,JSON.stringify(result.grades),result.comment,result.scoreUnits,actor.sub]);
 }else{
  // The locked row is the sole source of marks, feedback and original
  // permissions. Only check and record answers that will actually be sent.
  for(const id of command.body.withdrawAnswers??[]){
   const saved=work.grades[id];
   if(!saved?.releaseAnswer)fail(400,'只能取消本次批阅已勾选的参考答案和解析。');
   saved.releaseAnswer=false;
  }
  await publishAnswers(client,{iss:actor.iss,groups:work.disclosure_groups},courseId,work.items,work.grades);
  updated=await client.query<{revision:number}>(`
   UPDATE teaching.works SET grades=$4::jsonb,published_by=$3,result_published_at=statement_timestamp(),status='已发布',revision=revision+1
   WHERE id=$1 AND revision=$2 AND status='待发布' RETURNING revision`,[workId,expectedRevision,actor.sub,JSON.stringify(work.grades)]);
 }
 if(!updated.rows.length)fail(409,'作业已更新，请刷新后核对。');
 return [{courseId,assignmentId:work.assignment_id,workId,revision:updated.rows[0].revision,
  ...(command.kind==='publish'&&command.body.withdrawAnswers?{withdrawAnswers:command.body.withdrawAnswers}:{})}];
}

function validatedCommand(input:Command):Command{
 if(isExperiment(input))return parseExperiment(input);
 if(input.kind==='publish'){
  const parsed=publishSchema.safeParse(input.body);
  if(!parsed.success)fail(400,'请核对发布内容和参考答案公开选项。');
  return {...input,body:parsed.data};
 }
 if(input.kind==='alertDecision'){
  const parsed=alertDecisionSchema.safeParse(input.body);
  if(!parsed.success)fail(400,'请核对预警处置内容。');
  return {...input,body:parsed.data};
 }
 if(input.kind==='intervene'){
  const parsed=interveneSchema.safeParse(input.body);
  if(!parsed.success)fail(400,'请核对干预内容。');
  return {...input,body:parsed.data};
 }
 return input;
}

export async function execute(pool:Pool,actor:Actor,requestId:string,input:Command):Promise<Receipt>{
 const command=validatedCommand(input);
 return inTransaction(pool,async client=>{
  await lockSchool(client,actor);
  const courses=await authorizeCommand(client,actor,command);
  const checksum=digest(command);
  const key=[actor.iss,actor.sub,requestId];
  const claimed=await client.query(`
   INSERT INTO teaching.receipts(iss,actor_id,request_id,actor_role,command_kind,digest,course_ids,work_id)
   VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (iss,actor_id,request_id) DO NOTHING`,
   [...key,actor.role,command.kind,checksum,courses.map(c=>c.course_id),'workId' in command?command.workId:null]);
  if(!claimed.rowCount){
   // INSERT waits for the first writer. A separate READ COMMITTED statement
   // now sees its result, even when the request's original version is stale.
   const original=await readReceipt(client,actor,requestId);
   if(original.digest!==checksum)fail(409,'此请求编号已用于其他内容，请核对原回执。');
   return original.result;
  }
  if(command.kind==='batch'||command.kind==='publish'||command.kind==='deadline'||command.kind==='intervene'&&command.body.quiz)
   await lockDisclosures(client,actor.iss,courses.map(c=>c.course_id));
  if(command.kind!=='graph'&&command.kind!=='restoreGraph'){
   const exclusive=command.kind==='expAssign'||command.kind==='expExtend'||command.kind==='alertDecision'||
    (command.kind==='intervene'&&!!(command.body.alertVersion||command.body.parentId));
   await lockCourseActivity(client,courses.map(c=>c.course_id),exclusive?'exclusive':'shared');
  }
  const targets=isExperiment(command)?await recordExperiment(client,actor,courses[0],command,courses):
   command.kind==='alertDecision'?await recordDecision(client,actor,courses[0],command.body):
   isIntervention(command)?await recordIntervention(client,actor,courses[0],command):
   command.kind==='graph'||command.kind==='restoreGraph'?await recordGraph(client,actor,courses[0],command):
   'courseId' in command?await recordLearning(client,actor,courses[0],command):
   command.kind==='batch'?await batch(client,actor,courses,command.body):
   command.kind==='deadline'?await deadline(client,courses[0],command):
   await changeWork(client,actor,courses[0],command);
  const event=await client.query<{created_at:Date}>(`
   INSERT INTO teaching.events(iss,actor_id,request_id,command_kind)
   VALUES ($1,$2,$3,$4) RETURNING created_at`,[...key,command.kind]);
  const receipt={requestId,kind:command.kind,committedAt:event.rows[0].created_at.toISOString(),targets};
  // Some objects are created in this transaction. Only now can the receipt
  // reference them for the same student-level authorization on later replays.
  if(command.kind==='alertDecision'){
   await client.query(`UPDATE teaching.receipts SET result=$4::jsonb,alert_decision_id=$5
    WHERE iss=$1 AND actor_id=$2 AND request_id=$3`,[...key,JSON.stringify(receipt),command.body.decisionId]);
   return receipt;
  }
  const qaId=command.kind==='ask'||command.kind==='reply'?command.body.questionId:null;
  const batchId=command.kind==='intervene'?command.body.interventionId:null;
  const itemId='itemId' in command.body?command.body.itemId:null;
  const templateId=command.kind==='expTemplate'?command.body.templateId:null;
  const assignmentId=command.kind==='expAssign'||command.kind==='expExtend'?command.body.assignmentId:null;
  const runId='runId' in command.body?command.body.runId:null;
  await client.query(`
   UPDATE teaching.receipts SET result=$4::jsonb,qa_id=$5,intervention_batch_id=$6,intervention_id=$7,
    experiment_template_id=$8,experiment_assignment_id=$9,experiment_run_id=$10
   WHERE iss=$1 AND actor_id=$2 AND request_id=$3`,
   [...key,JSON.stringify(receipt),qaId,batchId,itemId,templateId,assignmentId,runId]);
  return receipt;
 });
}
