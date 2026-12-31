import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import type {RosterProposalInput} from '../../shared/roster-proposals.ts';
import {rosterProposalList} from '../../shared/roster-proposals.ts';
import {fail,type Actor} from './context.ts';
import {authorizeCourse,inTransaction,lockDirectoryReader,lockSchool} from './db.ts';
import {digest} from './digest.ts';

type Scope={classId:string}|{courseId:number};
export function rosterReviewer(a:Actor){
 return a.role==='管理端'&&a.permissions?.includes('courses:read')===true&&a.permissions?.includes('roster:review')===true;
}
const forbidden=()=>fail(403,'无权查看或处理这个班级的名册申请。');
const stale=()=>fail(409,'名册、申请状态或候选范围已变化，请刷新后核对。');
async function classScope(c:PoolClient,a:Actor,s:Scope){
 let classId:string,ended=false;
 if('classId' in s){
  if(!rosterReviewer(a))return forbidden();
  await lockDirectoryReader(c,a,'courses:read');
  // Don't accept a cached/bearer claim in place of the school's current explicit reviewer grant.
  const grant=await c.query(`SELECT FROM teaching.school_identities WHERE iss=$1 AND account_id=$2
   AND active AND 'roster:review'=ANY(permissions)`,[a.iss,a.sub]);
  if(!grant.rowCount)return forbidden();
  classId=s.classId;
 }else{
  if(a.role!=='教师端')return forbidden();
  await lockSchool(c,a);
  ended=(await authorizeCourse(c,a,s.courseId,false)).phase==='已结束';
  const {rows:[section]}=await c.query(`SELECT c.class_id FROM teaching.courses c JOIN teaching.class_members m
   ON m.iss=c.iss AND m.class_id=c.class_id AND m.account_id=$3
   WHERE c.iss=$1 AND c.course_id=$2 AND c.directory_current AND c.linked`,[a.iss,s.courseId,a.sub]);
  if(!section)return forbidden();classId=section.class_id;
 }
 const {rows:[row]}=await c.query(`SELECT s.revision FROM teaching.schools s JOIN teaching.classes k USING(iss)
  WHERE s.iss=$1 AND k.id=$2 AND k.directory_current AND NOT EXISTS
  (SELECT FROM teaching.school_holds h WHERE h.iss=s.iss AND h.active AND h.target IN ('',$3))`,[a.iss,classId,a.sub]);
 if(!row)return forbidden();
 return {classId,revision:Number(row.revision),ended};
}

const fromProjection=`FROM teaching.roster_proposals p LEFT JOIN teaching.roster_reviews r USING(iss,id)
 LEFT JOIN teaching.roster_observations o USING(iss,id)`;
const status=`CASE WHEN o.matched THEN 'effective' WHEN o.matched=false THEN 'stale'
 WHEN r.approve THEN 'approved' WHEN r.approve=false THEN 'rejected' ELSE 'pending' END`;
export async function listRosterProposals(pool:Pool,a:Actor,s:Scope,after?:string){
 return inTransaction(pool,async c=>{
  const {classId,revision}=await classScope(c,a,s);
  const {rows}=await c.query(`SELECT p.id,p.student_ids AS "studentIds",${status} AS status,r.reason
   ${fromProjection} WHERE p.iss=$1 AND p.class_id=$2 AND ($3::text IS NULL OR p.teacher=$3)
   AND ($4::uuid IS NULL OR p.id>$4) ORDER BY p.id LIMIT 51`,
   [a.iss,classId,a.role==='教师端'?a.sub:null,after??null]);
  const items=rows.slice(0,50).map(({reason,...p})=>reason==null?p:{...p,reason});
  return rosterProposalList.parse({revision,items,...(rows.length>50?{next:items.at(-1)!.id}:{})});
 });
}

async function candidates(c:PoolClient,a:Actor,classId:string,studentIds:string[]){
 const check=await c.query(`SELECT k.student_id FROM teaching.roster_candidates k JOIN teaching.accounts a
  ON a.iss=k.iss AND a.id=k.student_id AND a.role='学生端' AND a.enabled AND a.directory_current
  WHERE k.iss=$1 AND k.class_id=$2 AND k.student_id=ANY($3::text[]) AND NOT EXISTS
  (SELECT FROM teaching.class_members m WHERE m.iss=k.iss AND m.class_id=k.class_id AND m.account_id=k.student_id)`,
  [a.iss,classId,studentIds]);
 if(check.rowCount!==studentIds.length)stale();
}

export async function saveRosterProposal(pool:Pool,a:Actor,s:Scope,key:string,input:RosterProposalInput){
 return inTransaction(pool,async c=>{
  const {classId,revision,ended}=await classScope(c,a,s);
  if(a.role==='教师端'?(input.kind!=='propose'):(input.kind!=='review'))return forbidden();
  const hash=digest({s,classId,input});
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['roster-proposal-request',a.iss,a.sub,key])]);
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['roster-proposal-class',a.iss,classId])]);
  const {rows:[old]}=await c.query('SELECT digest,id FROM teaching.roster_proposal_receipts WHERE iss=$1 AND actor=$2 AND request_id=$3',[a.iss,a.sub,key]);
  if(old){if(old.digest!==hash)stale();return {id:old.id as string,requestId:key}}
  if(input.expectedRevision!==revision||input.kind==='propose'&&ended)stale();
  let id:string;
  if(input.kind==='propose'){
   await candidates(c,a,classId,input.studentIds);
   const overlapping=await c.query(`SELECT FROM teaching.roster_proposals p LEFT JOIN teaching.roster_reviews r USING(iss,id)
    LEFT JOIN teaching.roster_observations o USING(iss,id) WHERE p.iss=$1 AND p.class_id=$2 AND p.student_ids && $3::text[]
    AND o.id IS NULL AND r.approve IS DISTINCT FROM false LIMIT 1`,[a.iss,classId,input.studentIds]);
   if(overlapping.rowCount)stale();
   id=randomUUID();
   await c.query('INSERT INTO teaching.roster_proposals(iss,id,class_id,teacher,student_ids,created_revision) VALUES($1,$2,$3,$4,$5,$6)',
    [a.iss,id,classId,a.sub,input.studentIds,revision]);
  }else{
   id=input.id;
   const {rows:[proposed]}=await c.query(`SELECT p.teacher,p.student_ids ${fromProjection}
    WHERE p.iss=$1 AND p.class_id=$2 AND p.id=$3 AND r.id IS NULL AND o.id IS NULL`,[a.iss,classId,id]);
   if(!proposed)stale();
   if(input.approve){
    const currentTeacher=await c.query(`SELECT FROM teaching.class_members m JOIN teaching.accounts t ON t.iss=m.iss AND t.id=m.account_id
     WHERE m.iss=$1 AND m.class_id=$2 AND t.id=$3 AND t.enabled AND t.directory_current AND t.role='教师端'
     AND NOT EXISTS(SELECT FROM teaching.school_holds h WHERE h.iss=t.iss AND h.target=t.id AND h.active)`,[a.iss,classId,proposed.teacher]);
    if(!currentTeacher.rowCount)stale();
    await candidates(c,a,classId,proposed.student_ids);
   }
   await c.query('INSERT INTO teaching.roster_reviews(iss,id,approver,approve,reason,review_revision) VALUES($1,$2,$3,$4,$5,$6)',
    [a.iss,id,a.sub,input.approve,input.reason,revision]);
  }
  await c.query('INSERT INTO teaching.roster_proposal_receipts(iss,actor,request_id,digest,id) VALUES ($1,$2,$3,$4,$5)',[a.iss,a.sub,key,hash,id]);
  return {id,requestId:key};
 });
}
