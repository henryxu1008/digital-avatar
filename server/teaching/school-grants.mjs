import {sharedInsert,sharedDelete,sharedUpdate} from '../shared-access.mjs';
import {escapeIdentifier} from 'pg';
import {readAccess,publicBinding} from './school-operator.ts';

// Use the very same object list to render DBA grants and to compare the
// PostgreSQL ACL edges read by the recovery checker. No wildcard grants on a
// schema. Installing another module must never implicitly widen these roles.
const routines={
 emergency:['control_school(text,text,boolean,text,text)'],
 approval:['model_approval(text,text,text,text,integer,uuid)'],
 duty:['model_request(text,text,text,bigint,bigint)','model_result(text,uuid)'],
 worker:['model_permit(uuid)']
};
export const schoolDuties=['web','directory','policy','budget',...Object.keys(readAccess),'verify',...Object.keys(routines)];
export const operatorDuty=key=>key==='verify'?'archive':key;

export function schoolGrants(key,login){
 const duty=operatorDuty(key);
 if(!schoolDuties.includes(key))throw Error('Unknown duty');
 const sql=[],entries=[];
 const grant=(operation,table,columns,kind='relation')=>{
  const subset=columns&&!columns.includes('*');
  const clause=kind==='routine'?'FUNCTION ':kind==='schema'?'SCHEMA ':'';
  const suffix=subset?'('+columns.join(',')+')':'';
  sql.push('GRANT '+operation+suffix+' ON '+clause+table+' TO '+escapeIdentifier(login)+';');
  // The recovery ledger uses PostgreSQL format('%I') for column names.
  // "time" is the only quoted identifier in this fixed column inventory.
  if(subset)for(const column of columns)entries.push(['column '+table+'.'+(column==='time'?escapeIdentifier(column):column),operation]);
  else if(table!=='pg_catalog.pg_control_system()')entries.push([kind+' '+table,operation]);
 };
 const tables=(actions,...names)=>{
  for(const name of names)for(const action of actions.split(','))grant(action,'teaching.'+name);
 };
 for(const schema of ['teaching','pilot'])grant('USAGE',schema,null,'schema');
 for(const [table,columns] of Object.entries(readAccess[duty]??publicBinding))
  grant('SELECT',table,columns);
 if(duty==='web'||duty==='worker'){
  grant('SELECT','pilot.binding',['tag']);
  grant('UPDATE','teaching.schools',['revision']);
 }
 if(duty==='web'){
  grant('SELECT','teaching.school_holds',['iss','target','active']);
  grant('SELECT','teaching.school_sync_policy',readAccess.monitor['teaching.school_sync_policy']);
  grant('UPDATE','teaching.courses',['course_id']);
  tables('SELECT,INSERT','school_execution_requests');
  grant('UPDATE','teaching.school_execution_requests',['task_id','receipt','retryable']);
  tables('SELECT,INSERT','capability_versions','open_projects','open_runs','open_receipts');
  grant('UPDATE','teaching.open_runs',['revision','result','status','reviews','updated_at']);
  tables('SELECT','roster_candidates','roster_observations');
  tables('SELECT,INSERT','roster_proposals','roster_reviews','roster_proposal_receipts');
  // Only append class publication versions; private draft edits touch three fields.
  tables('SELECT,INSERT','flashcard_publications','personal_flashcard_drafts');
  grant('UPDATE','teaching.personal_flashcard_drafts',['revision','draft','saved_at']);
  tables('SELECT,INSERT','course_editions','edition_receipts','review_events','course_plans','course_qa_requests');
  for(const table of ['resources','faqs']){
   grant('INSERT','teaching.'+table);
   grant('UPDATE','teaching.'+table,['enabled']);
  }
  tables('SELECT','migrations','migration_conversions','schools','accounts','classes','courses','course_teachers',
   'class_members','school_identities','ai_limits','resources','faqs','learning_events','practice_events',
   'question_uses','protected_questions','past_question_uses','prior_course_groups','studio_batches','graph_revocations');
  tables('SELECT','shared_imports');
  tables('SELECT,INSERT',...sharedInsert);
  tables('DELETE',...sharedDelete);
  for(const [name,columns] of Object.entries(sharedUpdate))grant('UPDATE','teaching.'+name,columns);
  tables('SELECT','wallet_audits','wallet_shadow_entries');
  tables('SELECT,INSERT','wallet_heads','wallet_intents','wallet_confirmations','wallet_entries','wallet_automation_awards');
  grant('UPDATE','teaching.wallet_heads',['available','held','version']);
  tables('SELECT,INSERT,UPDATE','wallet_automation');
  tables('SELECT,INSERT,DELETE','school_sessions');
  // Only the live pointer can change. The proposal, decision and published
  // annotations are immutable, like the corresponding graph revision.
  tables('SELECT,INSERT,DELETE','graph_pending');
  grant('UPDATE','teaching.graph_pending',['proposal_id']);
  // Only the private avatar head moves. Ownership, import aliases, original
  // revisions (including 066 private image references) and request receipts
  // must survive retries and restoration. No update to image_file_id.
  tables('SELECT,INSERT','avatars','avatar_revisions','avatar_receipts');
  grant('UPDATE','teaching.avatars',['revision','archived']);
  tables('SELECT,INSERT','resource_files','asset_heads','asset_versions','avatar_mounts','resource_receipts','resource_reviews');
  grant('UPDATE','teaching.resource_files',['status','expires_at']);
  grant('UPDATE','teaching.asset_heads',['revision']);
  tables('SELECT,INSERT','conversations','conversation_tasks','conversation_members','conversation_messages',
   'conversation_events','conversation_receipts','studio_templates','studio_editions','studio_citations','studio_reviews','studio_receipts','studio_study');
  tables('SELECT,INSERT','personal_language','school_announcement_versions','school_announcement_reads','school_announcement_files');
  grant('UPDATE','teaching.personal_language',['revision','language','request_id']);
  tables('SELECT,INSERT','market_products','market_versions','official_listings','market_categories','market_decisions','market_receipts','market_deliveries','market_calls','market_accruals','market_visitors','market_visitor_sessions','market_cases','market_events','market_health','market_visits');
  tables('SELECT,INSERT','market_settlements','market_settlement_lines','market_settlement_decisions',
   'market_settlement_claims','market_settlement_payments');
  tables('SELECT','payment_scope');
  tables('SELECT,INSERT','teacher_task_refs','teacher_task_settlements','teacher_task_quiz_refs','teacher_task_dispatches','teacher_task_quiz_counts','teacher_task_qa','teacher_task_business_refs');
  tables('SELECT,INSERT','payment_settings','payment_orders','payment_merchant_secrets','payment_refund_requests',
   'payment_refund_receipts','payment_refund_finance_records','payment_audit');
  for(const table of ['payment_settings','payment_merchant_secrets'])grant('UPDATE','teaching.'+table,['value']);
  grant('UPDATE','teaching.payment_orders',['checkout','status','reference','paid_at']);
  grant('UPDATE','teaching.payment_refund_requests',['status','note']);
  grant('UPDATE','teaching.payment_refund_receipts',['requested_at','reversed_at']);
  grant('UPDATE','teaching.market_products',['revision','version','state','reason','updated_at']);
  grant('UPDATE','teaching.market_deliveries',['delivered_at','attempts','due_at']);
  grant('UPDATE','teaching.market_visitors',['permissions','revision','updated_at']);
  grant('UPDATE','teaching.market_visitor_sessions',['expires_at']);
  grant('UPDATE','teaching.market_cases',['status','revision','updated_at','assignee','task_id','lab','form']);
  tables('DELETE','market_visitor_sessions');
  grant('UPDATE','teaching.conversations',['revision','updated_at','title']);
  grant('UPDATE','teaching.conversation_members',['removed_at','favorite','archived_at','display_title','preference_revision','assignment']);
  grant('UPDATE','teaching.conversation_tasks',['lease','lease_until','dispatched_at','request_digest','status','points','references_used','delivery_pending']);
  tables('SELECT,INSERT,DELETE','resource_file_parts','asset_fragments');
  tables('SELECT,INSERT','events','batches','quiz_attempts','chat_receipts','resource_progress_history',
   'intervention_batches','alert_decisions','experiment_submissions','experiment_attachments','experiment_reviews',
   'question_versions','question_disclosures','graph_versions','graph_questions','graph_entities','graph_relations',
   'graph_proposals','graph_decisions','graph_publications',
   'library_versions','library_receipts','ai_denials');
  tables('SELECT,INSERT,UPDATE','assignments','works','receipts','assignment_review_requests','discussions',
   'resource_progress','interventions','experiment_templates','experiment_assignments','experiment_runs',
   'experiment_questions','experiment_rewards','libraries','questions','studio_provider_calls','ai_settlements');
 }
 if(duty==='budget')tables('SELECT,INSERT,UPDATE','ai_limits');
 if(duty==='directory'){
  tables('SELECT','migrations','schools','school_sync_policy');
  grant('UPDATE','teaching.school_sync_policy',['verified_at','last_digest','instance_started','database_oid','relation_oid']);
  grant('UPDATE','teaching.schools',['revision','source_digest']);
  tables('SELECT,INSERT,UPDATE','school_feed','accounts','classes','courses');
  tables('SELECT,INSERT','school_identities');
  grant('UPDATE','teaching.school_identities',['active','permissions']);
  tables('SELECT,INSERT,DELETE','class_members','course_teachers','roster_candidates');
  tables('SELECT','roster_proposals');
  grant('SELECT','teaching.roster_reviews',['iss','id','approve']);
  tables('SELECT,INSERT','roster_observations');
  grant('INSERT','teaching.graph_revocations',['course_id','subject','revision']);
  grant('SELECT','teaching.school_sessions',['iss','account_id','role','permissions']);
 }
 if(duty==='policy'){
  grant('SELECT','teaching.schools',['iss']);
  grant('UPDATE','teaching.schools',['revision']);
  grant('SELECT','teaching.school_sessions',['iss']);
  tables('SELECT,INSERT,UPDATE','school_sync_policy');
 }
 if(duty==='directory'||duty==='policy')tables('DELETE','school_sessions');
 if(duty==='worker'){
  tables('SELECT','schools','school_holds','model_duties','model_orders');
  grant('UPDATE','teaching.model_orders',['result','completed_at','processed_by']);
 }
 if(['directory','policy','worker'].includes(duty))tables('INSERT','school_audit');
 if(duty==='archive')grant('EXECUTE','pg_catalog.pg_control_system()',null,'routine');
 for(const signature of routines[duty]??[])grant('EXECUTE','teaching.'+signature,null,'routine');
 return {sql:sql.join('\n'),entries};
}
