import type {Pool,PoolClient} from 'pg';
import {authorizeCourse,authorizedCourses,lockSchool,lockCourseActivity,inTransaction,accountName,type CourseRow} from './db.ts';
import {fail,TeachingError,type Actor} from './context.ts';
import {teacherStudioProof} from './teacher-studio-export.ts';
import {requireTeacherStudioRecord} from './teacher-studio-record.ts';
import {requireStudioCardSources} from './studio-card-sources.ts';
import {personalFlashcardProof} from './personal-studio.ts';
import {teacherDraftFields,teacherDraftPayload,validTeacherDraft,teacherDraftOutput} from '../../shared/teacher-studio.mjs';
import type {StudioBatchOutput,StudioPlan,TeacherStudioDraft} from '../../shared/studio-batch.mjs';
import {flashcardDraft,studentFlashcard,type FlashcardDraftInput,type FlashcardPublicationInput,type FlashcardSource} from '../../shared/flashcard-publication.ts';
import {digest} from './digest.ts';

type Pin={courseId:number;rosterVersion:number;classId:string};
type Output={title:string;cards:{heading:string;text:string;source:string;label:string}[]};
type Row={teacher_id:string;task_id:string;version:number;request_id:string;checksum:string;source:FlashcardSource;source_roster_version:number|null;
 draft_revision:number;target_courses:number[];target_pins:Pin[];output:Output|null;removed:boolean;created_at:Date};
const teacher=(a:Actor)=>{if(a.role!=='教师端')fail(403,'需要教师身份。')};
const student=(a:Actor)=>{if(a.role!=='学生端')fail(403,'需要学生身份。')};
const stale=()=>fail(409,'原成果、授权或发布版本已变化，请重新核对。');
const missing=()=>fail(404,'闪卡不存在、已撤回或当前身份无权查看。');
const current=async(c:PoolClient,a:Actor,id:string)=>(await c.query<Row>(`SELECT * FROM teaching.flashcard_publications
 WHERE iss=$1 AND teacher_id=$2 AND task_id=$3 ORDER BY version DESC LIMIT 1`,[a.iss,a.sub,id])).rows[0];
const hold=async(c:PoolClient,a:Actor)=>{
 if((await c.query(`SELECT 1 FROM teaching.school_holds WHERE iss=$1 AND active AND target IN ('',$2)`,[a.iss,a.sub])).rowCount)missing();
};
const serialize=(c:PoolClient,a:Actor,id:string)=>c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['flashcard',a.iss,a.sub,id])]);
const pick=(c:CourseRow)=>({courseId:c.course_id,classId:c.class_id,className:c.class_name,courseName:c.name,rosterVersion:c.roster_version});
const receipt=(r:Row)=>({requestId:r.request_id,taskId:r.task_id,version:r.version,removed:r.removed});

async function proof(c:PoolClient,a:Actor,id:string,source:FlashcardSource,write=false){
 await hold(c,a);teacher(a);
 if(source.kind==='personal'){
  const p=await personalFlashcardProof(c,a,id,write);
  const {rows:[row]}=await c.query<{draft:unknown;revision:number;saved_at:Date}>(`SELECT draft,revision,saved_at FROM teaching.personal_flashcard_drafts
   WHERE iss=$1 AND teacher_id=$2 AND task_id=$3`,[a.iss,a.sub,id]);
  const saved=row?flashcardDraft.parse({...row.draft as object,revision:row.revision,savedAt:row.saved_at.toISOString()}):undefined;
  const output={...p.output,kind:'记忆闪卡'} as StudioBatchOutput;
  return {output,title:p.title,saved,course:undefined,plan:undefined,record:undefined};
 }
 const course=await authorizeCourse(c,a,source.courseId,false);
 const original=await teacherStudioProof(c,a,{...source,taskId:id},false);
 if(original.output.kind!=='记忆闪卡')missing();
 const record=await requireTeacherStudioRecord(c,a,course,id,source.digest,false);
 if(write)await requireStudioCardSources(c,a,course,record.row.data.plan,true);
 return {output:original.output,title:(course.name+' · 记忆闪卡').slice(0,120),saved:original.savedDraft,
  course,plan:record.row.data.plan,record};
}

// Sharing another class's copy of the same course is allowed only when the
// authoritative material edition/version/file is currently common to both.
// The exact course group and term are part of the existing publication policy.
async function eligible(c:PoolClient,a:Actor,origin:CourseRow|undefined,plan:StudioPlan|undefined){
 const allowed=(await authorizedCourses(c,a)).filter(r=>!origin||r.group_id===origin.group_id&&r.term===origin.term);
 if(!plan)return allowed;
 const checked:CourseRow[]=[];
 for(const row of allowed){
  try{await requireStudioCardSources(c,a,row,{...plan,courseId:row.course_id},false);checked.push(row)}
  catch(e){if(!(e instanceof TeachingError&&[403,404,409].includes(e.status)))throw e}
 }
 return checked;
}
function draftState(p:Awaited<ReturnType<typeof proof>>){
 return {draft:p.saved?{title:p.saved.title,cards:p.saved.cards}:teacherDraftFields(p.title,p.output),revision:p.saved?.revision??0};
}
function visibleTargets(row:Row,allowed:CourseRow[]){
 return allowed.filter(c=>row.target_pins.some(p=>p.courseId===c.course_id&&p.classId===c.class_id&&p.rosterVersion===c.roster_version));
}
export function readFlashcardDraft(pool:Pool,a:Actor,id:string,source:FlashcardSource){
 teacher(a);
 return inTransaction(pool,async c=>{
  await lockSchool(c,a);await serialize(c,a,id);const needs=source.kind==='course'?[...a.courseIds]:a.courseIds;
  await lockCourseActivity(c,needs);
  const p=await proof(c,a,id,source),allowed=await eligible(c,a,p.course,p.plan),row=await current(c,a,id);
  const active=row&&!row.removed&&(!p.course||p.course.roster_version===row.source_roster_version)?visibleTargets(row,allowed):[];
  return {...draftState(p),targets:allowed.map(pick),...(row?{publication:{version:row.version,active:!!active.length,
   draftRevision:row.draft_revision,targets:active.map(c=>c.course_id)}}:{})};
 });
}
export function editFlashcardDraft(pool:Pool,a:Actor,id:string,input:FlashcardDraftInput){
 teacher(a);
 return inTransaction(pool,async c=>{
  await lockSchool(c,a);await serialize(c,a,id);await lockCourseActivity(c,a.courseIds);
  if(input.source.kind!=='personal')fail(403,'请在原课程 Studio 中保存教师整理稿。');
  const p=await proof(c,a,id,input.source,true);
  if(!validTeacherDraft(input.draft,p.output))fail(400,'编辑时须保留原闪卡张数。');
  if(p.saved&&p.saved.revision>=input.expectedRevision&&teacherDraftPayload(p.saved)===teacherDraftPayload(input.draft))return p.saved;
  if((p.saved?.revision??0)!==input.expectedRevision)stale();
  const revision=input.expectedRevision+1,updated=await c.query<{saved_at:Date}>(`INSERT INTO teaching.personal_flashcard_drafts
   (iss,teacher_id,task_id,revision,draft) VALUES($1,$2,$3,$4,$5)
   ON CONFLICT(iss,teacher_id,task_id) DO UPDATE SET revision=excluded.revision,draft=excluded.draft,saved_at=now() RETURNING saved_at`,
   [a.iss,a.sub,id,revision,JSON.stringify(input.draft)]);
  return flashcardDraft.parse({...input.draft,revision,savedAt:updated.rows[0].saved_at.toISOString()});
 });
}

export function publishFlashcard(pool:Pool,a:Actor,id:string,key:string,b:FlashcardPublicationInput){
 teacher(a);
 return inTransaction(pool,async c=>{
  await lockSchool(c,a);await hold(c,a);await serialize(c,a,id);
  const checksum=digest([id,b]),replay=(await c.query<Row>('SELECT * FROM teaching.flashcard_publications WHERE iss=$1 AND teacher_id=$2 AND request_id=$3',[a.iss,a.sub,key])).rows[0];
  if(replay){if(replay.checksum!==checksum)stale();return receipt(replay)}
  const old=await current(c,a,id);
  if((old?.version??0)!==b.expectedVersion)stale();
  const version=b.expectedVersion+1;
  async function insert(source:FlashcardSource,sourceRosterVersion:number|null,draftRevision:number,targets:Pin[],output:Output|null){
   const removed=!output,{rows:[r]}=await c.query<Row>(`INSERT INTO teaching.flashcard_publications
   (iss,teacher_id,task_id,version,request_id,checksum,source,source_roster_version,draft_revision,target_courses,target_pins,output,removed)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
    [a.iss,a.sub,id,version,key,checksum,JSON.stringify(source),sourceRosterVersion,draftRevision,targets.map(t=>t.courseId),JSON.stringify(targets),output?JSON.stringify(output):null,removed]);
   return receipt(r);
  }
  // Withdrawal can still retire one's own publication after the source or
  // target authority expired; it never re-authorizes or returns its content.
  if(b.action==='withdraw'){if(!old||old.removed)stale();return insert(old.source,old.source_roster_version,old.draft_revision,[],null)}
  await lockCourseActivity(c,a.courseIds);
  const p=await proof(c,a,id,b.source,true);
  const saved=p.saved;if(!saved||saved.revision!==b.draftRevision)return stale();
  if(old&&digest(old.source)!==digest(b.source))stale();
  const allowed=await eligible(c,a,p.course,p.plan),targets=b.targets.map(pin=>{
   const row=allowed.find(r=>r.course_id===pin.courseId&&r.roster_version===pin.rosterVersion);
   if(!row)return stale();
   return {courseId:row.course_id,rosterVersion:row.roster_version,classId:row.class_id};
  });
  if(new Set(targets.map(t=>t.classId)).size!==targets.length)fail(400,'每个班级仅需选择一项教学安排。');
  // Do not publish the private source text, raw prompt, evidence or memory.
  // Only the explicitly reviewed heading and answer are shared; exact
  // provenance is retained in the owned immutable original on the server.
  const output:Output={title:saved.title,cards:saved.cards.map((d,i)=>({
   ...d,source:p.course?p.output.cards[i].source:'教师个人创作',label:p.course?'教师已核对 · '+p.output.cards[i].label:'教师已审核'
  }))};
  return insert(b.source,p.course?.roster_version??null,saved.revision,targets,output);
 }).catch((e:unknown)=>{if(e&&typeof e==='object'&&'code' in e&&e.code==='23505')stale();throw e});
}

async function studentView(c:PoolClient,a:Actor,row:Row,studentCourses:CourseRow[]){
 if(row.removed||!row.output)return;
 // This is a membership-only authorization lookup of the publishing teacher,
 // not an impersonation of that teacher's user session or model credentials.
 const owner:Actor={iss:a.iss,sub:row.teacher_id,role:'教师端',courseIds:[...new Set([...row.target_courses,...(row.source.kind==='course'?[row.source.courseId]:[])])]};
 try{
  const {name}=await accountName(c,owner);
  await hold(c,owner);
  const p=await proof(c,owner,row.task_id,row.source);
  if(p.course&&p.course.roster_version!==row.source_roster_version)return;
  const allowed=await eligible(c,owner,p.course,p.plan),targets=visibleTargets(row,allowed).filter(c=>studentCourses.some(s=>s.course_id===c.course_id&&s.class_id===c.class_id));
  if(!targets.length)return;
  return studentFlashcard.parse({id:row.task_id,version:row.version,teacherName:name,title:row.output.title,createdAt:row.created_at.toISOString(),
   ...(p.course?{courseId:targets[0].course_id,courseName:targets[0].name}:{}),cards:row.output.cards});
 }catch(e){if(e instanceof TeachingError&&[403,404,409].includes(e.status))return;throw e}
}
const latest=`SELECT DISTINCT ON(teacher_id,task_id) * FROM teaching.flashcard_publications
 WHERE iss=$1 ORDER BY teacher_id,task_id,version DESC`;
export function listSharedFlashcards(pool:Pool,a:Actor,page:number,courseId?:number,query=''){
 student(a);
 return inTransaction(pool,async c=>{
  // One consistent receipt/source/class snapshot for the page and its exact
  // authorized total. We scan matching metadata in bounded chunks, and never
  // assemble or transfer every student's candidate card body to the browser.
  await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
  await lockSchool(c,a);await hold(c,a);
  const courses=(await authorizedCourses(c,a)).filter(r=>courseId===undefined||r.course_id===courseId);
  if(!courses.length)return {items:[],hasMore:false,total:0};
  const result:Omit<NonNullable<Awaited<ReturnType<typeof studentView>>>,'cards'>[]=[];
  const ids=courses.map(s=>s.course_id),first=(page-1)*20,last=page*20;
  type Candidate=Row&{scan_at:string};
  let total=0,after:Candidate|undefined;
  do{
   const rows:Candidate[]=(await c.query<Candidate>(`SELECT f.*,f.created_at::text AS scan_at FROM (${latest}) f
    JOIN teaching.accounts author ON author.iss=f.iss AND author.id=f.teacher_id AND author.enabled AND author.role='教师端'
    WHERE NOT f.removed AND f.target_courses && $2::int[] AND ($3::boolean=false OR f.source->>'kind'='course')
    AND ($4::text='' OR strpos(lower(f.output->>'title'),lower($4))>0 OR strpos(lower(author.name),lower($4))>0
     OR EXISTS(SELECT 1 FROM jsonb_array_elements(f.output->'cards') card
      WHERE strpos(lower(card->>'heading'),lower($4))>0 OR strpos(lower(card->>'text'),lower($4))>0))
    AND ($5::timestamptz IS NULL OR (f.created_at,f.teacher_id,f.task_id)<($5,$6,$7::uuid))
    ORDER BY f.created_at DESC,f.teacher_id DESC,f.task_id DESC LIMIT 64`,
    [a.iss,ids,courseId!==undefined,query,after?.scan_at??null,after?.teacher_id??null,after?.task_id??null])).rows;
   for(const row of rows){
    const view=await studentView(c,a,row,courses);if(!view)continue;
    if(total>=first&&total<last){const {cards,...summary}=view;result.push(summary)}
    total++;
   }
   after=rows.length===64?rows.at(-1):undefined;
  }while(after);
  return {items:result,hasMore:total>last,total};
 });
}
export function readSharedFlashcard(pool:Pool,a:Actor,id:string,version:number){
 student(a);
 return inTransaction(pool,async c=>{
  await lockSchool(c,a);await hold(c,a);
  const courses=await authorizedCourses(c,a);
  const {rows}=await c.query<Row>(`SELECT * FROM (${latest}) f WHERE task_id=$2 AND target_courses && $3::int[]`,[a.iss,id,courses.map(s=>s.course_id)]);
  if(rows.length!==1||rows[0].version!==version)missing();
  const row=rows[0];
  await lockCourseActivity(c,[...new Set([...courses.map(x=>x.course_id),...row.target_courses,...(row.source.kind==='course'?[row.source.courseId]:[])])]);
  const view=await studentView(c,a,row,courses);
  if(!view)missing();
  return view;
 });
}
