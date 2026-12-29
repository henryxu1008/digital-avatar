import {createHash,randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {z} from 'zod';
import {authorizeCourse,inTransaction,lockCourseActivity,normalizeCourseQAQuestion,snapshot} from './db.ts';
import {readWork} from './read.ts';
import {homeworkGuidance,projectHomework} from '../../shared/homework-tutor.ts';
import {maskTeachingText} from '../../shared/review-input.ts';
import {fail,type Actor} from './context.ts';
import {deliveryFailures,recoveryLog,type DeliveryFailure} from './recovery-log.ts';

type Redis=(command:(string|number)[])=>Promise<unknown>;
const scanPage=z.tuple([z.string().regex(/^\d+$/),z.array(z.string()).refine(entries=>entries.length%2===0)]);
const pendingCount=z.int().nonnegative();
const link=z.strictObject({workId:z.int().positive().max(2147483647),itemId:z.uuid()});
const tutoring=z.strictObject({
 mode:z.literal('作业辅导'),question:z.string().trim().min(1).max(2000),sources:z.tuple([]),
 tutoring:link.extend({actor:z.string(),revision:z.int().positive(),answer:z.string().max(6000).optional()})
});
const delivery=z.strictObject({
 homework:link.optional(),
 iss:z.string(),studentId:z.string(),requestId:z.string(),courseId:z.number().int(),
 question:z.string(),answer:z.string(),askedAt:z.iso.datetime(),time:z.iso.datetime(),
 receipt:z.object({digest:z.string(),text:z.string()}).passthrough()
});

// Pending deliveries are produced only by the gateway's settlement script.
// Both the foreground request and any server instance may deliver a turn.
export function courseChat(pool:Pool,issuer:string,redis:Redis){
 const outbox='teaching:chat:'+createHash('sha256').update(issuer).digest('hex');
 async function save(turn:z.infer<typeof delivery>){
  const {iss,studentId,requestId,courseId,question,answer,time,receipt}=turn;
  await inTransaction(pool,async client=>{
   await lockCourseActivity(client,[courseId]);
   // Authorization was checked before invoking the model. A roster change
   // after settlement may hide this history but must not erase the event.
   // Study snapshots use the database clock. If the gateway runs ahead,
   // shift the pair together so a committed reply is already visible.
   // Keep the original duration, delayed deliveries and billing receipt.
   const {rows}=await client.query<{id:string}>(`
    WITH delivered AS (
     SELECT least($10::timestamptz,statement_timestamp()) AS answered,
      greatest($10::timestamptz-$5::timestamptz,interval '0') AS elapsed
    )
    INSERT INTO teaching.discussions
     (id,course_id,student_id,question,normalized,asked_at,answer,answered_at,gateway_request_id,homework_id,homework_item)
    SELECT $1,c.course_id,$2,$3,$4,answered-elapsed,$6,answered,$7,$11,$12
    FROM teaching.courses c CROSS JOIN delivered
    WHERE c.iss=$8 AND c.course_id=$9
    ON CONFLICT (course_id,student_id,gateway_request_id) DO NOTHING RETURNING id`,
    [randomUUID(),studentId,question,normalizeCourseQAQuestion(question),turn.askedAt,answer,requestId,iss,courseId,time,turn.homework?.workId,turn.homework?.itemId]);
   if(rows.length){
    await client.query(`INSERT INTO teaching.chat_receipts
     (iss,student_id,request_id,discussion_id,receipt) VALUES ($1,$2,$3,$4,$5)`,
     [iss,studentId,requestId,rows[0].id,JSON.stringify(receipt)]);
   }else{
    const saved=await client.query(`SELECT 1 FROM teaching.chat_receipts
     WHERE iss=$1 AND student_id=$2 AND request_id=$3 AND receipt::json->>'digest'=$4`,
     [iss,studentId,requestId,receipt.digest]);
    if(!saved.rows.length)throw Error('Course receipt mismatch');
   }
  });
 }
 async function deliver(field:string,raw:string,failures?:ReturnType<typeof deliveryFailures>){
  let stage:DeliveryFailure='invalid';
  try{
   const turn=delivery.parse(JSON.parse(raw));
   if(turn.iss!==issuer||field!==turn.studentId+':'+turn.requestId)throw Error('Invalid course receipt scope');
   stage='postgresFailed';
   await save(turn);
   stage='redisFailed';
   // Another worker or the foreground request may have acknowledged it first.
   const removed=await redis(['HDEL',outbox,field]);
   if(removed!==1&&removed!==0)failures?.record('invalid');
   return removed===1;
  }catch(error){
   if(!failures)throw error; // foreground requests must see the original error
   failures.record(stage);
   return false;
  }
 }
 async function open(actor:Actor,courseId:number,requestId:string,digest:string){
  if(actor.iss!==issuer||actor.role!=='学生端'||courseId<1||courseId>2147483647)fail(404,'教学资源不存在。');
  // Read Redis before PostgreSQL. Removing an outbox entry is safe only
  // after commit, so a concurrent drain cannot leave a gap between reads.
  const field=actor.sub+':'+requestId;
  const pending=await redis(['HGET',outbox,field]);
  if(typeof pending==='string')await deliver(field,pending);
  return snapshot(pool,async client=>{
   const course=await authorizeCourse(client,actor,courseId,false);
   const {rows}=await client.query<{receipt:string}>(`SELECT receipt FROM teaching.chat_receipts
    WHERE iss=$1 AND student_id=$2 AND request_id=$3`,[issuer,actor.sub,requestId]);
   if(rows.length){
    const saved=JSON.parse(rows[0].receipt);
    if(saved.digest!==digest)fail(409,'请求编号已被使用。');
    return saved;
   }
   if(course.phase!=='进行中')fail(409,'仅进行中的课程可以提问。');
   return null;
  });
 }
 // Accept only a reference to the selected item. The student-facing paper
 // and private prior turns come from a single authorized database snapshot.
 async function tutor(actor:Actor,courseId:number,raw:unknown){
  const input=tutoring.safeParse(raw);
  if(!input.success)fail(400,'作业辅导请求无效。');
  const {question,tutoring:{workId,itemId,revision,answer,actor:owner}}=input.data;
  if(actor.iss!==issuer||actor.role!=='学生端'||owner!==encodeURIComponent(JSON.stringify([issuer,actor.sub,actor.role])))
   fail(403,'校园身份已变化，请刷新后重试。');
  const read=async (client:PoolClient)=>{
   const {work}=await readWork(client,actor,workId,false,true);
   const index=work.items.findIndex(q=>q.id===itemId);
   if(work.courseId!==courseId||work.studentId!==actor.sub||work.kind==='测验'||index<0)fail(404,'教学资源不存在。');
   if(work.status!=='待提交'||work.revision!==revision)fail(409,'答卷已更新，请刷新后再提问。');
   const course=await authorizeCourse(client,actor,courseId,false);
   if(course.phase!=='进行中')fail(409,'仅进行中的课程可以提问。');
   if(work.dueAt&&(await client.query('SELECT statement_timestamp()>$1::timestamptz AS expired',[work.dueAt])).rows[0].expired)
    fail(409,'已超过提交截止时间。');
   return {work,index,course};
  };
  const modelInput=await snapshot(pool,async client=>{
   const {work,index,course}=await read(client);
   const student={id:work.studentId,name:work.studentName};
   const mask=(v:string)=>maskTeachingText(v,student);
   const item=projectHomework(work,index,answer)!;
   const {rows}=await client.query<{question:string;answer:string}>(`
    SELECT left(question,300) AS question,left(answer,1000) AS answer FROM teaching.discussions
    WHERE course_id=$1 AND student_id=$2 AND homework_id=$3 AND homework_item=$4
    ORDER BY asked_at DESC,id DESC LIMIT 3`,[courseId,actor.sub,workId,itemId]);
   return JSON.stringify({
    courseTitle:course.name,mode:'作业辅导',question:mask(question),sources:[],
    homework:{...item,title:mask(item.title),question:mask(item.question),
     materialText:item.materialText&&mask(item.materialText),studentAnswer:item.studentAnswer&&mask(item.studentAnswer)},
    recentConversation:rows.reverse().map(turn=>({mode:'作业辅导',question:mask(turn.question),answer:mask(turn.answer)}))
   });
  });
  return {modelInput,homework:{workId,itemId},guidance:homeworkGuidance,verify:()=>snapshot(pool,read)};
 }
 const log=recoveryLog('course-chat');
 let cursor='0',running:Promise<void>|undefined;
 async function batch(){
  const [next,entries]=scanPage.parse(await redis(['HSCAN',outbox,cursor,'COUNT',32]));
  const failures=deliveryFailures();
  let processed=0;
  for(let i=0;i<entries.length;i+=2){
   if(await deliver(entries[i],entries[i+1],failures))processed++;
  }
  cursor=next;
  // HSCAN can yield an empty page while other pages still contain work.
  const pending=pendingCount.parse(await redis(['HLEN',outbox]));
  log.success({pending,processed,...failures.counts});
 }
 function drain(){
  return running??=batch().catch(error=>{log.failure('redis',error);throw error})
   .finally(()=>{running=undefined});
 }
 return {outbox,open,drain,tutor};
}
