import type {PoolClient} from 'pg';
import {shuffleQuestion,type BankQuestion} from '../../shared/question-types.ts';
import {fail} from './context.ts';
import {digest} from './digest.ts';
import type {ImportedQuestion} from './roster.ts';

export const assignmentUse=(q:ImportedQuestion)=>'type' in q?q.assignmentEnabled:!q.practice;
export const practiceUse=(q:ImportedQuestion)=>'type' in q?q.selfTestEnabled:q.practice??false;

export function bankUpgradeIssue(courses:{questions:ImportedQuestion[]}[],hasHistory:boolean,
 {versioned,upgraded}:{versioned:boolean;upgraded:boolean}){
 if(!versioned&&courses.some(c=>c.questions.some(q=>'type' in q)))return '请先应用新版题库迁移。';
 if(!upgraded&&(hasHistory||courses.some(c=>c.questions.some(q=>'type' in q&&q.enabled&&q.selfTestEnabled&&
  (q.assignmentEnabled||q.type!=='单选题'||q.materialText)))))return '请先应用新版自测迁移。';
}

// The mutable master switch is not part of a content version. Normalize
// practice here, after computing the original roster and assignment digests.
export function questionSource(q:ImportedQuestion){
 const {enabled,...source}=q;
 return 'type' in source?source:{...source,practice:source.practice??false};
}
export type CurrentQuestion={
 id:string;version:number;enabled:boolean;practice:boolean;definition:BankQuestion|null;source:ReturnType<typeof questionSource>|null;
};

export function versionIssue(q:ImportedQuestion,old?:CurrentQuestion){
 if(!old)return;
 if(!old.source)return '缺少原题版本记录，请检查导入历史。';
 if(('type' in q)!==(old.definition!==null))return '同一题号不能切换新旧格式。';
 if(!('type' in q)&&practiceUse(q)!==old.practice)return '旧题不能变更作业或自测用途。';
 if(q.version<old.version)return '题库版本已过期。';
 if(q.version===old.version&&digest(questionSource(q))!==digest(old.source))
  return '题目内容或用途有变更，请更新题目版本。';
}

// replaceRoster already holds the exclusive school lock. Use the saved display
// order for a replay or a pure enable/disable, even after an omitted import.
export async function syncQuestions(client:PoolClient,courseId:number,questions:ImportedQuestion[],partial=false){
 if(!partial)await client.query(`UPDATE teaching.questions SET enabled=false,definition=jsonb_set(definition,'{enabled}','false')
  WHERE course_id=$1 AND enabled AND NOT(id=ANY($2::text[]))`,[courseId,questions.map(q=>q.id)]);
 if(!questions.length)return;
 const {rows}=await client.query<CurrentQuestion>(`
  SELECT q.id,q.version,q.enabled,q.practice,v.source,v.definition FROM teaching.questions q
  LEFT JOIN teaching.question_versions v USING (course_id,id,version)
  WHERE q.course_id=$1 AND q.id=ANY($2::text[])`,[courseId,questions.map(q=>q.id)]);
 const previous=new Map(rows.map(row=>[row.id,row]));
 const inputs=questions.flatMap(q=>{
  const old=previous.get(q.id),issue=versionIssue(q,old);
  if(issue)fail(409,issue);
  if(old?.version===q.version&&old.enabled===q.enabled)return [];
  const archive=old?.version!==q.version;
  const definition='type' in q?(archive?shuffleQuestion(q):{...old!.definition!,enabled:q.enabled}):null;
  const display=definition??q;
  return [{id:q.id,version:q.version,enabled:q.enabled,question:q.question,practice:practiceUse(q),
   options:display.options,correct:!definition||['单选题','判断题'].includes(definition.type)?display.correct:null,
   explanation:q.explanation,point:q.point,material:q.material,definition,source:questionSource(q),archive}];
 });
 if(!inputs.length)return;
 await client.query(`
  WITH incoming AS (
   SELECT * FROM jsonb_to_recordset($2::jsonb) AS i(id text,version integer,enabled boolean,question text,
    options jsonb,correct integer,explanation text,point text,material text,practice boolean,definition jsonb,source jsonb,archive boolean)
  ), saved AS (
   INSERT INTO teaching.questions (course_id,id,version,enabled,question,options,correct,explanation,point,material,practice,definition)
   SELECT $1,id,version,enabled,question,options,correct,explanation,point,material,practice,definition FROM incoming
   ON CONFLICT (course_id,id) DO UPDATE SET
    version=excluded.version,enabled=excluded.enabled,question=excluded.question,options=excluded.options,
    correct=excluded.correct,explanation=excluded.explanation,point=excluded.point,material=excluded.material,
    practice=excluded.practice,definition=excluded.definition
   RETURNING course_id,id,version,assignment_enabled,practice,definition
  )
  INSERT INTO teaching.question_versions (course_id,id,version,assignment_enabled,practice,definition,source)
  SELECT s.course_id,s.id,s.version,s.assignment_enabled,s.practice,s.definition,i.source
  FROM saved s JOIN incoming i USING (id) WHERE i.archive`,[courseId,JSON.stringify(inputs)]);
}
