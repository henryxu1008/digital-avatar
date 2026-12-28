import type {PoolClient} from 'pg';
import {questionIdentity} from '../../shared/question-identity.ts';
import type {PaperItem} from '../../shared/assignment-rules.ts';
import type {RosterSnapshot} from './roster.ts';
import {assignmentUse,practiceUse} from './question-bank.ts';
import {fail} from './context.ts';

type Face=Parameters<typeof questionIdentity>[0];
type Entry={group_id:string;id:string|null;face:Face};
function keys({group_id,id,face}:Entry){
 return [JSON.stringify([group_id,'content',questionIdentity(face)]),
  ...(id?[JSON.stringify([group_id,'source',id])]:[])];
}
function conflicts(known:Set<string>,item:Entry){
 if(keys(item).some(key=>known.has(key)))fail(409,'同一课程组的作业题与自测题发生用途冲突，请更换题目并核对历史用途。');
}

// Versions, issued papers and older practice snapshots are all evidence.
// Query the opposite use only, in the affected school and course groups.
async function usageKeys(client:PoolClient,iss:string,groups:string[],practice:boolean){
 const {rows}=await client.query<Entry>(`
  SELECT coalesce(u.group_id,c.group_id) AS group_id,u.id,u.face
  FROM teaching.question_uses u JOIN teaching.courses c USING(course_id)
  WHERE c.iss=$1 AND u.practice=$3 AND coalesce(u.group_id,c.group_id)=ANY($2::text[])`,[iss,groups,practice]);
 return new Set(rows.flatMap(keys));
}

// Called under the exclusive school lock. Preserve a moved section's old
// scope before changing group_id, then compare newly activated questions
// with the final history of every section in the same transaction. Existing
// conflicts are reported by preflight and must never prevent revocation.
export async function prepareBankSeparation(client:PoolClient,{iss,courses}:RosterSnapshot){
 const {rows}=await client.query<{course_id:number;external_id:string;group_id:string;linked:boolean}>(`
  SELECT course_id,external_id,group_id,linked FROM teaching.courses WHERE iss=$1`,[iss]);
 const previous=new Map(rows.map(row=>[row.external_id,row]));
 const moved=courses.filter(c=>previous.has(c.externalId)&&previous.get(c.externalId)!.group_id!==c.groupId);
 if(moved.length){
  await client.query(`
   INSERT INTO teaching.past_question_uses (course_id,group_id,id,practice,face)
   SELECT u.course_id,c.group_id,u.id,u.practice,u.face FROM teaching.question_uses u
    JOIN teaching.courses c USING(course_id) WHERE u.course_id=ANY($1::int[]) AND u.group_id IS NULL
   EXCEPT SELECT * FROM teaching.past_question_uses WHERE course_id=ANY($1::int[])`,
   [moved.map(c=>previous.get(c.externalId)!.course_id)]);
 }
 const active=await client.query<{course_id:number;id:string;version:number}>(`
  SELECT q.course_id,q.id,q.version FROM teaching.questions q JOIN teaching.courses c USING(course_id)
  WHERE c.iss=$1 AND c.linked AND q.enabled`,[iss]);
 const existing=new Set(active.rows.map(q=>JSON.stringify([q.course_id,q.id,q.version])));
 const reassigned=new Set(moved.map(c=>c.groupId));
 const changed: (Entry&{practice:boolean})[]=[];
 for(const course of courses){
  if(!course.linked)continue;
  const old=previous.get(course.externalId);
  for(const q of course.questions){
   if(!q.enabled||assignmentUse(q)===practiceUse(q))continue;
   if(!reassigned.has(course.groupId)&&existing.has(JSON.stringify([old?.course_id,q.id,q.version])))continue;
   changed.push({group_id:course.groupId,id:q.id,face:q,practice:practiceUse(q)});
  }
 }
 return async()=>{
  for(const practice of [true,false]){
   const entries=changed.filter(item=>item.practice!==practice);
   if(!entries.length)continue;
   const known=await usageKeys(client,iss,[...new Set(entries.map(item=>item.group_id))],practice);
   for(const entry of entries)conflicts(known,entry);
  }
 };
}

export async function checkPaperSeparation(client:PoolClient,iss:string,groups:string[]){
 const practice=await usageKeys(client,iss,groups,true);
 return (group_id:string,items:PaperItem[])=>{
  for(const item of items)conflicts(practice,{group_id,id:item.sourceQuestion?.id??null,face:item});
 };
}
