import {randomUUID} from 'node:crypto';

// Synthetic stores only. Use the same non-owner runtime for both browser
// and load exercises. The owner is retained by the launcher for fixtures.
export async function pilotRuntime(pool,connectionString){
 const runtime=new URL(connectionString);
 runtime.username='campus_runtime';runtime.password=randomUUID();
 await pool.query(`CREATE ROLE campus_runtime LOGIN PASSWORD '${runtime.password}';
  GRANT USAGE ON SCHEMA teaching,pilot TO campus_runtime;
  GRANT SELECT ON pilot.binding TO campus_runtime;
  GRANT SELECT ON ALL TABLES IN SCHEMA teaching TO campus_runtime;
  REVOKE SELECT ON teaching.school_audit,teaching.model_duties,teaching.model_orders,teaching.school_feed,
   teaching.school_holds,teaching.school_sync_policy FROM campus_runtime;
  GRANT SELECT(iss,target,active) ON teaching.school_holds TO campus_runtime;
  GRANT SELECT(iss,verified_at,max_age_seconds,instance_started,database_oid,relation_oid)
   ON teaching.school_sync_policy TO campus_runtime;
  GRANT UPDATE(revision) ON teaching.schools TO campus_runtime;
  GRANT UPDATE(course_id) ON teaching.courses TO campus_runtime;
  GRANT INSERT,DELETE ON teaching.school_sessions TO campus_runtime;
  GRANT INSERT,UPDATE ON teaching.assignments,teaching.works,teaching.batches,teaching.receipts,teaching.events,
   teaching.assignment_review_requests,teaching.question_disclosures,teaching.studio_provider_calls,
   teaching.ai_denials,teaching.ai_settlements,teaching.experiment_rewards,teaching.discussions,
   teaching.chat_receipts TO campus_runtime`);
 return runtime.href;
}
