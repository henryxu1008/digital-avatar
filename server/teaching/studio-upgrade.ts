import type {Pool,PoolClient} from 'pg';
import type {Migration} from './db.ts';

// Studio and teaching independently shipped a 020. As with pilot 010, keep
// the installed row (including its date), and record the actual conversion.
const original='71dc417152847d63b88639482b5f9655583390d5cc3a42bb49bed093d0b0301e';
const alerts='4a84f06064148676e4a92e0591a28933a3a0957ea65c304eafe813edf5bf4b3c';
const phases='030_studio_document_phases.sql';
const documents='029_studio_documents.sql';
const repairs='033_studio_lesson_repair.sql';
export function alternateStudio(row:Migration|undefined){
 return row?.version===20&&row.filename==='020_studio_documents.sql'&&row.digest===original;
}
export function studioUpgrade(file:Migration,row:Migration,release:Migration[]){
 return alternateStudio(row)&&file.version===20&&file.filename==='020_alert_history_index.sql'&&file.digest===alerts&&
  release.some(m=>m.filename===phases&&m.digest==='213a1e3d1a67cc76f2bff7d34f7214375a472a634ed333913cdc9a2ddae50fe6');
}

// PostgreSQL may omit the schema for a visible table. A valid name alone does
// not establish uniqueness, column order, predicate or the relation guarded.
const index='CREATE UNIQUE INDEX studio_provider_calls_single_phase ON teaching.studio_provider_calls USING btree (invocation_id, phase) WHERE ';
const predicate="(phase <> 'continuation'::text)";
const kinds="(kind = ANY (ARRAY['自测题'::text, '记忆闪卡'::text, '思维导图'::text, '课件PPT'::text]))";
const channelDefinition=(kindList:string)=>"CHECK ((((channel = 'studio'::text) AND "+kindList+" AND (course_id IS NOT NULL) AND (model_id IS NOT NULL) AND (revision IS NOT NULL)) OR ((channel <> 'studio'::text) AND (kind = channel))))";
const channelKinds=channelDefinition(kinds);
const cardKinds="(kind = ANY (ARRAY['自测题'::text, '记忆闪卡'::text, '思维导图'::text, '课件PPT'::text, '知识信息图'::text, '知识卡片与学习笔记'::text]))";
const cardChannelKinds=channelDefinition(cardKinds);
const cardMigration='077_studio_card_decks.sql';
const rules="(phase = 'generation'::text) OR ((kind = ANY (ARRAY['自测题'::text, '记忆闪卡'::text])) AND (phase = ANY (ARRAY['repair'::text, 'review'::text]))) OR ((kind = ANY (ARRAY['思维导图'::text, '课件PPT'::text])) AND (phase = 'continuation'::text))";
const repairRule=" OR ((kind = '课件PPT'::text) AND (phase = 'repair'::text))";
async function guards(db:Pool|PoolClient,variant:'original'|'029'|'current',layered=false){
 const legacy=variant==='original',current=variant==='current';
 const definition="CHECK (("+(current?"(channel <> 'studio'::text) OR ":'')+rules;
 // Compare the installed release and the physical phase constraint in the
 // same snapshot. 030–032 can still run ordinary documents after a restore.
 const result=await db.query(`SELECT 1 FROM pg_constraint c
  LEFT JOIN teaching.migrations m ON m.version=33
  WHERE c.conrelid=to_regclass('teaching.studio_provider_calls') AND c.contype='c' AND c.convalidated
   AND c.conname=$1 AND pg_get_constraintdef(c.oid)=CASE WHEN EXISTS
     (SELECT 1 FROM teaching.migrations WHERE version=77 AND filename=$12) THEN $13 ELSE $2 END
   AND (NOT EXISTS (SELECT 1 FROM teaching.migrations WHERE version=77) OR EXISTS
      (SELECT 1 FROM teaching.migrations WHERE version=77 AND filename=$12))
   AND EXISTS (SELECT 1 FROM teaching.migrations WHERE filename=$3)
   AND (NOT $4 OR EXISTS (SELECT 1 FROM teaching.migrations WHERE filename=$5 AND version=30))
   AND (m.version IS NULL OR m.filename=$9) AND (NOT $10 OR m.version IS NOT NULL)
   AND ($6 OR (EXISTS (
     SELECT 1 FROM pg_constraint p WHERE p.conrelid=c.conrelid AND p.contype='c' AND p.convalidated
      AND p.conname='studio_provider_calls_document_phase_check'
      AND pg_get_constraintdef(p.oid)=CASE WHEN m.version IS NULL THEN $7 ELSE $11 END
    ) AND EXISTS (
     SELECT 1 FROM pg_index i WHERE i.indrelid=c.conrelid AND i.indisvalid AND i.indisready AND i.indislive
      AND i.indexrelid=to_regclass('teaching.studio_provider_calls_single_phase')
      AND replace(pg_get_indexdef(i.indexrelid),' ON studio_provider_calls ',' ON teaching.studio_provider_calls ')=$8
    )))`,[
  legacy?'studio_provider_calls_document_kind_check':'studio_provider_calls_channel_kind_check',
  legacy?'CHECK ('+kinds+')':channelKinds,
  legacy?'020_studio_documents.sql':documents,current,phases,variant==='029',
  definition+'))',
  index+(current?"((channel = 'studio'::text) AND "+predicate+")":predicate),
  repairs,layered,definition+repairRule+'))',cardMigration,cardChannelKinds
 ]);
 return result.rowCount===1;
}

// Run after the physical probe: 019 and standalone Studio 020 have no
// conversion table. Both a missing receipt and a spurious one block dispatch.
async function conversionReady(db:Pool|PoolClient){
 const result=await db.query(`SELECT 1 FROM teaching.migrations m
  LEFT JOIN teaching.migration_conversions r ON r.source_version=m.version
  WHERE m.version=20 AND (
   (m.filename='020_alert_history_index.sql' AND m.digest=$1 AND r.source_version IS NULL)
   OR (m.filename='020_studio_documents.sql' AND m.digest=$2 AND r.source_digest=$2 AND r.target_version=30)
  )`,[alerts,original]);
 return result.rowCount===1;
}

// A pool may reconnect to a restored database. Never cache a positive result.
export async function studioDocumentsReady(db:Pool|PoolClient,layered=false){
 return await guards(db,'current',layered)&&await conversionReady(db);
}
export async function studioCardDecksReady(db:Pool|PoolClient){
 return !!(await db.query("SELECT 1 FROM teaching.migrations WHERE version=77 AND filename=$1",[cardMigration])).rowCount&&
  await studioDocumentsReady(db);
}
export async function checkStudioHistory(client:PoolClient,history:Migration[]){
 const row=history.find(m=>m.version===20),alternate=alternateStudio(row);
 const current=history.some(m=>m.filename===phases);
 const variant=current?'current':history.some(m=>m.filename===documents)?'029':alternate?'original':null;
 if(variant&&!await guards(client,variant))throw Error('Studio document ledger does not match the installed teaching release');
 if(current&&!await conversionReady(client))throw Error('Inconsistent teaching migration conversion 020');
}

// Only called inside migrate's locked transaction. 021 temporarily excludes
// documents. Stage their complete old rows until 029, without manufacturing
// supplier evidence, reservations or wallet settlements.
export async function prepareStudioUpgrade(client:PoolClient,alertsSql:string){
 await client.query('LOCK TABLE teaching.studio_provider_calls IN ACCESS EXCLUSIVE MODE');
 if(!await guards(client,'original'))throw Error('Unexpected Studio schema for migration 020');
 await client.query(alertsSql);
 await client.query(`CREATE TEMP TABLE studio_020 ON COMMIT DROP AS
  WITH docs AS (DELETE FROM teaching.studio_provider_calls WHERE kind IN ('思维导图','课件PPT') RETURNING *)
  SELECT * FROM docs;
  DROP INDEX teaching.studio_provider_calls_single_phase;
  ALTER TABLE teaching.studio_provider_calls RENAME CONSTRAINT studio_provider_calls_document_kind_check TO studio_provider_calls_kind_check;
  ALTER TABLE teaching.studio_provider_calls RENAME CONSTRAINT studio_provider_calls_document_phase_check TO studio_provider_calls_phase_check;
  ALTER TABLE teaching.studio_provider_calls ADD CONSTRAINT studio_provider_calls_invocation_id_phase_key UNIQUE (invocation_id,phase)`);
}
export async function finishStudioUpgrade(client:PoolClient){
 await client.query(`INSERT INTO teaching.studio_provider_calls
  (call_id,invocation_id,iss,batch_key,course_id,model_id,revision,kind,step,phase,provider,model,started_at,
   responded_at,http_status,outcome,input_tokens,output_tokens,cached_tokens,reasoning_tokens,pricing,price_version,
   cost_nano_usd,issues,receipt_confirmed,ordinal)
  SELECT d.*,row_number() OVER (PARTITION BY invocation_id,phase ORDER BY started_at,call_id)
    + CASE WHEN phase='continuation' THEN 1 ELSE 0 END FROM pg_temp.studio_020 d`);
 const lost=await client.query(`SELECT 1 FROM pg_temp.studio_020 d LEFT JOIN teaching.studio_provider_calls c USING(call_id)
  WHERE c.call_id IS NULL OR NOT (to_jsonb(c) @> to_jsonb(d)) LIMIT 1`);
 if(lost.rowCount)throw Error('Incomplete Studio 020 receipt conversion');
 await client.query('INSERT INTO teaching.migration_conversions(source_version,source_digest,target_version) VALUES (20,$1,30)',[original]);
}
