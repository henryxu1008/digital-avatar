import type {Pool} from 'pg';
import {authorizedCourses,inTransaction,lockSchool,roster} from './db.ts';
import {fail,type Actor} from './context.ts';

// Recheck the bound session under the same shared school lock used by grade
// publication. A roster import must not commit between admission and dispatch.
// Never substitute a caller's creditStudentIds or a local classroom number.
export function schoolTransfer<T>(pool:Pool,actor:Actor,courseId:number,version:number,ids:string[],receiptOnly:boolean,
 apply:()=>Promise<T>){
 if(actor.role!=='教师端')fail(403,'仅任课教师可以发放课程积分。');
 if(!Number.isSafeInteger(courseId)||courseId<1||courseId>2147483647||
  !Number.isSafeInteger(version)||version<1||version>2147483647)fail(400,'请指定教学班和当前名单版本。');
 return inTransaction(pool,async client=>{
  await lockSchool(client,actor);
  const [course]=await authorizedCourses(client,actor,courseId);
  if(!course||course.phase!=='进行中')fail(403,'当前教学班不可发放积分。');
  // An authorized teacher can still reconcile their own exact receipt after
  // a student moves. This returns no roster data and never writes to Redis.
  if(receiptOnly)return apply();
  const recipients=await client.query(roster+' AND a.id=ANY($3::text[])',[courseId,null,ids]);
  if(recipients.rowCount!==ids.length)fail(403,'所选学生不在服务端授权范围内。');
  if(course.roster_version!==version)fail(409,'教学班名单已更新，请重新核对。');
  return apply();
 });
}
