import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import type {Pool,PoolClient} from 'pg';
import {snapshot,teachingOperatorGrants} from './db.ts';

// For a quiescent database only. Sequences are not transactional, and a
// read-only snapshot cannot fence writers or other stores such as Redis.
// Hash in PostgreSQL, sort fixed-size hashes there, and stream bounded
// batches. Neither answer text nor queue payloads leave the database.
async function content(client:PoolClient,relation:string){
 const hash=createHash('sha256');
 let count=0;
 await client.query(`DECLARE recovery_rows NO SCROLL CURSOR FOR
  SELECT sha256(convert_to(r::text,'UTF8')) AS digest FROM ONLY ${relation} r ORDER BY 1`);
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

export async function databaseCheckpoint(pool:Pool){
 return snapshot(pool,async client=>{
  await client.query(`SET LOCAL search_path=pg_catalog; SET LOCAL TIME ZONE 'UTC';
   SET LOCAL DateStyle='ISO, YMD'; SET LOCAL IntervalStyle='postgres';
   SET LOCAL extra_float_digits=3; SET LOCAL bytea_output='hex'; SET LOCAL row_security=off`);
  const {rows:catalog}=await client.query<{name:string;relkind:string;invalid:boolean}>(schemaSql);
  if(!catalog.some(r=>r.name==='teaching.migrations'))throw Error('Missing teaching migration ledger');
  if(catalog.some(r=>r.invalid))throw Error('Invalid index or unvalidated constraint in checkpoint');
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
  return {format:1,schema,tables,sequences};
 });
}

export async function verifyCheckpoint(pool:Pool,checkpoint:unknown){
 const actual=await databaseCheckpoint(pool);
 if(!isDeepStrictEqual(actual,checkpoint))throw Error('Teaching checkpoint mismatch. Stop cutover and preserve both databases.');
}
