import type {PoolClient} from 'pg';
import type {Migration} from './db.ts';

// The pilot and released 010 differ only in the partial index. The regression
// fixture reproduces the pilot SQL and checks the full normalized digest.
const pilot='73b10ba1f356fb1c12c94775c6b44d4591e3cc59c590d48d0971cf36addb3242';
const released='c89b6cf4735243e3ab9014eb23a156d52280f8b29bdd9328d522a220bc17b47d';
const bridge='4a84f06064148676e4a92e0591a28933a3a0957ea65c304eafe813edf5bf4b3c';

export function pilotUpgrade(file:Migration,row:Migration,release:Migration[]){
 return file.version===10&&row.version===10&&file.filename==='010_teaching_alerts.sql'&&row.filename===file.filename&&
  file.digest===released&&row.digest===pilot&&release.some(m=>m.version===20&&
   m.filename==='020_alert_history_index.sql'&&m.digest===bridge);
}

// Check the relation, key order, INCLUDE list and predicate. Never drop an
// index on name alone. pg_get_indexdef may omit a visible schema name.
const oldIndex='CREATE INDEX alert_interventions_by_student ON teaching.alert_decisions USING btree '+
 '(course_id, student_id, revision DESC) WHERE (item_id IS NOT NULL)';
const currentIndex='CREATE INDEX alert_chain_by_student ON teaching.alert_decisions USING btree '+
 "(course_id, student_id, revision DESC) INCLUDE (item_id) WHERE (action = ANY (ARRAY['intervene'::text, 'review'::text]))";

export async function checkAlertHistory(client:PoolClient,fromPilot:boolean,converted:boolean){
 const {rows}=await client.query<{definition:string;valid:boolean}>(`
  SELECT pg_get_indexdef(c.oid) AS definition,
   i.indisvalid AND i.indisready AND i.indislive AND i.indrelid='teaching.alert_decisions'::regclass AS valid
  FROM pg_class c LEFT JOIN pg_index i ON i.indexrelid=c.oid
  WHERE c.relnamespace='teaching'::regnamespace
   AND c.relname IN ('alert_interventions_by_student','alert_chain_by_student')`);
 const expected=fromPilot&&!converted?oldIndex:currentIndex;
 if(rows.length!==1||!rows[0].valid||rows[0].definition.replace(' ON alert_decisions ',' ON teaching.alert_decisions ')!==expected)
  throw Error('Unexpected teaching alert index for migration 010');

 // A release verifier need not have access to student alerts or receipts.
 // Check the original 010 column list even when a dropped column still has
 // a catalogue entry. Application access is checked by web readiness.
 const columns=await client.query(`SELECT 1 WHERE
  ARRAY['id','course_id','student_id','teacher_id','revision','action','created_at',
        'evidence','basis','note','watch_until','item_id']::name[] <@ ARRAY(
   SELECT attname FROM pg_attribute WHERE attrelid='teaching.alert_decisions'::regclass
    AND attnum>0 AND NOT attisdropped
  ) AND EXISTS (
   SELECT 1 FROM pg_attribute WHERE attrelid='teaching.receipts'::regclass
    AND attnum>0 AND NOT attisdropped AND attname='alert_decision_id'
  )`);
 if(!columns.rowCount)throw Error('Missing teaching alert columns for migration 010');
 const constraints=await client.query(`SELECT 1 WHERE EXISTS (
  SELECT 1 FROM pg_constraint c
  JOIN pg_attribute src ON src.attrelid=c.conrelid AND c.conkey=ARRAY[src.attnum]
  JOIN pg_attribute dest ON dest.attrelid=c.confrelid AND c.confkey=ARRAY[dest.attnum]
  WHERE c.conrelid='teaching.receipts'::regclass AND c.convalidated AND c.contype='f'
   AND c.confrelid='teaching.alert_decisions'::regclass
   AND src.attname='alert_decision_id' AND dest.attname='id'
   AND c.confdeltype='a' AND c.confupdtype='a'
 ) AND $1::text[] <@ ARRAY(
  SELECT replace(pg_get_constraintdef(oid),'REFERENCES teaching.','REFERENCES ')
  FROM pg_constraint WHERE conrelid='teaching.alert_decisions'::regclass AND convalidated
   AND (contype<>'f' OR confrelid='teaching.interventions'::regclass)
 )`,[[
  'PRIMARY KEY (id)','UNIQUE (item_id)','UNIQUE (course_id, student_id, revision)',
  'FOREIGN KEY (course_id, student_id, item_id) REFERENCES interventions(course_id, student_id, id)',
  "CHECK (((action = 'intervene'::text) = (item_id IS NOT NULL)))",
 ]]);
 if(!constraints.rowCount)throw Error('Unexpected teaching alert constraints for migration 010');
 if(converted){
  const receipt=await client.query('SELECT source_digest,target_version FROM teaching.migration_conversions WHERE source_version=10');
  if(fromPilot?receipt.rowCount!==1||receipt.rows[0].source_digest!==pilot||receipt.rows[0].target_version!==20:receipt.rowCount!==0)
   throw Error('Inconsistent teaching migration conversion 010');
 }
}
