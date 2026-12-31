import type {Pool,PoolClient} from 'pg';
import type {EditionBody,EditionContent,EditionRow} from '../../shared/teaching-editions.ts';
import {editionReceipt} from '../../shared/teaching-editions.ts';
import {authorizeCourse,authorizedCourses,lockSchool,lockCourseActivity,inTransaction,normalizeCourseQAQuestion,type CourseRow} from './db.ts';
import {type Actor,fail} from './context.ts';
import {requireResourceFile,resourceFileInfo} from './resource-uploads.ts';
import {bankSeparationIssues,lockDisclosures} from './disclosure.ts';
import {syncQuestions} from './question-bank.ts';
import type {ImportedQuestion,RosterSnapshot} from './roster.ts';
import {attachTaskDraft} from './teacher-tasks.ts';
import {resolveQARequests} from './course-qa-requests.ts';
import {digest} from './digest.ts';

type Row={course_id:number;id:string;version:number;removed:boolean;content:EditionContent;author:string;created_at:Date};
type Receipt={targets:number[];digest:string;result:unknown};
const current=`SELECT DISTINCT ON(course_id,id) * FROM teaching.course_editions
 WHERE course_id=ANY($1::int[]) ORDER BY course_id,id,version DESC`;
const same=(a:number[],b:number[])=>a.length===b.length&&a.every((x,i)=>x===b[i]);
const stale=()=>fail(409,'班级、题库或发布版本已更新，请重新核对。');

// Only merge editions after verifying the signed directory revision/checksum.
// Neither the DTO nor the immutable import digest includes client-side Store data.
export async function preserveEditions(client:PoolClient,data:RosterSnapshot){
 if(!(await client.query('SELECT 1 FROM teaching.migrations WHERE version=52')).rowCount)return;
 const targets=new Map(data.courses.map(c=>[c.externalId,c]));
 const {rows}=await client.query<Row&{external_id:string}>(`
  SELECT DISTINCT ON(e.course_id,e.id) e.*,c.external_id FROM teaching.course_editions e
  JOIN teaching.courses c USING(course_id) WHERE c.iss=$1 ORDER BY e.course_id,e.id,e.version DESC`,[data.iss]);
 const shadows=new Set(rows.flatMap(r=>!r.removed&&r.content.kind==='faq'&&r.content.enabled&&r.content.scope==='class'?
  [JSON.stringify([r.external_id,normalizeCourseQAQuestion(r.content.question)])]:[]));
 for(const {external_id,id,version,content,removed} of rows){
  const section=targets.get(external_id);
  if(!section)continue;
  if([...section.questions,...section.faqs??[],...section.resources??[]].some(item=>item.id===id))
   fail(409,'校方数据与教师补充内容的编号冲突。');
  if(removed)continue;
  if(content.kind==='quiz')section.questions.push(content.question);
  else if(content.kind==='faq'){
   const {question,answer,enabled}=content;
   const live=enabled&&(content.scope==='class'||!shadows.has(JSON.stringify([external_id,normalizeCourseQAQuestion(question)])));
   (section.faqs??=[]).push({id,version,question,answer,enabled:live});
  }else{
   section.materials.push(content.name);
   (section.resources??=[]).push({id,version,title:content.name,content:content.text,enabled:true});
  }
 }
}

export async function readEditions(pool:Pool,actor:Actor,courseId:number,kind:EditionContent['kind'],after='',catalog=false){
 return inTransaction(pool,async c=>{
  await lockSchool(c,actor);
  await lockCourseActivity(c,[courseId]);
  const course=await authorizeCourse(c,actor,courseId,false);
  if(actor.role!=='教师端'&&kind!=='material')fail(403,'缺少课程编辑权限。');
  // Directory questions remain read-only. Their labels contain no choices or
  // grading keys. A teacher may publish only separate, versioned additions.
  const imported=!catalog||kind==='material'?'':kind==='quiz'?`
   UNION ALL SELECT id,version,'',NULL,true,jsonb_build_object('kind','bank-label',
    'question',q.question,'point',q.point,'type',COALESCE(q.definition->>'type','单选题'),
    'assignmentEnabled',q.assignment_enabled,'selfTestEnabled',q.practice)
   FROM teaching.questions q WHERE q.course_id=ANY($1::int[]) AND q.enabled AND q.id>$3
    AND NOT EXISTS (SELECT FROM published e WHERE q.id=e.id)`:`
   UNION ALL SELECT id,version,'',NULL,true,jsonb_build_object('kind','faq','question',f.question,'answer',f.answer,
    'enabled',true,'scope','class','tags','[]'::jsonb)
   FROM teaching.faqs f WHERE f.course_id=ANY($1::int[]) AND f.enabled AND f.id>$3
    AND NOT EXISTS (SELECT FROM published e WHERE f.id=e.id)`;
  const rows=(await c.query<{id:string;version:number;author:string;created_at:Date|null;source:boolean;content:EditionRow['content']}>(`
   WITH published AS (${current})
   SELECT id,version,author,created_at,false AS source,content FROM published WHERE NOT removed AND kind=$2 AND id>$3
   ${imported} ORDER BY id LIMIT 31`,[[courseId],kind,after])).rows;
  const items:EditionRow[]=[];
  const ids=rows.slice(0,30).map(r=>r.id);
  const scope=actor.role==='教师端'&&kind==='material'?(await authorizedCourses(c,actor))
   .filter(r=>r.group_id===course.group_id&&r.term===course.term).map(r=>r.course_id):[courseId];
  const linked=scope.length===1?[]:(await c.query<Row>(`SELECT * FROM (${current}) e WHERE NOT removed AND id=ANY($2::text[])`,[scope,ids])).rows;
  const history=kind==='faq'?(await c.query<Row>(`SELECT * FROM teaching.course_editions
    WHERE course_id=$1 AND id=ANY($2::text[]) AND NOT removed ORDER BY version DESC`,[courseId,ids])).rows:[];
  for(const r of rows.slice(0,30)){
   const {id,version,author,content}=r;
   const targets=scope.length===1?[courseId]:linked.filter(u=>u.id===id).map(u=>u.course_id);
   items.push({id,version,author:actor.role==='教师端'?author:'',createdAt:r.created_at?.toISOString()??'',...(r.source?{readOnly:true as const}:{}),content,targets,
    ...(content.kind==='material'?{file:await resourceFileInfo(c,actor.iss,content.fileId)}:{}),
    ...(content.kind==='faq'?{history:history.flatMap(h=>h.id===id&&h.version<version&&h.content.kind==='faq'?[{
      ...h.content,version:h.version,updatedBy:h.author,updatedAt:h.created_at.toISOString()}]:[])}:{})});
  }
  return {items,bankVersion:course.bank_version,...(rows.length>30?{next:items.at(-1)!.id}:{})};
 });
}

export async function editionFile(pool:Pool,actor:Actor,courseId:number,id:string,version:number,fileId:string){
 return inTransaction(pool,async c=>{
  await lockSchool(c,actor);
  await lockCourseActivity(c,[courseId]);
  await authorizeCourse(c,actor,courseId,false);
  const {rows:[item]}=await c.query<Row>('SELECT * FROM teaching.course_editions WHERE course_id=$1 AND id=$2 ORDER BY version DESC LIMIT 1',[courseId,id]);
  if(!item||item.removed||item.version!==version||item.content.kind!=='material'||item.content.fileId!==fileId)fail(404,'资料已失效。');
  return resourceFileInfo(c,actor.iss,fileId);
 });
}

async function checkQuiz(c:PoolClient,actor:Actor,ids:number[],course:CourseRow,content:Extract<EditionContent,{kind:'quiz'}>){
 const q=content.question;
 const {rows}=await c.query<{course_id:number;external_id:string;questions:ImportedQuestion[]}>(`
  SELECT c.course_id,c.external_id,coalesce(jsonb_agg(v.source||jsonb_build_object('enabled',true))
    FILTER(WHERE v.id IS NOT NULL),'[]'::jsonb) questions
  FROM teaching.courses c LEFT JOIN teaching.questions b ON b.course_id=c.course_id AND b.enabled AND b.id<>$3
  LEFT JOIN teaching.question_versions v ON v.course_id=c.course_id AND v.id=b.id AND v.version=b.version
  WHERE c.iss=$1 AND c.group_id=$2 AND c.linked GROUP BY c.course_id`,[actor.iss,course.group_id,q.id]);
 const proposed=rows.map(r=>({externalId:r.external_id,groupId:course.group_id,questions:ids.includes(r.course_id)?[...r.questions,q]:r.questions}));
 const {issues}=await bankSeparationIssues(c,actor.iss,proposed,[]);
 if(issues.length)fail(409,issues[0].reason);
}

// The editor keeps the shared answer enabled even while a class-specific
// version overrides it. Only the effective row is visible to exact matching.
async function activateFAQ(c:PoolClient,course:number){
 const rows=(await c.query<Row>(`SELECT * FROM (${current}) e WHERE NOT removed AND kind='faq'`,[[course]])).rows;
 const live=new Map<string,Row>();
 const duplicate=new Set<string>();
 for(const r of rows){
  const value=r.content;
  if(value.kind!=='faq')continue;
  const key=normalizeCourseQAQuestion(value.question),unique=JSON.stringify([key,value.scope]);
  if(duplicate.has(unique))fail(409,'当前范围已存在相同问题，请编辑原问答。');
  duplicate.add(unique);
  if(value.enabled&&(value.scope==='class'||!live.has(key)))live.set(key,r);
 }
 await c.query('UPDATE teaching.faqs SET enabled=false WHERE course_id=$1 AND id=ANY($2::text[]) AND enabled',[course,rows.map(item=>item.id)]);
 await c.query(`UPDATE teaching.faqs f SET enabled=true
  FROM jsonb_to_recordset($2::jsonb) proposed(id text,version integer)
  WHERE f.course_id=$1 AND f.id=proposed.id AND f.version=proposed.version`,
  [course,JSON.stringify([...live.values()].map(({id,version})=>({id,version})))]);
}

async function project(c:PoolClient,actor:Actor,s:CourseRow,body:EditionBody,version:number,previous:Row|undefined){
 const {id,content,remove}=body,course=s.course_id;
 const materials=s.materials;
 if(content.kind==='plan')fail(400,'教学计划需独立保存。');
 if(content.kind==='quiz'){
  const q=content.question;
  if(q.id!==id||q.version!==version||!q.explanation||q.enabled&&!q.assignmentEnabled&&!q.selfTestEnabled)
   fail(400,'题目版本、解析或用途无效。');
  if(!remove&&q.material&&!materials.includes(q.material))stale();
  if(!remove&&(await c.query('SELECT 1 FROM teaching.questions WHERE course_id=$1 AND id<>$2 AND enabled AND question=$3',[course,id,q.question])).rowCount)
   fail(409,'当前课程已存在相同题目。');
  await syncQuestions(c,course,[{...q,enabled:!remove&&q.enabled}],true);
  if(!remove&&q.enabled&&q.selfTestEnabled)await c.query(`
   INSERT INTO teaching.question_disclosures(course_id,groups,reason,origin,version,source_id,face)
   VALUES ($1,ARRAY[$2::text],'practice',$3,$4,$3,teaching.question_face($5::jsonb)) ON CONFLICT DO NOTHING`,
   [course,s.group_id,id,version,JSON.stringify(q)]);
 }else if(content.kind==='faq'){
  const normalized=normalizeCourseQAQuestion(content.question);
  if(!normalized)fail(400,'请填写有效的问题。');
  await c.query('UPDATE teaching.faqs SET enabled=false WHERE course_id=$1 AND id=$2 AND enabled',[course,id]);
  if(!remove)await c.query(`INSERT INTO teaching.faqs(course_id,id,version,question,normalized,answer,enabled)
   VALUES($1,$2,$3,$4,$5,$6,$7)`,[course,id,version,content.question,normalized,content.answer,false]);
 }else{
  const old=previous?.content.kind==='material'&&!previous.removed?previous.content:undefined;
  if(old&&(remove||old.name!==content.name)){
   if((await c.query('SELECT 1 FROM teaching.questions WHERE course_id=$1 AND enabled AND material=$2',[course,old.name])).rowCount)
    fail(409,'题库仍在使用此资料，请先更新题目来源。');
  }
  if(!remove&&old?.name!==content.name){
   if(materials.includes(content.name))fail(409,'已存在同名课程资料。');
  }
  await c.query('UPDATE teaching.resources SET enabled=false WHERE course_id=$1 AND id=$2 AND enabled',[course,id]);
  if(!remove)await c.query(`INSERT INTO teaching.resources(course_id,id,version,title,content,enabled)
   VALUES($1,$2,$3,$4,$5,true)`,[course,id,version,content.name,content.text]);
 }
 await c.query(`INSERT INTO teaching.course_editions(course_id,id,version,kind,author,content,removed)
  VALUES ($1,$2,$3,$4,$5,$6,$7)`,[course,id,version,content.kind,actor.sub,JSON.stringify(content),remove]);
 if(content.kind==='faq')await activateFAQ(c,course);
}

export async function writeEdition(pool:Pool,actor:Actor,courseId:number,requestId:string,body:EditionBody){
 if(actor.role!=='教师端')fail(403,'缺少课程编辑权限。');
 const ids=body.targets.map(t=>t.courseId),hash=digest({courseId,body});
 if(!ids.includes(courseId)||!ids.every((v,i)=>!i||ids[i-1]<v))fail(400,'请选择有效的教学班。');
 return inTransaction(pool,async c=>{
  await lockSchool(c,actor);
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['edition',actor.iss,actor.sub,requestId])]);
  await lockDisclosures(c,actor.iss,ids);
  await lockCourseActivity(c,ids,'exclusive');
  const allowed=(await authorizedCourses(c,actor)).filter(v=>ids.includes(v.course_id));
  if(!same(allowed.map(s=>s.course_id),ids))fail(403,'缺少目标教学班的授课权限。');
  const {rows:[replay]}=await c.query<Receipt>('SELECT * FROM teaching.edition_receipts WHERE iss=$1 AND actor=$2 AND request_id=$3',[actor.iss,actor.sub,requestId]);
  if(replay){
   if(replay.digest!==hash)stale();
   return editionReceipt.parse(replay.result);
  }
  const {content,id,remove,expected}=body,version=expected+1;
  const first=allowed[0];
  if(allowed.some((r,i)=>r.group_id!==first.group_id||r.term!==first.term||r.phase==='已结束'||
   r.roster_version!==body.targets[i].rosterVersion||r.bank_version!==body.targets[i].bankVersion))stale();
  const saveReceipt=async()=>{
   const result={id,version,requestId,removed:remove};
   await c.query('INSERT INTO teaching.edition_receipts(iss,actor,request_id,digest,targets,result) VALUES($1,$2,$3,$4,$5,$6)',
    [actor.iss,actor.sub,requestId,hash,ids,JSON.stringify(result)]);
   return result;
  };
  if(body.resolve){
   if(content.kind!=='faq'||!content.enabled||remove)fail(400,'只能在启用标准问答时同步处理疑问。');
   await resolveQARequests(c,actor,ids,body.resolve,content.question);
  }
  if(body.teacherTask){
   if(content.kind!=='quiz'||content.question.id!==id||content.question.enabled||expected!==0||remove)fail(400,'生成题目只能另存为未发布草稿。');
   await attachTaskDraft(c,actor,body.teacherTask,ids,id);
  }
  if(content.kind==='plan'){
   if(id!=='teaching-plan'||expected||remove||body.withdraw||!same(ids,content.changes.map(p=>p.courseId)))
    fail(400,'请选择已授权教学班。');
   for(const {courseId,revision,...plan} of content.changes){
    if(plan.start&&plan.end&&plan.start>plan.end)fail(400,'计划结课不能早于开课。');
    const latest=await c.query<{revision:number}>('SELECT revision FROM teaching.course_plans WHERE course_id=$1 ORDER BY revision DESC LIMIT 1',[courseId]);
    if((latest.rows[0]?.revision??0)!==revision)stale();
    await c.query('INSERT INTO teaching.course_plans(course_id,revision,actor,content) VALUES($1,$2,$3,$4)',
     [courseId,revision+1,actor.sub,JSON.stringify(plan)]);
   }
   return saveReceipt();
  }
  if(id==='teaching-plan')fail(400,'无效的发布编号。');
  if(content.kind==='quiz'||content.kind==='faq'&&content.scope==='course'){
   const group=await c.query<{course_id:number}>('SELECT course_id FROM teaching.courses WHERE iss=$1 AND group_id=$2 AND term=$3 AND linked ORDER BY course_id',[actor.iss,first.group_id,first.term]);
   if(!same(ids,group.rows.map(r=>r.course_id)))fail(403,'共享内容需要全部关联班级的授课权限。');
  }else if(content.kind==='faq'&&ids.length!==1)stale();
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['edition-id',actor.iss,id])]);
  const {rows}=await c.query<Row>(`SELECT DISTINCT ON(e.course_id) e.* FROM teaching.course_editions e
   JOIN teaching.courses c USING(course_id) WHERE c.iss=$1 AND e.id=$2 ORDER BY e.course_id,e.version DESC`,[actor.iss,id]);
  const active=rows.filter(r=>!r.removed),detach=body.withdraw??[];
  if(detach.length&&(content.kind!=='material'||remove||detach.length>=ids.length||
   detach.some(v=>!active.some(r=>r.course_id===v))))stale();
  if(rows.some(r=>r.content.kind!==content.kind||r.content.kind==='faq'&&content.kind==='faq'&&r.content.scope!==content.scope)||
   active.some(r=>!ids.includes(r.course_id)||r.version!==expected)||
   (expected>0?!active.some(r=>r.course_id===courseId)||(remove||content.kind!=='material')&&active.length!==ids.length:rows.length!==0||remove))stale();
  if(!expected&&(await c.query(`SELECT FROM teaching.questions WHERE course_id=ANY($1) AND id=$2
   UNION ALL SELECT FROM teaching.faqs WHERE course_id=ANY($1) AND id=$2
   UNION ALL SELECT FROM teaching.resources WHERE course_id=ANY($1) AND id=$2`,[ids,id])).rowCount)stale();
  if(content.kind==='quiz'&&!remove)await checkQuiz(c,actor,ids,first,content);
  if(content.kind==='material'&&!remove){
   const existing=active[0]?.content;
   if(existing?.kind!=='material'||existing.fileId!==content.fileId||ids.length!==active.length){
    const file=await requireResourceFile(c,actor,content.fileId);
    if(file.purpose!=='knowledge'||!/[.](pdf|pptx|xlsx|docx)$/i.test(file.name))fail(400,'请上传支持的课程原件。');
   }
  }
  for(const s of allowed){
   const previous=rows.find(r=>r.course_id===s.course_id);
   await project(c,actor,s,detach.includes(s.course_id)?{...body,remove:true}:body,version,previous);
  }
  return saveReceipt();
 }).catch((e:unknown)=>{
  if(e&&typeof e==='object'&&'code' in e&&e.code==='23505')fail(409,'同一课程存在重复内容，请刷新后核对。');
  throw e;
 });
}

export async function findEdition(pool:Pool,actor:Actor,requestId:string){
 if(actor.role!=='教师端')fail(403,'缺少课程编辑权限。');
 return inTransaction(pool,async c=>{
  await lockSchool(c,actor);
  const {rows:[row]}=await c.query<Receipt>('SELECT * FROM teaching.edition_receipts WHERE iss=$1 AND actor=$2 AND request_id=$3',[actor.iss,actor.sub,requestId]);
  if(!row)fail(404,'未找到发布回执。');
  const allowed=await authorizedCourses(c,actor);
  if(!row.targets.every(id=>allowed.some(c=>c.course_id===id)))fail(403,'缺少目标教学班的授课权限。');
  return editionReceipt.parse(row.result);
 });
}
