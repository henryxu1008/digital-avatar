import {sharedPool} from './shared-state.mjs';

const fail=(status,message)=>{throw Object.assign(Error(message),{status})};
const clock='floor(extract(epoch FROM clock_timestamp())*1000)::bigint';
const active=`revoked_at IS NULL AND expires_at>${clock}`;
const fields=`ref,name,product AS id,version,max_calls AS "limit",expires_at::float8 AS expires,
 created_at::float8 AS created,revoked_at::float8 AS revoked,suffix,request_id AS "requestId",
 (signing IS NOT NULL)::int AS webhook,
 (SELECT count(*)::int FROM teaching.market_open_events e WHERE e.issuer=g.issuer AND e.ref=g.ref) AS used
 FROM teaching.market_open_grants g WHERE issuer=$1`;

const summary='SELECT '+fields;

// Every operation is issuer-scoped. Critical sections borrow the market's
// current transaction, including the final authorization before settlement.
export function postgresOpen(env){
 const issuer=env.SKILL_SESSION_ISSUER;
 const db=c=>c??sharedPool(env);
 const one=async(c,sql,...args)=>(await db(c).query(sql,[issuer,...args])).rows[0];
 return {
  lookup(ref,key){
   return one(undefined,`SELECT ref,buyer,role,product,version,max_calls,signing,expires_at::float8 AS expires_at
    FROM teaching.market_open_grants WHERE issuer=$1 AND ${ref?'ref':'key_hash'}=$2 AND ${active}`,ref??key);
  },
  async authorized(ref,id,v,buyer,c,role){
   return !!await one(c,`SELECT 1 FROM teaching.market_open_grants WHERE issuer=$1 AND ref=$2
    AND product=$3 AND version=$4 AND buyer=$5 AND ($6::text IS NULL OR role=$6) AND ${active}`,ref,id,v,buyer,role);
  },
  async list(a,c){
   return (await db(c).query(summary+' AND buyer=$2 AND role=$3 ORDER BY created_at DESC,ref',[issuer,a.sub,a.role])).rows;
  },
  receipt(a,requestId,c){
   return one(c,summary+' AND buyer=$2 AND role=$3 AND request_id=$4',a.sub,a.role,requestId);
  },
  async evidence(actor,c){
   // This is the school market API inbox, not the independent campus gateway.
   // Bound the detailed scan before any wallet or task lookup. Never return the
   // caller's input, signing material or wallet values without finance scope.
   const finance=actor.permissions.includes('credits:manage');
   const {rows:[record]}=await c.query(`WITH stamp AS (SELECT statement_timestamp() AS at),
    day AS (SELECT extract(epoch FROM date_trunc('day',at,'UTC'))*1000 AS start FROM stamp), totals AS (
    SELECT (SELECT at FROM stamp) AS "sampledAt",
     (SELECT count(*)::int FROM teaching.market_open_grants WHERE issuer=$1 AND revoked_at IS NULL AND expires_at>(SELECT extract(epoch FROM at)*1000 FROM stamp)) AS active,
     (SELECT count(*)::int FROM teaching.market_open_grants WHERE issuer=$1) AS grants,
     (SELECT count(*)::int FROM teaching.market_open_events,day WHERE issuer=$1 AND created_at>=day.start AND created_at<day.start+86400000) AS today,
     (SELECT count(*)::int FROM teaching.market_open_events WHERE issuer=$1) AS total), recent AS MATERIALIZED (
     SELECT * FROM teaching.market_open_events WHERE issuer=$1 ORDER BY created_at DESC,ref,request_id LIMIT 100
    ), details AS (SELECT g.ref,g.name,g.product,g.version,e.request_id AS trace,e.created_at::float8 AS at,
     e.status AS "deliveryState",e.acknowledged,e.last_seq AS "lastSeq",m.task_id AS task,t.status AS "taskState",
     CASE WHEN $2::boolean AND wc.applied AND wc.posted_key=i.operation_key AND w.usage_units=a.charged_units AND w.delta_units=-a.charged_units
      THEN a.charged_units::float8/10000 END AS points
    FROM recent e JOIN teaching.market_open_grants g ON (g.issuer,g.ref,g.buyer)=(e.issuer,e.ref,e.buyer)
    LEFT JOIN teaching.market_calls m ON m.task_id=CASE WHEN pg_input_is_valid(e.task,'uuid') THEN e.task::uuid END
     AND (m.iss,m.buyer_id,m.buyer_role,m.product_id,m.version,m.access_ref)=(e.issuer,g.buyer,g.role,g.product,g.version,g.ref) AND m.channel='open'
    LEFT JOIN teaching.conversation_tasks t ON t.iss=m.iss AND t.id=m.task_id
    LEFT JOIN teaching.market_accruals a ON $2 AND a.iss=m.iss AND a.task_id=m.task_id
    LEFT JOIN teaching.wallet_intents i ON i.iss=a.iss AND i.attempt=a.attempt AND i.kind='charge' AND i.account_ids=ARRAY[m.buyer_id]
    LEFT JOIN teaching.wallet_confirmations wc ON wc.iss=i.iss AND wc.attempt=i.attempt AND wc.applied AND wc.posted_key=i.operation_key
    LEFT JOIN teaching.wallet_entries w ON w.iss=i.iss AND w.attempt=i.attempt AND w.account_id=m.buyer_id
    ) SELECT to_jsonb(totals) AS summary,coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.at DESC,d.ref,d.trace) FROM details d),'[]'::jsonb) AS events FROM totals`,[issuer,finance]);
   return {summary:record.summary,finance,events:record.events.map(({points,...row})=>finance?{...row,points}:row)};
  },
  async managed(c){
   return (await db(c).query('SELECT buyer,'+fields+' ORDER BY created_at DESC,ref',[issuer])).rows;
  },
  async revokeManaged(a,ref,c,requestId,fingerprint){
   // The gateway holds the same per-grant lock as publication and settlement.
   // Retrying an uncertain HTTP result must not write a second event.
   const {rowCount}=await c.query(`UPDATE teaching.market_open_grants SET revoked_at=${clock},signing=NULL
    WHERE issuer=$1 AND ref=$2 AND revoked_at IS NULL`,[issuer,ref]);
   if(rowCount)await c.query(`INSERT INTO teaching.market_events(iss,request_id,actor,role,digest,action,target_id,revision,state)
    VALUES ($1,$2,$3,$4,$5,'open-admin-revoke',$6,1,'revoked')`,[issuer,requestId,a.sub,a.role,fingerprint,'open:'+ref]);
   return rowCount||!!await one(c,'SELECT 1 FROM teaching.market_open_grants WHERE issuer=$1 AND ref=$2',ref);
  },
  async revoke(a,ref,c){
   const {rowCount}=await db(c).query(`UPDATE teaching.market_open_grants SET revoked_at=coalesce(revoked_at,${clock}),signing=NULL
    WHERE issuer=$1 AND buyer=$2 AND role=$3 AND ref=$4`,[issuer,a.sub,a.role,ref]);
   return rowCount;
  },
  async issue(a,{ref,name,id,v,limit,keyHash,suffix,signing,requestId},c){
   const {rowCount}=await db(c).query(`INSERT INTO teaching.market_open_grants
    (issuer,buyer,role,ref,name,product,version,max_calls,key_hash,suffix,signing,request_id,created_at,expires_at)
    SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,ms,ms+86400000 FROM (SELECT ${clock} AS ms) t
    ON CONFLICT(issuer,buyer,request_id) DO NOTHING`,
    [issuer,a.sub,a.role,ref,name,id,v,limit,keyHash,suffix,signing,requestId]);
   const grant=await one(c,summary+' AND buyer=$2 AND role=$3 AND request_id=$4',a.sub,a.role,requestId);
   return {grant,changes:rowCount};
  },
  usage(ref,c){return one(c,summary+' AND ref=$2',ref)},
  // The market holds the business key and shared revocation fence. Serialize
  // quota on this grant only. The following statement takes a fresh READ
  // COMMITTED snapshot after waiting, so it sees the preceding winner.
  async bind(c,g,{key,fingerprint,marketKey},task){
   const grant=await one(c,`SELECT max_calls FROM teaching.market_open_grants
    WHERE issuer=$1 AND ref=$2 AND buyer=$3 AND role=$4 AND ${active} FOR UPDATE`,g.ref,g.buyer,g.role);
   if(!grant)fail(403,'开放授权或商品已失效。');
   await c.query(`INSERT INTO teaching.market_open_events
    (issuer,buyer,request_id,ref,fingerprint,market_request,created_at)
    SELECT $1,$2,$3,$4,$5,$6,${clock}
    WHERE (SELECT count(*) FROM teaching.market_open_events WHERE issuer=$1 AND ref=$4)<$7::int
    ON CONFLICT DO NOTHING`,[issuer,g.buyer,key,g.ref,fingerprint,marketKey,grant.max_calls]);
   const row=await one(c,`SELECT request_id,ref,fingerprint,market_request,task FROM teaching.market_open_events
    WHERE issuer=$1 AND buyer=$2 AND (request_id=$3 OR market_request=$4)`,g.buyer,key,marketKey);
   if(!row)fail(429,'本次授权的调用次数已用完。');
   if(row.ref!==g.ref||row.request_id!==key||row.fingerprint!==fingerprint||row.market_request!==marketKey)
    fail(409,'调用编号与原请求冲突。');
   if(row.task&&row.task!==task)fail(409,'任务回执冲突。');
   if(!row.task)await c.query(`UPDATE teaching.market_open_events SET task=$4,status='queued'
    WHERE issuer=$1 AND buyer=$2 AND request_id=$3`,[issuer,g.buyer,key,task]);
   return row;
  },
  event(ref,task){
   return one(undefined,`SELECT request_id,acknowledged,last_seq FROM teaching.market_open_events
    WHERE issuer=$1 AND ref=$2 AND task=$3`,ref,task);
  },
  async advance(ref,task,after,seq,status){
   const {rowCount}=await db().query(`UPDATE teaching.market_open_events SET
    acknowledged=greatest(acknowledged,$4),last_seq=greatest(last_seq,$5),
    status=CASE WHEN last_seq<=$5 AND status NOT IN ('completed','revoked','failed') THEN $6 ELSE status END
    WHERE issuer=$1 AND ref=$2 AND task=$3`,[issuer,ref,task,after,seq,status]);
   if(!rowCount)fail(409,'任务回执冲突。');
  }
 };
}

// Caller owns a fixed read-only SQLite snapshot and a single PostgreSQL
// transaction for the entire migration. Never overwrite a newer revocation,
// checkpoint or withdrawal on a retry. Compare every field, including NULL.
export async function importMarketOpen(client,db,issuer){
 if(!issuer)throw Error('Missing market issuer');
 const copy=async(table,keys)=>{
  if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table))return 0;
  const rows=db.prepare('SELECT * FROM '+table+' WHERE issuer=?').iterate(issuer);
  const records=`SELECT * FROM jsonb_populate_recordset(NULL::teaching.${table},$1::jsonb)`;
  let count=0,page=[];
  async function insert(){
   const input=[JSON.stringify(page)];
   await client.query(`INSERT INTO teaching.${table} ${records} ON CONFLICT DO NOTHING`,input);
   // Match only this page by the destination primary key. Returning a
   // constant also keeps grants and signing material out of any diagnostic.
   const diff=await client.query(`SELECT 1 FROM (${records}) src
    LEFT JOIN teaching.${table} dst USING (issuer,${keys})
    WHERE ROW(src.*) IS DISTINCT FROM ROW(dst.*) LIMIT 1`,input);
   if(diff.rowCount)throw Error('Market migration conflicts with '+table);
   count+=page.length;
   page=[];
  }
  for(const row of rows){
   page.push(row);
   if(page.length===500)await insert();
  }
  if(page.length)await insert();
  return count;
 };
 return {grants:await copy('market_open_grants','ref'),events:await copy('market_open_events','buyer,request_id'),
  copies:await copy('market_publication_copies','target,product')};
}
