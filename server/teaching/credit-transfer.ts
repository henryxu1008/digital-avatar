import type {Pool} from 'pg';
import {z} from 'zod';
import {authorizedCourses,inTransaction,lockSchool,roster,type CourseRow} from './db.ts';
import {fail,type Actor} from './context.ts';

// Recheck the bound session under the same shared school lock used by grade
// publication. A roster import must not commit between admission and dispatch.
// Never substitute a caller's creditStudentIds or a local classroom number.
export function schoolTransfer<T>(pool:Pool,actor:Actor,courseId:number,version:number,ids:string[],receiptOnly:boolean,
 apply:(course:CourseRow)=>Promise<T>){
 if(actor.role!=='教师端')fail(403,'仅任课教师可以发放课程积分。');
 if(!Number.isSafeInteger(courseId)||courseId<1||courseId>2147483647||
  !Number.isSafeInteger(version)||version<1||version>2147483647)fail(400,'请指定教学班和当前名单版本。');
 return inTransaction(pool,async client=>{
  await lockSchool(client,actor);
  const [course]=await authorizedCourses(client,actor,courseId);
  if(!course||course.phase!=='进行中')fail(403,'当前教学班不可发放积分。');
  // An authorized teacher can still reconcile their own exact receipt after
  // a student moves. This returns no roster data and never writes to Redis.
  if(receiptOnly)return apply(course);
  const recipients=await client.query(roster+' AND a.id=ANY($3::text[])',[courseId,null,ids]);
  if(recipients.rowCount!==ids.length)fail(403,'所选学生不在服务端授权范围内。');
  if(course.roster_version!==version)fail(409,'教学班名单已更新，请重新核对。');
  return apply(course);
 });
}

const positive=z.int().positive().max(2147483647);
const part=z.strictObject({
 courseId:positive,rosterVersion:positive,
 ids:z.array(z.string().regex(/^[-\w.:]{1,128}$/)).min(1).max(1000)
});
const plan=z.strictObject({
 action:z.literal('course-transfer'),actorId:z.string(),id:z.uuid(),previous:z.uuid().nullable(),
 amount:z.number().positive().max(1000000).refine(n=>Math.round(n*10000)/10000===n),
 batches:z.array(part).min(1).max(1000)
});
type Batch=z.infer<typeof plan>;
type Allocation=z.infer<typeof part>&{classId:string};

// All batches use the same teaching snapshot and the same school/session
// lock until Redis has atomically applied (or rejected) the entire transfer.
export function schoolBatch<T>(pool:Pool,actor:Actor,body:unknown,
 apply:(plan:Batch,groups:Allocation[])=>Promise<T>){
 if(actor.role!=='教师端')fail(403,'仅任课教师可以发放课程积分。');
 const parsed=plan.safeParse(body);
 if(!parsed.success||parsed.data.actorId!==actor.sub)fail(400,'课程发放参数无效。');
 const {batches}=parsed.data;
 const ids=batches.flatMap(b=>b.ids),courseIds=batches.map(b=>b.courseId);
 if(ids.length>1000||new Set(ids).size!==ids.length||new Set(courseIds).size!==batches.length)
  fail(400,'班级或收款人重复，或超过单笔发放上限。');
 return inTransaction(pool,async client=>{
  await lockSchool(client,actor);
  const courses=new Map((await authorizedCourses(client,actor)).map(c=>[c.course_id,c]));
  const groups=batches.map(({courseId,rosterVersion,ids})=>{
   const c=courses.get(courseId);
   if(!c||c.phase!=='进行中')fail(403,'当前教学班不可发放积分。');
   if(c.roster_version!==rosterVersion)fail(409,'教学班名单已更新，请重新核对。');
   return {courseId,rosterVersion,classId:c.class_id,ids:[...ids].sort()};
  }).sort((a,b)=>a.courseId-b.courseId);
  const first=courses.get(groups[0].courseId)!;
  if(groups.length>1&&(!first.group_id||groups.some(g=>courses.get(g.courseId)!.group_id!==first.group_id)))
   fail(409,'教学班不属于同一课程组，请重新核对。');
  const found=await client.query(`SELECT a.id FROM teaching.accounts a
   JOIN teaching.class_members m ON m.iss=a.iss AND m.account_id=a.id
   JOIN unnest($2::text[],$3::text[]) r(class_id,id) ON r.class_id=m.class_id AND r.id=a.id
   WHERE a.iss=$1 AND a.enabled AND a.role='学生端'`,[actor.iss,groups.flatMap(g=>g.ids.map(()=>g.classId)),groups.flatMap(g=>g.ids)]);
  if(found.rowCount!==ids.length)fail(403,'所选学生不在服务端授权范围内。');
  return apply(parsed.data,groups);
 });
}

type Debit={id:string;courseId:number;classId?:string;time:string;units:number;recipientIds?:string[]};
// A teacher may review their own debits, but a class transfer or account
// revocation must also remove access to the old recipient details.
export function schoolReceiptPage<T>(pool:Pool,actor:Actor,read:()=>Promise<{debits:Debit[];data:T}>){
 if(actor.role!=='教师端')fail(403,'仅教师可以查看发放记录。');
 return inTransaction(pool,async client=>{
  await lockSchool(client,actor);
  const courses=new Map((await authorizedCourses(client,actor)).map(c=>[c.course_id,c]));
  const {debits,data}=await read();
  const visible=debits.filter(d=>courses.has(d.courseId)&&(!d.classId||courses.get(d.courseId)!.class_id===d.classId));
  const classIds=[...new Set(visible.map(d=>courses.get(d.courseId)!.class_id))];
  const {rows}=await client.query<{class_id:string;id:string}>(`
   SELECT m.class_id,a.id FROM teaching.accounts a JOIN teaching.class_members m ON m.iss=a.iss AND m.account_id=a.id
   WHERE a.iss=$1 AND a.enabled AND a.role='学生端' AND m.class_id=ANY($2::text[]) AND a.id=ANY($3::text[])`,
   [actor.iss,classIds,[...new Set(visible.flatMap(d=>d.recipientIds??[]))]]);
  const permitted=new Set(rows.map(m=>JSON.stringify([m.class_id,m.id])));
  const records=visible.map(d=>{
   const c=courses.get(d.courseId)!,ids=d.recipientIds??[];
   return {id:d.id,courseId:d.courseId,time:d.time,amount:-d.units/10000,
    each:ids.length?-d.units/10000/ids.length:0,
    ids:ids.filter(id=>permitted.has(JSON.stringify([c.class_id,id])))};
  });
  return {records,...data};
 });
}
