import {createHash,randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {z} from 'zod';
import {authorizeCourse,inTransaction,lockCourseActivity,normalizeCourseQAQuestion,snapshot} from './db.ts';
import {fail,type Actor} from './context.ts';

type Redis=(command:(string|number)[])=>Promise<unknown>;
const delivery=z.strictObject({
 iss:z.string(),studentId:z.string(),requestId:z.string(),courseId:z.number().int(),
 question:z.string(),answer:z.string(),askedAt:z.iso.datetime(),time:z.iso.datetime(),
 receipt:z.object({digest:z.string(),text:z.string()}).passthrough()
});

// Pending deliveries are produced only by the gateway's settlement script.
// Both the foreground request and any server instance may deliver a turn.
export function courseChat(pool:Pool,issuer:string,redis:Redis){
 const outbox='teaching:chat:'+createHash('sha256').update(issuer).digest('hex');
 async function deliver(field:string,raw:string){
  const turn=delivery.parse(JSON.parse(raw));
  const {iss,studentId,requestId,courseId,question,answer,time,receipt}=turn;
  if(iss!==issuer||field!==studentId+':'+requestId)throw Error('Invalid course receipt scope');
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
     (id,course_id,student_id,question,normalized,asked_at,answer,answered_at,gateway_request_id)
    SELECT $1,c.course_id,$2,$3,$4,answered-elapsed,$6,answered,$7
    FROM teaching.courses c CROSS JOIN delivered
    WHERE c.iss=$8 AND c.course_id=$9
    ON CONFLICT (course_id,student_id,gateway_request_id) DO NOTHING RETURNING id`,
    [randomUUID(),studentId,question,normalizeCourseQAQuestion(question),turn.askedAt,answer,requestId,iss,courseId,time]);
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
  await redis(['HDEL',outbox,field]);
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
 let cursor='0',running=false;
 async function drain(){
  if(running)return;
  running=true;
  try{
   const [next,entries]=await redis(['HSCAN',outbox,cursor,'COUNT',32]) as [string,string[]];
   for(let i=0;i<entries.length;i+=2){
    try{await deliver(entries[i],entries[i+1])}
    catch{console.error('Course answer still pending delivery')}
   }
   cursor=next;
  }finally{running=false}
 }
 return {outbox,open,drain};
}
