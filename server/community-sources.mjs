import {fail} from './community-rules.mjs';

// Plain, owner-authored text only. A batch, citation, file, run or linked
// resource needs its own release policy. Never infer consent from possession.
const notes=`SELECT h.iss,h.owner_id,h.owner_role,'school-note:'||h.id||':'||h.revision AS id,
 '学习笔记' AS type,'学习笔记' AS kind,v.title,v.body AS content,NULL::integer AS course_id,NULL::text AS course_name,v.created_at
 FROM teaching.asset_heads h JOIN teaching.asset_versions v
 ON v.iss=h.iss AND v.resource_id=h.id AND v.revision=h.revision
 WHERE h.kind='note' AND NOT v.archived AND v.status='ready' AND v.author_id=h.owner_id
 AND NOT (coalesce(v.private_meta,'{}'::jsonb) ?| ARRAY['courseId','files'])
 AND v.file_id IS NULL AND v.run_id IS NULL AND v.library_id IS NULL AND v.links='[]'::jsonb AND btrim(v.body)<>''`;
const editions=`SELECT e.iss,e.owner_id,e.owner_role,'studio-work:'||e.work_id||':'||e.revision AS id,
 '学习产物' AS type,'教学产物' AS kind,e.title,e.body AS content,e.course_id,c.name AS course_name,e.created_at
 FROM teaching.studio_editions e
 JOIN teaching.courses c ON c.iss=e.iss AND c.course_id=e.course_id AND c.linked
 JOIN teaching.class_members m ON m.iss=e.iss AND m.class_id=c.class_id AND m.account_id=e.owner_id
 WHERE e.batch_key IS NULL AND cardinality(e.materials)=0 AND length(e.body)<=100000 AND btrim(e.body)<>''
 AND NOT EXISTS(SELECT FROM teaching.studio_citations r WHERE r.work_id=e.work_id AND r.revision=e.revision)
 AND (e.owner_role='学生端' OR EXISTS(SELECT FROM teaching.course_teachers t
 WHERE t.iss=e.iss AND t.course_id=e.course_id AND t.teacher_id=e.owner_id))`;
const sources=notes+' UNION ALL '+editions;
const reserved=/^(school-note|studio-work):/;
export const liveSource=`(s.data->>'sourceId' !~ '^(school-note|studio-work):' OR EXISTS(
 SELECT FROM (${sources}) src WHERE src.iss=s.iss AND src.owner_id=s.owner AND src.owner_role=a.role
 AND src.id=s.data->>'sourceId' AND src.content=s.data->>'content' AND src.type=s.data->>'sourceType'
 AND src.kind=s.data->>'kind' AND src.course_id::text IS NOT DISTINCT FROM s.data->>'courseId'))`;
export async function ownedSources(client,actor,match){
 if(!['学生端','教师端'].includes(actor.role))throw fail(403,'需要师生账号权限。');
 const {rows}=await client.query(`SELECT id,type,kind,title,content,course_id AS "courseId",course_name AS "courseName"
 FROM (${sources}) src WHERE iss=$1 AND owner_id=$2 AND owner_role=$3 AND (course_id IS NULL OR course_id=ANY($4::int[]))
 AND ($5::text IS NULL OR id=$5) ORDER BY created_at DESC,id LIMIT 50`,
 [actor.iss,actor.sub,actor.role,actor.courseIds,match??null]);
 return rows;
}
export async function validateSource(client,actor,data){
 if(!reserved.test(data.sourceId))return false;
 const [entry]=await ownedSources(client,actor,data.sourceId);
 if(!entry||entry.type!==data.sourceType||entry.kind!==data.kind||entry.content!==data.content||
  (entry.courseId??undefined)!==data.courseId||data.sourceFileNames?.length)throw fail(403,'学习来源已更改或不可用。');
 return true;
}
