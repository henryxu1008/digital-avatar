import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import type {Pool,PoolClient} from 'pg';
import {migrate,snapshot,teachingOperatorGrants,verifyStudioLedger} from './db.ts';

export async function upgradeTeachingStore(pool:Pool,env:NodeJS.ProcessEnv){
 await migrate(pool);
 if(env.STUDIO_BATCH_ENABLED==='true'){
  const {migrateStudio}=await import('./studio-batch.ts');
  await migrateStudio(pool);
 }
}

// For a quiescent database only. Sequences are not transactional, and a
// read-only snapshot cannot fence writers or other stores such as Redis.
// Hash in PostgreSQL, sort fixed-size hashes there, and stream bounded
// batches. Neither answer text nor queue payloads leave the database.
async function content(client:PoolClient,relation:string,row='r',filter=''){
 const hash=createHash('sha256');
 let count=0;
 await client.query(`DECLARE recovery_rows NO SCROLL CURSOR FOR
  SELECT sha256(convert_to(${row}::text,'UTF8')) AS digest FROM ONLY ${relation} r ${filter} ORDER BY 1`);
 for(;;){
  const {rows}=await client.query<{digest:Buffer}>('FETCH FORWARD 2048 FROM recovery_rows');
  for(const row of rows)hash.update(row.digest);
  count+=rows.length;
  if(rows.length<2048)break;
 }
 await client.query('CLOSE recovery_rows');
 return {relation,count,digest:hash.digest('hex')};
}

// Catalog OIDs change on restore. Use PostgreSQL's own pretty deparser so
// flattened AND expressions from restored views/triggers compare equally.
const schemaSql=`
 WITH relations AS (
  SELECT c.oid,format('%I.%I',n.nspname,c.relname) AS name,c.relkind,c.relpersistence,c.relrowsecurity,c.relforcerowsecurity
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
   AND c.relkind IN ('r','p','m','S','v')
 )
 SELECT name,relkind,relpersistence,relrowsecurity,relforcerowsecurity,
  ARRAY(SELECT json_build_array(a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,
    a.attidentity,a.attgenerated,pg_get_expr(d.adbin,d.adrelid))::text
   FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
   WHERE a.attrelid=r.oid AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attnum) AS columns,
  ARRAY(SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid=r.oid ORDER BY pg_get_constraintdef(oid) COLLATE "C") AS constraints,
  ARRAY(SELECT pg_get_indexdef(indexrelid) FROM pg_index WHERE indrelid=r.oid ORDER BY pg_get_indexdef(indexrelid) COLLATE "C") AS indexes,
  ARRAY(SELECT json_build_array(tgenabled,pg_get_triggerdef(oid,true))::text FROM pg_trigger WHERE tgrelid=r.oid AND NOT tgisinternal
   ORDER BY tgname COLLATE "C") AS triggers,
  CASE WHEN relkind IN ('v','m') THEN pg_get_viewdef(r.oid,true) END AS view_definition,
  (SELECT json_build_array(format_type(s.seqtypid,NULL),to_jsonb(s)-'seqrelid'-'seqtypid')::text
   FROM pg_sequence s WHERE seqrelid=r.oid) AS sequence_definition,
  EXISTS (SELECT 1 FROM pg_index WHERE indrelid=r.oid AND NOT (indisvalid AND indisready AND indislive))
   OR EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid=r.oid AND NOT convalidated) AS invalid
 FROM relations r ORDER BY name COLLATE "C"`;

// Restore changes catalog OIDs, object creation order and ACL array order.
// Compare effective default ACLs and grant edges by stable object/role name.
// Cluster logins and role membership are deliberately not copied by pg_dump.
const permissionsSql=(includeUnprivilegedColumns=false)=>`
 WITH namespaces AS (SELECT * FROM pg_namespace WHERE nspname IN ('teaching','pilot')),
 objects(name,owner_id,permissions) AS (
  SELECT format('schema %I',nspname),nspowner,coalesce(nspacl,acldefault('n',nspowner)) FROM namespaces
  UNION ALL
  SELECT format('relation %I.%I',nspname,relname),relowner,
   coalesce(relacl,acldefault((CASE WHEN relkind='S' THEN 's' ELSE 'r' END)::"char",relowner))
   FROM pg_class JOIN namespaces ON relnamespace=namespaces.oid WHERE relkind IN ('r','p','m','v','S')
  UNION ALL
  SELECT format('column %I.%I.%I',nspname,relname,attname),relowner,attacl
   FROM pg_class c JOIN namespaces ON relnamespace=namespaces.oid JOIN pg_attribute a ON a.attrelid=c.oid
   WHERE attnum>0 AND NOT attisdropped ${includeUnprivilegedColumns?'':'AND cardinality(attacl)>0'}
  UNION ALL
  SELECT 'routine '||p.oid::regprocedure::text,proowner,coalesce(proacl,acldefault('f',proowner))
   FROM pg_proc p JOIN namespaces ON pronamespace=namespaces.oid
  UNION ALL
  SELECT format('defaults %s %s',coalesce(nspname::text,'*'),defaclobjtype),defaclrole,defaclacl
   FROM pg_default_acl LEFT JOIN namespaces ON defaclnamespace=namespaces.oid
   WHERE defaclnamespace=0 OR nspname IS NOT NULL
 )
 SELECT json_build_array(name,pg_get_userbyid(owner_id),pg_get_userbyid(a.grantor),
    CASE WHEN a.grantee=0 THEN NULL ELSE pg_get_userbyid(a.grantee) END,
    a.privilege_type,a.is_grantable)::text COLLATE "C" AS entry
 FROM objects LEFT JOIN LATERAL aclexplode(permissions) a ON true ORDER BY entry`;
export const accessSql=permissionsSql();

const canonical=`SET LOCAL search_path=pg_catalog; SET LOCAL TIME ZONE 'UTC';
   SET LOCAL DateStyle='ISO, YMD'; SET LOCAL IntervalStyle='postgres';
   SET LOCAL extra_float_digits=3; SET LOCAL bytea_output='hex'; SET LOCAL row_security=off`;
export async function databaseCheckpoint(pool:Pool){
 return snapshot(pool,async client=>{
  await client.query(canonical);
  const {rows:catalog}=await client.query<{name:string;relkind:string;invalid:boolean}>(schemaSql);
  if(!catalog.some(r=>r.name==='teaching.migrations'))throw Error('Missing teaching migration ledger');
  if(catalog.some(r=>r.invalid))throw Error('Invalid index or unvalidated constraint in checkpoint');
  await verifyStudioLedger(client);
  const grants=await teachingOperatorGrants(client);
  const tables=[],sequences=[];
  for(const {name,relkind} of catalog){
   // All identifiers come from PostgreSQL format('%I.%I'), never a checkpoint file.
   if(relkind==='S'){
    const {rows:[state]}=await client.query<{value:string;called:boolean}>(
     'SELECT last_value::text AS value,is_called AS called FROM '+name);
    sequences.push({relation:name,...state});
   }else if(relkind!=='v')tables.push(await content(client,name));
  }
  const {rows:routines}=await client.query(`SELECT pg_get_functiondef(p.oid) AS definition FROM pg_proc p
   JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND p.prokind IN ('f','p')
   ORDER BY pg_get_functiondef(p.oid) COLLATE "C"`);
  // Retain the pre-024 digest for old releases without privileged routines.
  const schema=createHash('sha256').update(JSON.stringify(grants.length?[catalog,routines,grants]:[catalog,routines])).digest('hex');
  const {rows:access}=await client.query(accessSql);
  return {format:1,schema,tables,sequences,access:createHash('sha256').update(JSON.stringify(access)).digest('hex')};
 });
}

export async function verifyCheckpoint(pool:Pool,checkpoint:unknown,{requireAccess=false}={}){
 const actual=await databaseCheckpoint(pool);
 // Old, independently retained format-1 manifests predate the ACL digest.
 // Preserve their original verification scope, never qualify them for a drill.
 const {access,...legacy}=actual;
 const historical=!requireAccess&&checkpoint&&typeof checkpoint==='object'&&!('access' in checkpoint);
 if(!isDeepStrictEqual(historical?legacy:actual,checkpoint))
  throw Error('Teaching checkpoint mismatch. Stop cutover and preserve both databases.');
}

type Checkpoint=Awaited<ReturnType<typeof databaseCheckpoint>>;
type Relation={name:string;columns:{field:string;type:string}[]};
async function migrationShape(c:PoolClient){
 const {rows:[{version}]}=await c.query<{version:number}>('SELECT max(version) AS version FROM teaching.migrations');
 if(!Number.isSafeInteger(version)||version<1)throw Error('Missing source version');
 const {rows}=await c.query<Relation>(`SELECT format('%I.%I',n.nspname,c.relname) AS name,
  ARRAY(SELECT json_build_object('field',quote_ident(a.attname),'type',format_type(a.atttypid,a.atttypmod))
   FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attnum) AS columns
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname !~ '^pg_' AND n.nspname<>'information_schema' AND c.relkind IN ('r','p','m')
  ORDER BY 1`);
 // Include columns without grants so a newly introduced grant on an old
 // column cannot hide among grants on genuinely new schema objects.
 const {rows:access}=await c.query<{entry:string}>(permissionsSql(true));
 return {version,relations:new Map(rows.map(r=>[r.name,r])),access};
}

// Only capture the column list from the verified, isolated rollback store.
// Never execute identifiers from a saved manifest or supplied JSON.
export async function migrationSource(pool:Pool){
 return snapshot(pool,async c=>{
  await c.query(canonical);
  return migrationShape(c);
 });
}

// Two valid checkpoints do not prove that an upgrade preserved old rows.
// Compare every old field even on tables that gained columns. The existing
// ordered migration ledger alone may grow, strictly above the source release.
export async function verifyMigrationProjection(pool:Pool,source:Awaited<ReturnType<typeof migrationSource>>,
 before:Checkpoint,after:Checkpoint){
 return snapshot(pool,async c=>{
  await c.query(canonical);
  const {version:to,relations,access}=await migrationShape(c),from=source.version;
  if(from>to||before.tables.length!==source.relations.size)throw Error('Invalid migration baseline');
  const names=new Set(source.access.map(({entry})=>JSON.parse(entry)[0]));
  if(!isDeepStrictEqual(source.access,access.filter(({entry})=>names.has(JSON.parse(entry)[0]))))
   throw Error('Upgrade changed source permissions');
  const tables=new Map(after.tables.map(t=>[t.relation,t]));
  const sequences=new Map(after.sequences.map(t=>[t.relation,t]));
  for(const old of before.sequences){
   if(!isDeepStrictEqual(old,sequences.get(old.relation)))throw Error('Upgrade changed a sequence');
  }
  let rows=0;
  for(const old of before.tables){
   const previous=source.relations.get(old.relation),current=relations.get(old.relation);
   if(!previous||!current)throw Error('Upgrade lost a source table');
   let observed=tables.get(current.name);
   const ledger=current.name==='teaching.migrations';
   if(ledger||!isDeepStrictEqual(previous.columns,current.columns)){
    const selected=previous.columns.map(col=>{
     const field=current.columns.find(a=>a.field===col.field&&a.type===col.type);
     if(!field)throw Error('Upgrade lost or changed a source column');
     return 'r.'+field.field;
    });
    if(!Number.isSafeInteger(from))throw Error('Invalid migration cutoff');
    observed=await content(c,current.name,'ROW('+selected.join(',')+')',ledger?'WHERE r.version<='+from:'');
   }
   if(!isDeepStrictEqual(old,observed))throw Error('Upgrade changed source rows');
   rows+=old.count;
  }
  const projectionDigest=createHash('sha256').update(JSON.stringify([from,before.tables,before.sequences,before.access])).digest('hex');
  return {from,to,tables:before.tables.length,rows,sequences:before.sequences.length,projectionDigest};
 });
}
