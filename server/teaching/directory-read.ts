import type {Pool} from 'pg';
import type {SchoolDirectoryPage} from '../../shared/teaching-api.ts';
import {inTransaction,lockDirectoryReader} from './db.ts';
import {fail,type Actor} from './context.ts';

type Query={page:number;pageSize:number;q?:string;role?:string;enabled?:'true'|'false';permission?:string;revision?:number};

// Only current school entries, never historical foreign-key targets. A page,
// its totals and the grant counts all describe one authorized roster revision.
export function schoolDirectoryPage(pool:Pool,actor:Actor,query:Query):Promise<SchoolDirectoryPage>{
 return inTransaction(pool,async client=>{
  const revision=await lockDirectoryReader(client,actor);
  if(query.revision!==undefined&&query.revision!==revision)fail(409,'学校目录已更新，请刷新后重新查阅。');
  const {page,pageSize,role,q,enabled,permission}=query;
  const {rows:[data]}=await client.query(`
   WITH directory AS (
    SELECT a.id,a.name,a.role,a.enabled,
      CASE WHEN a.role='管理端' AND a.enabled AND i.active AND NOT EXISTS(
       SELECT FROM teaching.school_holds h WHERE h.iss=a.iss AND h.active AND h.target=a.id
      ) THEN i.permissions ELSE '{}'::text[] END AS permissions
    FROM teaching.accounts a LEFT JOIN teaching.school_identities i ON i.iss=a.iss AND i.account_id=a.id
    WHERE a.iss=$1 AND a.directory_current
   ), matches AS (
    SELECT * FROM directory WHERE ($2::text IS NULL OR role=$2 OR ($2='师生' AND role IN ('学生端','教师端')))
     AND ($3='' OR strpos(lower(id||' '||name),lower($3))>0)
     AND ($4::boolean IS NULL OR enabled=$4)
     AND ($5::text IS NULL OR $5=ANY(permissions))
   ), totals AS (
    SELECT count(*) FILTER(WHERE role='教师端')::int teachers,
     count(*) FILTER(WHERE role='学生端')::int students,
     count(*) FILTER(WHERE role='管理端')::int admins,
     count(*) FILTER(WHERE cardinality(permissions)>0)::int AS "activeAdmins",
     (SELECT count(*)::int FROM teaching.classes WHERE iss=$1 AND directory_current) AS classes
    FROM directory
   ), grants AS (
    SELECT permission,count(*)::int AS count FROM directory CROSS JOIN LATERAL unnest(permissions) p(permission)
    GROUP BY permission
   ), bounds AS (
    SELECT count(*)::int total,least($6::int,greatest(0,(count(*)::int-1)/$7::int)) AS offset_rows FROM matches
   )
   SELECT total,offset_rows+1 AS page,(SELECT row_to_json(t) FROM totals t) AS counts,
    coalesce((SELECT json_agg(g ORDER BY permission) FROM grants g),'[]'::json) AS grants,
    coalesce((SELECT json_agg(m ORDER BY id) FROM (
     SELECT id,name,role,enabled,permissions FROM matches ORDER BY id LIMIT $7 OFFSET offset_rows*$7
    ) m),'[]'::json) AS items FROM bounds`,
   [actor.iss,role??null,q??'',enabled??null,permission??null,page-1,pageSize]);
  return {...data,school:actor.iss,revision,pageSize};
 });
}
