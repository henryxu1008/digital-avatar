import type {PoolClient} from 'pg';
import type {PaperSource} from '../../shared/assignment-rules.ts';
import type {InterveneInput,InterventionCommand,Receipt} from '../../shared/teaching-api.ts';
import {fail,type Actor} from './context.ts';
import {activeStudentIds,authorizeCourse,type CourseRow} from './db.ts';
import {authorizeIntervention} from './intervention-read.ts';
import {prepareAlertIntervention} from './alert-commands.ts';
import {checkRetestDisclosure} from './disclosure.ts';
import {appendQuizAttempt,practiceQuestion} from './learning-commands.ts';

type Step=Exclude<InterventionCommand,{kind:'intervene'}>;
type Revision={revision:number};
const missing=()=>fail(404,'教学资源不存在。');

// Authorization precedes the receipt claim. Status and content versions are
// checked only on first execution, under the same school lock.
export async function authorizeInterventionCommand(client:PoolClient,actor:Actor,command:InterventionCommand){
 if(command.kind!=='intervene'){
  if(actor.role!=='学生端')return missing();
  const course=await authorizeIntervention(client,actor,command.body.itemId);
  return course.course_id===command.courseId?course:missing();
 }
 if(actor.role!=='教师端')return missing();
 const {courseId,body:{wholeClass,studentId,parentId}}=command;
 if(wholeClass===true?studentId||parentId:!studentId)fail(400,'请明确选择一名学生或全班。');
 const course=await authorizeCourse(client,actor,courseId,false);
 if(studentId&&!(await activeStudentIds(client,courseId)).includes(studentId))return missing();
 if(parentId&&(await authorizeIntervention(client,actor,parentId)).course_id!==courseId)return missing();
 return course;
}

async function send(client:PoolClient,teacherId:string,course:CourseRow,body:InterveneInput){
 const courseId=course.course_id;
 const {interventionId,studentId,wholeClass,resource,quiz,parentId}=body;
 if(body.rosterVersion!==course.roster_version)fail(409,'教学班名单已更新，请刷新后重新确认接收人。');
 const students=wholeClass===true?await activeStudentIds(client,courseId):studentId?[studentId]:[];
 if(!students.length)fail(409,'当前没有可接收干预的学生。');
 if(parentId){
  const parent=await client.query(`
   SELECT 1 FROM teaching.interventions
   WHERE id=$1 AND course_id=$2 AND student_id=$3 AND feedback_at IS NOT NULL`,[parentId,courseId,studentId]);
  if(!parent.rowCount)fail(409,'只能跟进同一学生已经反馈的干预。');
 }
 if(resource){
  const current=await client.query(`
   SELECT 1 FROM teaching.resources WHERE course_id=$1 AND id=$2 AND version=$3 AND enabled`,
   [courseId,resource.id,resource.version]);
  if(!current.rowCount)fail(409,'学习资料已变更或停用，请刷新后核对。');
 }
 if(body.adviceOnly&&(quiz||body.alertVersion))fail(400,'复测和预警干预需要完整的学习流程。');
 const q=quiz?await practiceQuestion(client,courseId,quiz.id,quiz.version):undefined;
 if(q)await checkRetestDisclosure(client,courseId,q);
 const link=await prepareAlertIntervention(client,course,body);
 // One statement establishes the publication and every recipient's baseline
 // from the same snapshot. A conflicting parent rolls back the entire batch.
 const inserted=await client.query<{id:string}>(`
  WITH publication AS (
   INSERT INTO teaching.intervention_batches
    (id,course_id,teacher_id,whole_class,kind,message,resource_id,resource_version,
     question_id,question_version,question,options,correct,explanation,point,material,definition)
   VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15,$16,$19::jsonb)
   ON CONFLICT (id) DO NOTHING RETURNING id,course_id,question_id,question_version
  )
  INSERT INTO teaching.interventions(id,course_id,batch_id,student_id,parent_id,baseline_id,advice_only)
  SELECT gen_random_uuid(),b.course_id,b.id,s.student_id,$18,baseline.id,$20
  FROM publication b CROSS JOIN unnest($17::text[]) AS s(student_id)
  LEFT JOIN LATERAL (
   SELECT a.id FROM teaching.quiz_attempts a
   WHERE a.course_id=b.course_id AND a.student_id=s.student_id
    AND a.question_id=b.question_id AND a.version=b.question_version
   ORDER BY a.revision DESC LIMIT 1
  ) baseline ON true
  ON CONFLICT (parent_id) DO NOTHING RETURNING id`,
  [interventionId,courseId,teacherId,wholeClass===true,body.kind,body.message,resource?.id??null,resource?.version??null,
   q?.id??null,q?.version??null,q?.question??null,q&&!q.definition?JSON.stringify(q.options):null,q?.definition?null:q?.correct??null,
   q?.explanation??null,q?.point??null,q?.material??null,students,parentId??null,q?.definition?JSON.stringify(q.definition):null,body.adviceOnly===true]);
 if(inserted.rowCount!==students.length)fail(409,'干预或后续跟进已经发送，请刷新后核对。');
 if(link)await link(teacherId,inserted.rows[0].id);
 return {courseId,learningId:interventionId,revision:1};
}

async function advance(client:PoolClient,studentId:string,command:Step){
 const {courseId,body:{itemId,expectedRevision}}=command;
 const key=[itemId,courseId,studentId,expectedRevision];
 let updated;
 if(command.kind==='receive'){
  updated=await client.query<Revision>(`
   UPDATE teaching.interventions SET accepted_at=statement_timestamp(),revision=revision+1
   WHERE id=$1 AND course_id=$2 AND student_id=$3 AND revision=$4 AND accepted_at IS NULL
   RETURNING revision`,key);
 }else if(command.kind==='learn'){
  updated=await client.query<Revision&{resource_id:string|null;resource_version:number|null}>(`
   UPDATE teaching.interventions i SET learned_at=statement_timestamp(),revision=i.revision+1
   FROM teaching.intervention_batches b
   WHERE i.id=$1 AND i.course_id=$2 AND i.student_id=$3 AND i.revision=$4 AND i.batch_id=b.id
    AND i.accepted_at IS NOT NULL AND i.learned_at IS NULL
   RETURNING i.revision,b.resource_id,b.resource_version`,key);
  const row=updated.rows[0];
  if(row?.resource_id){
   // Only this assigned version may be completed even if no longer active.
   // A second intervention on a completed resource leaves its time and revision intact.
   await client.query(`
    INSERT INTO teaching.resource_progress AS p
     (course_id,student_id,resource_id,version,progress,completed_at)
    VALUES ($1,$2,$3,$4,100,statement_timestamp())
    ON CONFLICT (course_id,student_id,resource_id,version) DO UPDATE
     SET progress=100,revision=p.revision+1,updated_at=statement_timestamp(),completed_at=statement_timestamp()
    WHERE p.progress<100`,[courseId,studentId,row.resource_id,row.resource_version]);
  }
 }else if(command.kind==='retest'){
  // Lock this item before adding a new attempt. Neither an ordinary practice
  // result nor a previous retest can be supplied as evidence for this item.
  const {rows:[q]}=await client.query<PaperSource>(`
   SELECT b.question_id AS id,b.question_version AS version,b.question,b.options,b.correct,b.explanation,b.point,b.material,b.definition
   FROM teaching.interventions i JOIN teaching.intervention_batches b ON b.id=i.batch_id
   WHERE i.id=$1 AND i.course_id=$2 AND i.student_id=$3 AND i.revision=$4 AND i.learned_at IS NOT NULL
    AND b.question_id IS NOT NULL AND i.attempt_id IS NULL AND i.feedback_at IS NULL
   FOR NO KEY UPDATE OF i`,key);
  if(!q)fail(409,'请在确认学习后完成指定复测，并核对当前进度。');
  const attempt=await appendQuizAttempt(client,studentId,courseId,q,command.body,command.body.expectedAttemptRevision);
  updated=await client.query<Revision>(`
   UPDATE teaching.interventions SET attempt_id=$5,revision=revision+1
   WHERE id=$1 AND course_id=$2 AND student_id=$3 AND revision=$4 AND attempt_id IS NULL
   RETURNING revision`,[...key,attempt.id]);
 }else{
  updated=await client.query<Revision>(`
   UPDATE teaching.interventions i SET feedback=$5,feedback_at=statement_timestamp(),accepted_at=coalesce(i.accepted_at,statement_timestamp()),revision=i.revision+1
   FROM teaching.intervention_batches b
   WHERE i.id=$1 AND i.course_id=$2 AND i.student_id=$3 AND i.revision=$4 AND i.batch_id=b.id
    AND (i.learned_at IS NOT NULL OR i.advice_only AND b.question_id IS NULL)
    AND (b.question_id IS NULL OR i.attempt_id IS NOT NULL) AND i.feedback_at IS NULL
   RETURNING i.revision`,[...key,command.body.feedback]);
 }
 if(!updated.rows.length)fail(409,'请核对干预进度，并按顺序完成各项任务。');
 return {courseId,learningId:itemId,revision:updated.rows[0].revision};
}

export async function recordIntervention(client:PoolClient,actor:Actor,course:CourseRow,command:InterventionCommand):Promise<Receipt['targets']>{
 if(course.phase!=='进行中')fail(409,'仅进行中的课程可以发送或完成干预。');
 return [command.kind==='intervene'?await send(client,actor.sub,course,command.body):await advance(client,actor.sub,command)];
}
