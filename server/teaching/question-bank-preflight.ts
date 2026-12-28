import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Pool} from 'pg';
import {z} from 'zod';
import {questionIdentity} from '../../shared/question-identity.ts';
import {snapshot} from './db.ts';
import {assignmentUse,practiceUse,versionIssue,type CurrentQuestion} from './question-bank.ts';
import {importedQuestionSchema} from './roster.ts';

const school=z.object({iss:z.string(),courses:z.array(z.object({
 linked:z.boolean().optional(),externalId:z.string().trim(),groupId:z.string().trim(),materials:z.array(z.string().trim()),questions:z.array(z.unknown())
}))});
type Course=Omit<z.infer<typeof school>['courses'][number],'questions'>;
type Issue={course:string;id:string;level:'blocked'|'review';reason:string};
type Stored=CurrentQuestion&Course;
type Usage={id:string|null;practice:boolean;assignment:boolean};
type Historic=Usage&{group_id:string;external_id:string;face:Parameters<typeof questionIdentity>[0]};
const key=(scope:string,id:string)=>JSON.stringify([scope,id]);

// Examine the source records before parsing them so a malformed upstream
// question gets a useful reason even when the strict schema rejects it.
function inputIssue(q:Record<string,unknown>){
 if(q.type==='材料分析题'&&q.material&&!q.materialText)return '材料分析题引用资料时须同时提供材料正文。';
 if(q.type==='连线题'&&[q.matchingLeft,q.matchingRight,q.correctAnswers].some(values=>
  Array.isArray(values)&&new Set(values.map(v=>typeof v==='string'?v.trim():v)).size!==values.length))
  return '连线项或对应下标重复，必须一一对应。';
 if(q.selfTestEnabled===true){
  if(q.assignmentEnabled===true)return '作业和自测暂不能同时开放。';
  if(q.type!=='单选题')return '当前自测只支持单选题。';
  if(q.materialText)return '当前自测不支持内嵌材料正文。';
 }
}

// This is an issuer-scoped, read-only inspection, usable before migration 015.
// A report contains identifiers and reasons only, never prompts or answer keys.
export async function preflightQuestionBank(pool:Pool,iss:string,input?:unknown){
 if(!iss)throw Error('SKILL_SESSION_ISSUER is required');
 const proposed=input===undefined?undefined:school.safeParse(input);
 if(proposed&&(!proposed.success||proposed.data.iss!==iss))throw Error('请核对校方快照格式和学校来源。');
 return snapshot(pool,async client=>{
  const {rows:[{versioned}]}=await client.query<{versioned:boolean}>(
   "SELECT to_regclass('teaching.question_versions') IS NOT NULL AS versioned");
  const {rows}=await client.query<Stored>(`
   SELECT c.external_id AS "externalId",c.group_id AS "groupId",c.materials,c.linked,q.id,q.version,q.practice,q.enabled,
    ${versioned?'v.definition,v.source':"NULL AS definition,jsonb_strip_nulls(to_jsonb(q)-'course_id'-'enabled') AS source"}
   FROM teaching.courses c JOIN teaching.questions q USING (course_id)
   ${versioned?'LEFT JOIN teaching.question_versions v USING (course_id,id,version)':''}
   WHERE c.iss=$1 ORDER BY c.course_id,q.id`,[iss]);
  const issues:Issue[]=[];
  const current=new Map(rows.map(q=>[key(q.externalId,q.id),q]));
  const byFace=new Map<string,Usage>(),byId=new Map<string,Usage>();
  function compare(group:string,face:Historic['face'],usage:Usage,note?:(reason:string,level?:Issue['level'])=>void){
   const textKey=key(group,questionIdentity(face)),sourceKey=usage.id?key(group,usage.id):null;
   const same=byFace.get(textKey);
   if(same?.id&&usage.id&&same.id!==usage.id)note?.('同组已有相同题面使用其他编号，请核对是否为旧题换号。','review');
   if(usage.practice===usage.assignment)return; // Neither use or a disabled dual-use draft.
   const prior=sourceKey?byId.get(sourceKey):undefined;
   if([same,prior].some(old=>old&&(usage.practice?old.assignment:old.practice)))
    note?.('同组同源题或同题面存在作业与自测用途交叉，请核对公开历史。');
   const combine=(old?:Usage)=>({id:old?.id??usage.id,practice:usage.practice||!!old?.practice,assignment:usage.assignment||!!old?.assignment});
   byFace.set(textKey,combine(same));
   if(sourceKey)byId.set(sourceKey,combine(prior));
  }
  // Include evidence older than the current question, even on an installation
  // where no bank version existed when the attempt or assignment was saved.
  const history=await client.query<Historic>(versioned?`
   SELECT coalesce(u.group_id,c.group_id) AS group_id,c.external_id,u.id,u.practice,NOT u.practice AS assignment,u.face
   FROM teaching.question_uses u JOIN teaching.courses c USING(course_id)
   WHERE c.iss=$1`:`
   WITH courses AS (SELECT course_id,group_id,external_id FROM teaching.courses WHERE iss=$1)
   SELECT c.group_id,c.external_id,h.question_id AS id,true AS practice,false AS assignment,
    jsonb_build_object('question',h.question,'options',h.options) AS face
   FROM (
    SELECT course_id,question_id,question,options FROM teaching.quiz_attempts
    UNION ALL
    SELECT course_id,question_id,question,options FROM teaching.intervention_batches WHERE question_id IS NOT NULL
   ) h JOIN courses c USING(course_id)
   UNION
   SELECT c.group_id,c.external_id,item->'sourceQuestion'->>'id',false,true,item
   FROM teaching.assignments a JOIN courses c USING(course_id) CROSS JOIN LATERAL jsonb_array_elements(a.items) item`,[iss]);
  for(const row of history.rows)compare(row.group_id,row.face,row,reason=>
   issues.push({course:row.external_id,id:row.id??'历史试卷',level:'review',reason}));
  function inspect(course:Course,raw:unknown,index:number,incoming=false){
   const value=raw&&typeof raw==='object'?raw as Record<string,unknown>:{};
   const id=typeof value.id==='string'?value.id.trim():'#'+(index+1);
   function note(reason:string,level:Issue['level']='blocked'){
    issues.push({course:course.externalId,id,level,reason});
   }
   const reason=inputIssue(value),parsed=importedQuestionSchema.safeParse(raw);
   if(!parsed.success)return note(reason??'题型、用途、选项或答案格式不合法。');
   const q=parsed.data;
   if(reason)note(reason,q.enabled?'blocked':'review');
   if(q.enabled&&q.material&&!course.materials.includes(q.material))note('已启用题目所需的资料不可用。');
   const old=current.get(key(course.externalId,id));
   if(incoming){
    const issue=versionIssue(q,old);
    if(issue)note(issue);
   }
   const activating=incoming&&q.enabled&&course.linked!==false&&
    (!old?.enabled||!old.linked||old.version!==q.version||old.groupId!==course.groupId);
   compare(course.groupId,q,{id,practice:practiceUse(q),assignment:assignmentUse(q)},
    (message,level)=>note(message,activating?level:'review'));
  }
  rows.forEach((row,index)=>inspect(row,{...row.source,enabled:row.enabled},index));
  let count=0;
  for(const course of proposed?.data.courses??[]){
   const ids=new Set<string>();
   course.questions.forEach((raw,index)=>{
    count++;
    const id=raw&&typeof raw==='object'&&'id' in raw&&typeof raw.id==='string'?raw.id.trim():undefined;
    if(id&&ids.has(id))issues.push({course:course.externalId,id,level:'blocked',reason:'同班题号重复。'});
    if(id)ids.add(id);
    inspect(course,raw,index,true);
   });
  }
  const unique=[...new Map(issues.map(issue=>[JSON.stringify(issue),issue])).values()];
  return {versioned,current:rows.length,proposed:count,issues:unique};
 });
}

if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1])){
 const connectionString=process.env.TEACHING_DATABASE_URL;
 if(!connectionString)throw Error('TEACHING_DATABASE_URL is required');
 const pool=new Pool({connectionString,connectionTimeoutMillis:5000});
 try{
  let input:unknown;
  if(process.argv[2]){
   const source=await readFile(process.argv[2],'utf8');
   try{input=JSON.parse(source)}catch{throw Error('校方快照不是有效的 JSON 文件。')}
  }
  const report=await preflightQuestionBank(pool,process.env.SKILL_SESSION_ISSUER??'',input);
  console.log(JSON.stringify(report,null,2));
  if(report.issues.some(i=>i.level==='blocked'))process.exitCode=1;
 }finally{await pool.end()}
}
