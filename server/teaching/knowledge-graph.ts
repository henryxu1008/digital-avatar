import type {Pool,PoolClient} from 'pg';
import {projectReviewModel} from '../../shared/graph-review.ts';
import type {CourseGraph,GraphCommand,GraphVersions} from '../../shared/knowledge-api.ts';
import {parseModel,type KnowledgeModel,type KnowledgeRelation} from '../../shared/knowledge-model.ts';
import type {Receipt} from '../../shared/teaching-api.ts';
import {fail,type Actor} from './context.ts';
import {authorizeCourse,snapshot,type CourseRow} from './db.ts';
import {graphAnnotations,prepareGraphWrite,saveGraphPublication} from './graph-review.ts';

type QuestionVersion={id:string;version:number};
type StoredEntity={
 id:string;name:string;description:string;quiz_point:string|null;bindings:QuestionVersion[]|null;
};
type Version={
 revision:number;created_at:Date;author:string;entity_count:number;relation_count:number;restored_from:number|null;
};

// Called under the school lock for writes, or in the read snapshot for history.
// A completed course still allows history and retries of an existing receipt.
export async function authorizedGraphCourse(client:PoolClient,actor:Actor,courseId:number):Promise<CourseRow>{
 if(actor.role!=='教师端')fail(404,'教学资源不存在。');
 return authorizeCourse(client,actor,courseId,false);
}

export async function latestRevision(client:PoolClient,courseId:number){
 const {rows}=await client.query<{revision:number}>(`
  SELECT coalesce(max(revision),0) AS revision FROM teaching.graph_versions WHERE course_id=$1`,[courseId]);
 return rows[0].revision;
}

// All views, including history and restore, use today's authorized question
// references. The saved versions themselves are never rewritten by a roster sync.
export async function loadGraph(client:PoolClient,courseId:number,revision:number){
 const params=[courseId,revision];
 const version=await client.query<Pick<Version,'entity_count'|'relation_count'>>(`
  SELECT entity_count,relation_count FROM teaching.graph_versions WHERE course_id=$1 AND revision=$2`,params);
 if(!version.rows.length)fail(404,'知识图谱版本不存在。');
 const {rows}=await client.query<StoredEntity>(`
  SELECT e.id,e.name,e.description,e.quiz_point,
   jsonb_agg(jsonb_build_object('id',q.id,'version',q.version) ORDER BY b.ordinal)
    FILTER (WHERE q.id IS NOT NULL) AS bindings
  FROM teaching.graph_entities e
  LEFT JOIN teaching.graph_questions b
   ON b.course_id=e.course_id AND b.revision=e.revision AND b.entity_id=e.id
  LEFT JOIN teaching.questions q
   ON q.course_id=b.course_id AND q.id=b.question_id AND q.version=b.question_version
    AND q.enabled AND q.practice AND q.point=e.quiz_point
  WHERE e.course_id=$1 AND e.revision=$2
  GROUP BY e.course_id,e.revision,e.id ORDER BY e.ordinal`,params);
 const {rows:relations}=await client.query<KnowledgeRelation>(`
  SELECT id,source,target,relation FROM teaching.graph_relations
  WHERE course_id=$1 AND revision=$2 ORDER BY ordinal`,params);
 if(rows.length!==version.rows[0].entity_count||relations.length!==version.rows[0].relation_count)
  fail(409,'知识图谱版本不完整，请联系管理员。');
 const entities=rows.map(({id,name,description,quiz_point,bindings})=>({
  id,name,description,...(quiz_point&&bindings?{quiz:{point:quiz_point,questionIds:bindings.map(q=>q.id)}}:{})
 }));
 return {model:{revision,entities,relations},questionVersions:rows.flatMap(e=>e.bindings??[])};
}

export function getCourseGraph(pool:Pool,actor:Actor,courseId:number,revision?:number):Promise<CourseGraph>{
 return snapshot(pool,async client=>{
  if(actor.role!=='教师端'&&(actor.role!=='学生端'||revision!==undefined))fail(404,'教学资源不存在。');
  const course=await authorizeCourse(client,actor,courseId,false);
  const selected=revision??await latestRevision(client,courseId);
  const model=revision===undefined&&!selected?{revision:0,entities:[],relations:[]}:
   (await loadGraph(client,courseId,selected)).model;
  const {rows}=await client.query<QuestionVersion&{point:string;material:string|null}>(`
   SELECT id,version,point,material FROM teaching.questions
   WHERE course_id=$1 AND enabled AND practice ORDER BY id`,[courseId]);
  const questions=rows.map(({id,version,point,material})=>({id,version,point,...(material?{material}:{})}));
  const {blocked,...annotations}=await graphAnnotations(client,actor,course,model,revision===undefined);
  // Retain the revision for a replacement proposal without disclosing the
  // invalid graph or treating its entities as ordinary, unreviewed edits.
  const visible=blocked?{revision:selected,entities:[],relations:[]}:projectReviewModel(model,annotations.studio?.review);
  return {courseId,model:visible,questions,materials:course.materials,...annotations,
   canEdit:actor.role==='教师端'&&course.phase!=='已结束'&&revision===undefined};
 });
}

export function graphVersions(pool:Pool,actor:Actor,courseId:number,page:number,pageSize:number):Promise<GraphVersions>{
 return snapshot(pool,async client=>{
  await authorizedGraphCourse(client,actor,courseId);
  const count=await client.query<{total:number}>(
   'SELECT count(*)::int AS total FROM teaching.graph_versions WHERE course_id=$1',[courseId]);
  const {rows}=await client.query<Version>(`
   SELECT revision,created_at,author,entity_count,relation_count,restored_from
   FROM teaching.graph_versions WHERE course_id=$1 ORDER BY revision DESC LIMIT $2 OFFSET $3`,
   [courseId,pageSize,(page-1)*pageSize]);
  const items=rows.map(r=>({
   revision:r.revision,createdAt:r.created_at.toISOString(),author:r.author,
   entityCount:r.entity_count,relationCount:r.relation_count,...(r.restored_from?{restoredFrom:r.restored_from}:{})
  }));
  return {courseId,page,pageSize,total:count.rows[0].total,items};
 });
}

function validateGraph(input:KnowledgeModel,questionVersions:QuestionVersion[]){
 let model:KnowledgeModel;
 try{model=parseModel(input)}
 catch(error){fail(400,error instanceof Error?error.message:'知识图谱数据格式无效。')}
 if(model.entities.some(e=>e.keyword!==undefined))fail(400,'仅知识库图谱可以绑定关键词。');
 const versions=new Map(questionVersions.map(q=>[q.id,q.version]));
 const bindings=model.entities.flatMap(e=>e.quiz?.questionIds.map((id,ordinal)=>({
  entity_id:e.id,ordinal,question_id:id,question_version:versions.get(id)
 }))??[]);
 if(versions.size!==questionVersions.length||bindings.length!==versions.size||bindings.some(b=>!b.question_version))
  fail(400,'请为每道绑定的自测题提供对应的版本号。');
 return {...model,bindings};
}

// execute() has locked the school, authorized this teaching section and claimed
// the receipt. Keep all writes in that same transaction, including source checks.
export async function recordGraph(client:PoolClient,actor:Actor,course:CourseRow,command:GraphCommand):Promise<Receipt['targets']>{
 const {courseId,body:{expectedRevision}}=command;
 if(actor.role!=='教师端'||actor.iss!==course.iss||courseId!==course.course_id)fail(404,'教学资源不存在。');
 if(course.phase==='已结束')fail(409,'已结课的教学班不能修改知识图谱。');
 // Lock a stable row even for a section without a first revision. Use a second
 // READ COMMITTED statement after the wait to see the preceding writer's commit.
 await client.query('SELECT course_id FROM teaching.courses WHERE course_id=$1 FOR NO KEY UPDATE',[courseId]);
 const current=await latestRevision(client,courseId);
 if(current!==expectedRevision)fail(409,'知识图谱已更新，请重新打开后编辑。');
 const revision=current+1;
 const source=command.kind==='restoreGraph'?await loadGraph(client,courseId,command.body.revision):{
  model:{revision:current,entities:command.body.entities,relations:command.body.relations},
  questionVersions:command.body.questionVersions??[]
 };
 if(command.kind==='graph'&&command.body.studio?.action==='propose')validateGraph(source.model,source.questionVersions);
 const prepared=await prepareGraphWrite(client,actor,course,command,source,
  async()=>(await loadGraph(client,courseId,current)).model);
 if(!prepared)return [{courseId,revision:current}];
 const visible=projectReviewModel(prepared.model,prepared.publication?.data.review);
 if(command.kind!=='restoreGraph'&&visible.relations.length!==prepared.model.relations.length)
  fail(409,'资料已变更，请重新核对章节。');
 const {entities,relations,bindings}=validateGraph(visible,prepared.questionVersions);
 const inserted=await client.query(`
  INSERT INTO teaching.graph_versions
   (course_id,revision,iss,teacher_id,author,entity_count,relation_count,restored_from)
  SELECT $1,$2,iss,id,name,$5,$6,$7 FROM teaching.accounts
  WHERE iss=$3 AND id=$4 AND enabled AND role='教师端'`,[courseId,revision,actor.iss,actor.sub,
   entities.length,relations.length,command.kind==='restoreGraph'?command.body.revision:null]);
 if(!inserted.rowCount)fail(404,'教学资源不存在。');
 if(entities.length)await client.query(`
  INSERT INTO teaching.graph_entities (course_id,revision,id,ordinal,name,description,quiz_point)
  SELECT $1,$2,e.id,e.ordinal,e.name,e.description,e.quiz_point
  FROM jsonb_to_recordset($3::jsonb) AS e(id text,ordinal integer,name text,description text,quiz_point text)`,
  [courseId,revision,JSON.stringify(entities.map(({id,name,description,quiz},ordinal)=>({id,ordinal,name,description,quiz_point:quiz?.point})))]);
 if(relations.length)await client.query(`
  INSERT INTO teaching.graph_relations (course_id,revision,id,ordinal,source,target,relation)
  SELECT $1,$2,r.id,r.ordinal,r.source,r.target,r.relation
  FROM jsonb_to_recordset($3::jsonb) AS r(id text,ordinal integer,source text,target text,relation text)`,
  [courseId,revision,JSON.stringify(relations.map((edge,ordinal)=>({...edge,ordinal})))]);
 if(bindings.length){
  const saved=await client.query(`
   INSERT INTO teaching.graph_questions (course_id,revision,entity_id,ordinal,question_id,question_version)
   SELECT $1,$2,b.entity_id,b.ordinal,q.id,q.version
   FROM jsonb_to_recordset($3::jsonb) AS b(entity_id text,ordinal integer,question_id text,question_version integer)
   JOIN teaching.graph_entities e ON e.course_id=$1 AND e.revision=$2 AND e.id=b.entity_id
   JOIN teaching.questions q ON q.course_id=e.course_id AND q.id=b.question_id AND q.version=b.question_version
    AND q.enabled AND q.practice AND q.point=e.quiz_point`,[courseId,revision,JSON.stringify(bindings)]);
  if(saved.rowCount!==bindings.length)fail(409,'自测题已变更、停用或知识点不匹配，请重新选择。');
 }
 if(prepared.publication)await saveGraphPublication(client,courseId,revision,prepared.publication);
 return [{courseId,revision}];
}
