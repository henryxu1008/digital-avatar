import type {PoolClient} from 'pg';
import {z} from 'zod';
import type {Principal} from './market-policy.ts';
import {fail} from './context.ts';

export const businessQuery=z.strictObject({action:z.literal('ops-business'),
 start:z.iso.datetime().optional(),end:z.iso.datetime().optional(),productId:z.string().min(1).max(160).optional(),
 detail:z.enum(['访问','使用人数','对话','收益','咨询']).optional(),page:z.int().min(1).max(1000000)});
type Query=z.infer<typeof businessQuery>;

// Every metric uses the same product ownership, interval and version. A
// subsequent edit or withdrawal must never move earnings to another seller.
export async function business(c:PoolClient,a:Principal,q:Query){
 if(a.role!=='教师端'&&a.role!=='学生端')fail(403,'缺少商品经营权限。');
 if(q.start&&q.end&&Date.parse(q.start)>=Date.parse(q.end))fail(400,'统计日期无效。');
 const scope=`WITH owned AS (
  SELECT p.id,p.state,v.name,p.version FROM teaching.market_products p JOIN teaching.market_versions v
   ON v.iss=p.iss AND v.product_id=p.id AND v.version=p.version
  WHERE p.iss=$1 AND p.owner_id=$2 AND p.owner_role=$3 AND (p.state IN ('live','withdrawn') OR
   EXISTS(SELECT FROM teaching.market_calls x WHERE x.iss=p.iss AND x.product_id=p.id))
 ), products AS (SELECT * FROM owned WHERE ($4::text IS NULL OR id=$4)),
 events AS (
  SELECT '访问' AS kind,x.product_id,x.version,x.created_at,x.visit_id AS id,x.source,NULL::text AS customer,0::bigint AS units
   FROM teaching.market_visits x JOIN products p ON p.id=x.product_id WHERE x.iss=$1
  UNION ALL
  SELECT '咨询',x.product_id,x.version,x.created_at,x.id,CASE WHEN x.status='closed' AND x.form->>'completed'='true' THEN 'completed' ELSE x.status END,NULL,0
   FROM teaching.market_cases x JOIN products p ON p.id=x.product_id WHERE x.iss=$1 AND x.kind='lead'
  UNION ALL
  SELECT '对话',x.product_id,x.version,x.created_at,x.task_id,x.channel,jsonb_build_array(x.buyer_role,x.buyer_id)::text,m.author_units
   FROM teaching.market_calls x JOIN products p ON p.id=x.product_id
   JOIN teaching.conversation_tasks t ON t.id=x.task_id AND t.status='completed'
   LEFT JOIN teaching.market_accruals m ON m.iss=x.iss AND m.task_id=x.task_id AND m.owner_id=$2 WHERE x.iss=$1
 ), period AS (SELECT * FROM events WHERE created_at>=coalesce($5::timestamptz,'-infinity') AND created_at<coalesce($6::timestamptz,'infinity'))`;
 const params=[a.iss,a.sub,a.role,q.productId??null,q.start??null,q.end??null];
 if(q.detail){
  const page=`SELECT count(*)::int AS total,coalesce((SELECT jsonb_agg(d) FROM (SELECT * FROM ordered ORDER BY pos OFFSET $7 LIMIT 10) d),'[]') AS rows FROM ordered`;
  if(q.detail==='使用人数')return (await c.query(scope+`,ordered AS (
   SELECT row_number() OVER(ORDER BY count(*) DESC,customer)-1 AS id,row_number() OVER(ORDER BY count(*) DESC,customer) AS pos,
    count(*)::int AS count FROM period WHERE kind='对话' GROUP BY customer) `+page,[...params,(q.page-1)*10])).rows[0];
  return (await c.query(scope+`,ordered AS (
   SELECT row_number() OVER(ORDER BY e.created_at DESC,e.id) AS pos,e.id,e.product_id AS product,
    floor(extract(epoch from e.created_at)*1000) AS time,v.name||' · v'||e.version AS name,
    e.source,CASE e.source WHEN 'open' THEN '待跟进' WHEN 'following' THEN '跟进中' WHEN 'completed' THEN '已完成' ELSE '已关闭' END AS status,
    e.units::numeric/10000 AS share FROM period e JOIN teaching.market_versions v ON v.iss=$1 AND v.product_id=e.product_id AND v.version=e.version
    WHERE e.kind=$8 AND ($9::boolean=false OR e.units>0)) `+page,
   [...params,(q.page-1)*10,q.detail==='收益'?'对话':q.detail,q.detail==='收益'])).rows[0];
 }
 const {rows:[result]}=await c.query(scope+`, metrics AS (
   SELECT p.id, count(*) FILTER(WHERE kind='访问') AS visits,count(*) FILTER(WHERE kind='访问' AND source='分享链接') AS shared,
    count(*) FILTER(WHERE kind='咨询') AS leads,count(*) FILTER(WHERE kind='对话') AS calls,
    count(DISTINCT customer) AS users,coalesce(sum(units),0)::numeric/10000 AS revenue
   FROM products p LEFT JOIN period e ON e.product_id=p.id GROUP BY GROUPING SETS ((p.id),()))
 SELECT (SELECT jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY id) FROM owned) AS options,
  (SELECT to_jsonb(m)-'id' FROM metrics m WHERE m.id IS NULL) AS totals,
  (SELECT jsonb_agg(t.item) FROM (SELECT to_jsonb(m)-'id'||jsonb_build_object('product',jsonb_build_object(
   'id',p.id,'name',p.name,'status',CASE p.state WHEN 'live' THEN '已发布' ELSE '已下架' END)) AS item
    FROM metrics m JOIN products p ON m.id=p.id ORDER BY p.id OFFSET $7 LIMIT 20) t) AS rows`,[...params,(q.page-1)*20]);
 return {options:result.options??[],rows:result.rows??[],totals:result.totals};
}
