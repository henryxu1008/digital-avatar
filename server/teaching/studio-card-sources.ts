import type {PoolClient} from 'pg';
import {hasStudioSourceRefs,type StudioPlan} from '../../shared/studio-batch.mjs';
import {fail,type Actor} from './context.ts';
import type {CourseRow} from './db.ts';
import {editions as currentMaterialEditions} from './teacher-tasks.ts';
import {resourceFileInfo} from './resource-uploads.ts';

const normalized=(text:string)=>text.normalize('NFKC').replace(/\s+/gu,'');
// Caller holds the school roster and relevant course activity locks on writes,
// or uses a single authorized read snapshot. Never use browser excerpts as
// authority. A card's full receipt remains on its original immutable edition.
export async function requireStudioCardSources(client:PoolClient,actor:Actor,course:CourseRow,plan:StudioPlan,verifyText=true){
 if(!hasStudioSourceRefs(plan)||course.course_id!==plan.courseId||course.iss!==actor.iss||
  !Array.isArray(plan.sourceRefs)||!plan.sourceRefs.length||plan.sourceRefs.length>12)
  fail(409,'缺少知识卡片原件版本。');
 if(plan.teacherConversation&&actor.role!=='教师端')fail(403,'需要本课程的教师授权。');
 const refs=plan.sourceRefs,names=[...new Set(plan.sources.map(s=>s.material))];
 if(names.length!==refs.length||new Set(refs.map(r=>r.material)).size!==refs.length||
  !refs.every(r=>names.includes(r.material)&&course.materials.includes(r.material)))
  fail(404,'课程原件已变更或撤回。');
 if((await client.query("SELECT FROM teaching.school_holds WHERE iss=$1 AND active AND target IN ('',$2)",[actor.iss,actor.sub])).rowCount)
  fail(403,'学校或账户已暂停。');
 const originals=await currentMaterialEditions(client,course.course_id,refs.map(r=>r.edition),verifyText);
 for(const ref of refs){
  const original=originals.get(ref.edition);
  if(!original||original.name!==ref.material||original.version!==ref.revision||original.file!==ref.fileId)
   fail(404,'课程原件已变更或撤回。');
  if((await resourceFileInfo(client,actor.iss,ref.fileId)).purpose!=='knowledge')fail(404,'课程原件已变更或撤回。');
  if(verifyText){
   const text=normalized(original.body??'');
   for(const source of plan.sources.filter(s=>s.material===ref.material)){
    const excerpt=normalized(source.text);
    if(!excerpt||!text.includes(excerpt))fail(409,'引用内容并非已登记课程原文。');
   }
  }
 }
}
