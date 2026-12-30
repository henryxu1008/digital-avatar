import type {PoolClient} from 'pg';
import {authoredEdge,books,catalogueDigest,projectPublication,projectReviewModel,publishedExclusions,validatePublication,
 type Catalogue,type StudioPublication} from '../../shared/graph-review.ts';
import type {CourseGraph,GraphCommand} from '../../shared/knowledge-api.ts';
import type {KnowledgeModel} from '../../shared/knowledge-model.ts';
import {textId} from '../../shared/text-id.ts';
import {account,authorizedCourses,type CourseRow} from './db.ts';
import {fail,type Actor} from './context.ts';

type Resource={title:string;id?:string;version?:number;withdrawn?:number};
type Publication={data:StudioPublication;resources:Resource[];revision?:number;id?:string};
type Edition={revision:number;blocked:boolean;row?:Publication;allowed:string[]};
type GraphSource={model:KnowledgeModel;questionVersions:{id:string;version:number}[]};
type Proposal=Publication&GraphSource&{id:string;author_id:string;author:string;created_at:Date;note:string};
type Decision=NonNullable<CourseGraph['decisions']>[number];
type Write=GraphSource&{publication?:Publication};
type Annotations=Pick<CourseGraph,'studio'|'pending'|'decisions'|'exclusions'|'materialsDigest'|'materialEvidence'>&{blocked?:true};

// A site may still run the pre-review schema. Keep ordinary graph reads and
// saves available there, but never admit a proposal without its audit tables.
async function installed(client:PoolClient){
 // 033 added Studio repairs only. It cannot authorize historical graph reads.
 const {rowCount}=await client.query(`SELECT 1 FROM teaching.migrations
  WHERE version IN (31,32) OR (version=34 AND filename='034_graph_history.sql')`);
 if(rowCount&&rowCount!==3)fail(503,'请先升级教学数据库再使用图谱复核。');
 return rowCount===3;
}

// Some course materials are just titles. Where the campus also manages a
// versioned copy, a replacement under the same title invalidates old evidence.
async function resources(client:PoolClient,courseId:number,names:string[]){
 const {rows}=await client.query<Resource>(`
  SELECT b.title,r.id,r.version,w.withdrawn FROM unnest($2::text[]) AS b(title)
  LEFT JOIN teaching.resources r ON r.course_id=$1 AND r.enabled AND r.title=b.title
  LEFT JOIN LATERAL (
   SELECT max(revision) AS withdrawn FROM teaching.graph_revocations
   WHERE course_id=$1 AND kind='material' AND subject=b.title
  ) w ON true WHERE r.id IS NOT NULL OR w.withdrawn IS NOT NULL`,[courseId,names]);
 // Retain the original representation and digest for unrevoked 031 books.
 return rows.map(({title,id,version,withdrawn})=>({title,...(id?{id,version}:{}),...(withdrawn?{withdrawn}:{})}));
}
// Graph and roster revisions advance independently. Pin the material names
// and campus copies seen when editing began, before accepting any snippets.
function materialsDigest(course:CourseRow,rows:Resource[]){
 const byName=new Map(rows.map(r=>[r.title,r]));
 const versions=[...course.materials].sort().map(name=>{
  const row=byName.get(name);
  return [name,row?.id,row?.version,...(row?.withdrawn?[row.withdrawn]:[])];
 });
 return textId(JSON.stringify([course.iss,course.course_id,versions]));
}
// A late 031 withdrawal must not invalidate work reviewed again afterwards.
// Follow a restore back to the restored version, and an ordinary edit back
// to its parent. Neither operation constitutes a new two-teacher review.
export const approvalLineage=`WITH RECURSIVE approvals AS (
 SELECT p.base_revision+1 AS revision,p.base_revision+1 AS origin,p.created_at,p.author_id,d.created_at AS decided_at
 FROM teaching.graph_proposals p
 JOIN teaching.graph_decisions d ON d.proposal_id=p.id AND d.action='approve'
 WHERE p.course_id=$1
), lineage AS (
 SELECT * FROM approvals
 UNION ALL
 SELECT v.revision,l.origin,l.created_at,l.author_id,l.decided_at FROM lineage l
 JOIN teaching.graph_versions v ON v.course_id=$1 AND coalesce(v.restored_from,v.revision-1)=l.revision
 WHERE NOT EXISTS (SELECT FROM approvals a WHERE a.revision=v.revision)
)`;
// A departure after approval leaves the published work intact. Reinstating
// the author before the decision cannot revive a withdrawn proposal.
export const withdrawnDuringReview='l.author_id=r.subject AND r.historical_at BETWEEN l.created_at AND l.decided_at';
async function invalidReview(client:PoolClient,courseId:number,revision:number){
 if(!revision)return false;
 const {rowCount}=await client.query(`${approvalLineage}
  SELECT 1 FROM teaching.graph_revocations r
  WHERE r.course_id=$1 AND r.kind='teacher' AND r.historical_at IS NOT NULL
   AND EXISTS(SELECT FROM lineage l WHERE l.revision=$2 AND ${withdrawnDuringReview}) LIMIT 1`,[courseId,revision]);
 return !!rowCount;
}
async function laterReview(client:PoolClient,courseId:number,publication:Publication){
 const {rows}=await client.query<{subject:string;revision:number}>(`
  ${approvalLineage}, origin AS (
   SELECT created_at FROM lineage WHERE revision=$2
   UNION ALL SELECT created_at FROM teaching.graph_proposals WHERE course_id=$1 AND id=$3)
  SELECT subject,max(revision) AS revision FROM teaching.graph_revocations
  WHERE course_id=$1 AND kind='material' AND historical_at<(SELECT created_at FROM origin)
  GROUP BY subject`,[courseId,publication.revision,publication.id]);
 return new Map(rows.map(row=>[row.subject,row.revision]));
}
async function allowedMaterials(client:PoolClient,course:CourseRow,publication:Publication){
 const saved=new Map(publication.resources.map(r=>[r.title,r]));
 const names=[...new Set(publication.data.catalogue.map(c=>c.material))];
 const live=new Map((await resources(client,course.course_id,names)).map(r=>[r.title,r]));
 const later=names.some(name=>!saved.get(name)?.withdrawn&&live.get(name)?.withdrawn)?
  await laterReview(client,course.course_id,publication):undefined;
 return course.materials.filter(name=>saved.get(name)?.id===live.get(name)?.id&&
  saved.get(name)?.version===live.get(name)?.version&&
  (saved.get(name)?.withdrawn??later?.get(name))===live.get(name)?.withdrawn);
}
// Read the approval boundary and material grants once per edition in the
// caller's snapshot. A blocked edition has no usable catalogue, including
// for lesson admission, proposal retention, and partial regeneration.
async function reviewEdition(client:PoolClient,course:CourseRow,revision:number):Promise<Edition|undefined>{
 if(!await installed(client))return;
 const blocked=await invalidReview(client,course.course_id,revision);
 if(blocked||!revision)return {revision,blocked,allowed:[]};
 const {rows:[row]}=await client.query<Publication>(`SELECT revision,data,resources FROM teaching.graph_publications
  WHERE course_id=$1 AND revision=$2`,[course.course_id,revision]);
 return {revision,blocked,row,allowed:row?await allowedMaterials(client,course,row):[]};
}
// Internal to the teaching service. Never forward an older catalogue to a
// student. A caller may disclose only excerpts in that user's own record.
export async function accessibleCatalogue(client:PoolClient,course:CourseRow,revision:number):Promise<Catalogue>{
 const edition=await reviewEdition(client,course,revision);
 if(!edition?.row)return [];
 const allowed=new Set(edition.allowed);
 return edition.row.data.catalogue.filter(c=>allowed.has(c.material));
}
// A client editing one book can omit the unchanged file metadata of another
// book. A different catalogue must provide a new file identity instead.
function retainPublished({row,allowed:materials}:Edition,next:StudioPublication){
 if(!row)return next;
 const allowed=new Set(materials);
 const included=books(next.catalogue);
 if(row.data.catalogue.some(c=>allowed.has(c.material)&&!included.has(c.material)))return;
 if(!row.data.origins?.length)return next;
 const origins=new Map(next.origins?.map(o=>[o.material,o]));
 for(const previous of row.data.origins){
  const {material}=previous,rows=included.get(material);
  if(!rows)continue;
  const current=origins.get(material);
  if(!current){
   if(!allowed.has(material)||catalogueDigest(rows,material)!==previous.catalogueDigest)return;
   origins.set(material,previous);
  }else if(current.fileDigest===previous.fileDigest&&
   (current.bytes!==previous.bytes||current.format!==previous.format||current.catalogueDigest!==previous.catalogueDigest))return;
 }
 return origins.size?{...next,origins:[...origins.values()]}:next;
}
export async function currentTeachingReview(client:PoolClient,course:CourseRow,model:KnowledgeModel){
 const edition=await reviewEdition(client,course,model.revision);
 if(edition)return (await published(edition,model))?.data;
}
async function published({row,allowed}:Edition,model:KnowledgeModel,previous?:()=>Promise<KnowledgeModel>){
 if(!row)return;
 if(previous){
  const old=await previous();
  const original=projectPublication(row.data,allowed,old);
  if(original)protectReviewed(original,old,model);
 }
 const data=projectPublication(row.data,allowed,model);
 if(data)return {data,resources:row.resources.filter(r=>allowed.includes(r.title))};
}

async function currentQuestions(client:PoolClient,courseId:number,source:GraphSource){
 if(!source.questionVersions.length)return true;
 const {rows}=await client.query<{id:string;version:number;point:string}>(`
  SELECT id,version,point FROM teaching.questions WHERE course_id=$1 AND enabled AND practice AND id=ANY($2::text[])`,
 [courseId,source.questionVersions.map(q=>q.id)]);
 const live=new Map(rows.map(q=>[q.id,q]));
 return source.questionVersions.every(q=>live.get(q.id)?.version===q.version)&&
  source.model.entities.every(e=>!e.quiz||e.quiz.questionIds.every(id=>live.get(id)?.point===e.quiz!.point));
}

async function pending(client:PoolClient,course:CourseRow,edition:Edition){
 const {rows:[p]}=await client.query<Proposal>(`
  SELECT p.id,p.author_id,p.author,p.created_at,p.note,p.model,p.data,p.resources,p.question_versions AS "questionVersions"
  FROM teaching.graph_pending q JOIN teaching.graph_proposals p ON p.id=q.proposal_id AND p.course_id=q.course_id
  WHERE q.course_id=$1 AND p.base_revision=$2 AND NOT EXISTS (
   SELECT 1 FROM teaching.graph_revocations r WHERE r.course_id=q.course_id AND r.kind='teacher'
   AND r.subject=p.author_id AND r.revision>p.roster_revision
   AND (r.historical_at IS NULL OR p.roster_revision>0 OR p.created_at<=r.historical_at)
  )`,[course.course_id,edition.revision]);
 if(!p)return;
 const author:Actor={iss:course.iss,sub:p.author_id,role:'教师端',courseIds:[course.course_id]};
 if(!(await authorizedCourses(client,author,course.course_id)).length)return;
 const allowed=await allowedMaterials(client,course,p);
 if(!p.data.catalogue.every(c=>allowed.includes(c.material))||!await currentQuestions(client,course.course_id,p)||
    !retainPublished(edition,p.data))return;
 return p;
}

// A campus text can be a short introduction, not a copy of the book. Count
// exact contiguous excerpts for the teacher without persisting the text or
// treating a match as proof of the uploader's file hash.
async function attachEvidence(client:PoolClient,courseId:number,view:Annotations){
 type Target=Pick<CourseGraph,'materialEvidence'>;
 const requested=new Map<string,{target:Target;chapters:Catalogue}[]>();
 function add(target:Target,data?:StudioPublication){
  if(!data?.origins?.length)return;
  const grouped=books(data.catalogue);
  for(const {material} of data.origins){
   const chapters=grouped.get(material);
   if(!chapters)continue;
   const entries=requested.get(material)??[];
   entries.push({target,chapters});
   requested.set(material,entries);
  }
 }
 add(view,view.studio);
 if(view.pending)add(view.pending,view.pending.data);
 const titles=[...requested.keys()];
 const normalize=(text:string)=>text.replace(/\s+/gu,' ').trim();
 // Bound the fetched content even for 1,000 separate books. Each matching
 // campus text is read and normalized just once across both views.
 for(let i=0;i<titles.length;i+=16){
  const {rows}=await client.query<{title:string;id:string;version:number;content:string}>('SELECT title,id,version,content FROM teaching.resources '+
   'WHERE course_id=$1 AND enabled AND title=ANY($2::text[]) ORDER BY title',[courseId,titles.slice(i,i+16)]);
  for(const row of rows){
   const content=normalize(row.content);
   for(const {target,chapters} of requested.get(row.title)!){
    const matched=chapters.filter(c=>content.includes(normalize(c.focus))).length;
    (target.materialEvidence??=[]).push({material:row.title,resourceId:row.id,version:row.version,matched,total:chapters.length});
   }
  }
 }
}

export async function graphAnnotations(client:PoolClient,actor:Actor,course:CourseRow,model:KnowledgeModel,latest:boolean){
 const result:Annotations={};
 const edition=await reviewEdition(client,course,model.revision);
 if(!edition)return result;
 if(edition.blocked)result.blocked=true;
 const publication=await published(edition,model);
 if(publication){
  const {data}=publication;
  result.studio=actor.role==='教师端'?data:{catalogue:data.catalogue,review:{...data.review,declined:[]}};
  if(actor.role==='学生端'){
   const exclusions=publishedExclusions(data);
   if(exclusions.length)result.exclusions=exclusions;
  }
 }
 if(actor.role!=='教师端')return result;
 const editable=latest&&course.phase!=='已结束';
 if(editable)result.materialsDigest=materialsDigest(course,await resources(client,course.course_id,course.materials));
 const p=editable&&await pending(client,course,edition);
 if(p)result.pending={id:p.id,author:p.author,mine:p.author_id===actor.sub,createdAt:p.created_at.toISOString(),
  note:p.note,data:p.data,model:p.model};
 await attachEvidence(client,course.course_id,result);
 if(!latest)return result;
 const {rows}=await client.query<Omit<Decision,'createdAt'>&{created_at:Date}>(`
  SELECT p.id,p.author,d.reviewer,d.action,d.note,d.created_at
  FROM teaching.graph_decisions d JOIN teaching.graph_proposals p ON p.id=d.proposal_id
  WHERE d.course_id=$1 ORDER BY d.created_at DESC,d.proposal_id DESC LIMIT 10`,[course.course_id]);
 if(rows.length)result.decisions=rows.map(({created_at,...row})=>({...row,createdAt:created_at.toISOString()}));
 return result;
}

function protectReviewed(data:StudioPublication,previous:KnowledgeModel,next:KnowledgeModel){
 const protectedIds=new Set(data.review.points.map(p=>p.id));
 const byId=new Map(next.entities.map(e=>[e.id,e]));
 // A normal edit must see the same graph as the editor. Replacing a
 // review-created edge with a manual ID would silently discard its anchors.
 const edges=(m:KnowledgeModel)=>m.relations.filter(e=>protectedIds.has(e.source)&&protectedIds.has(e.target))
  .map(e=>JSON.stringify([e.source,e.target,e.relation,e.relation==='先修'&&authoredEdge(e.id)?e.id:null])).sort();
 if(previous.entities.some(e=>protectedIds.has(e.id)&&
  (byId.get(e.id)?.name!==e.name||byId.get(e.id)?.description!==e.description))||
  JSON.stringify(edges(projectReviewModel(previous,data.review)))!==JSON.stringify(edges(next)))
  fail(409,'已复核知识点的变更需提交教师复核。');
}

// Called after lockSchool, receipt claim, the course lock and revision check.
// A non-publishing decision still gets its normal event and idempotent receipt.
export async function prepareGraphWrite(client:PoolClient,actor:Actor,course:CourseRow,command:GraphCommand,
 source:GraphSource,previous:()=>Promise<KnowledgeModel>):Promise<Write|undefined>{
 const {courseId,body:{expectedRevision:current}}=command;
 const request=command.kind==='graph'?command.body.studio:undefined;
 const history=command.kind==='restoreGraph'?command.body.revision:current;
 const edition=await reviewEdition(client,course,history);
 if(!edition){
  if(request)fail(503,'请先升级教学数据库再提交教师复核。');
  return source;
 }
 const next={...source.model,revision:current+1};
 if(!request){
  if(edition.blocked||history!==current&&await invalidReview(client,courseId,current))
   fail(409,'该图谱的提案已失效，请提交新提案并由另一位教师复核。');
  const publication=await published(edition,next,command.kind==='graph'?previous:undefined);
  await client.query('DELETE FROM teaching.graph_pending WHERE course_id=$1',[courseId]);
  return {...source,publication};
 }
 const {name}=await account(client,actor);
 const p=await pending(client,course,edition);
 if(request.action==='propose'){
  if(p)fail(409,'当前版本已有待复核提案。');
  const {note}=request;
  const active=await resources(client,courseId,course.materials);
  if(request.materialsDigest!==materialsDigest(course,active))fail(409,'资料已变更，请重新核对章节。');
  try{validatePublication(request.data,courseId,course.materials,source.model)}
  catch{fail(400,'复核标注与课程资料或图谱不匹配。')}
  const data=retainPublished(edition,request.data);
  if(!data)fail(409,'请保留当前版本仍可访问的已复核教材。');
  if(!await currentQuestions(client,courseId,source))fail(409,'自测题已变更、停用或知识点不匹配，请重新选择。');
  const selected=new Set(data.catalogue.map(c=>c.material));
  const copies=active.filter(r=>selected.has(r.title));
  await client.query(`
   WITH proposed AS (
    INSERT INTO teaching.graph_proposals
     (course_id,iss,author_id,author,base_revision,model,question_versions,data,resources,note,roster_revision)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,(SELECT revision FROM teaching.schools WHERE iss=$2)) RETURNING course_id,id
   )
   INSERT INTO teaching.graph_pending (course_id,proposal_id) SELECT course_id,id FROM proposed
   ON CONFLICT (course_id) DO UPDATE SET proposal_id=excluded.proposal_id`,
  [courseId,actor.iss,actor.sub,name,current,source.model,JSON.stringify(source.questionVersions),
   data,JSON.stringify(copies),note]);
  return;
 }
 if(source.model.entities.length||source.model.relations.length||source.questionVersions.length)
  fail(400,'复核决定不能改写提案。');
 if(!p||p.id!==request.id)fail(409,'复核提案已过期或已处理，请刷新。');
 const mine=p.author_id===actor.sub;
 if(request.action==='withdraw'?!mine:mine)fail(403,'只能撤回自己的提案，复核需要另一位任课教师。');
 if(request.action==='reject'&&!request.note.trim())fail(400,'请填写退回理由。');
 await client.query(`INSERT INTO teaching.graph_decisions
  (proposal_id,course_id,iss,author_id,reviewer_id,reviewer,action,note)
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,[p.id,courseId,actor.iss,p.author_id,actor.sub,name,request.action,request.note]);
 await client.query('DELETE FROM teaching.graph_pending WHERE course_id=$1',[courseId]);
 if(request.action!=='approve')return;
 const data={...p.data,review:{...p.data.review,revision:current+1}};
 return {model:p.model,questionVersions:p.questionVersions,publication:{data,resources:p.resources}};
}

export async function saveGraphPublication(client:PoolClient,courseId:number,revision:number,publication:Publication){
 await client.query(`INSERT INTO teaching.graph_publications (course_id,revision,data,resources)
  VALUES ($1,$2,$3,$4)`,[courseId,revision,publication.data,JSON.stringify(publication.resources)]);
}
