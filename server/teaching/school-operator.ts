import type {Pool,PoolClient} from 'pg';
import {boundPilot} from '../pilot-isolation.mjs';
import {exitAccess} from './exit-access.ts';

const binding={'pilot.binding':['school_id','issuer','origin','project_id']};
export const monitorAccess={
 ...binding,
 'teaching.schools':['iss','revision'],
 'teaching.school_sync_policy':['iss','verified_at','instance_started','relation_oid','database_oid','max_age_seconds'],
 'teaching.school_feed':['iss','last_attempt_at','running','last_success_at','last_revision','failures','last_failure_at','error_code','last_alert_at','alert_state'],
 'teaching.school_holds':['iss','target','active'],
 'teaching.model_orders':['duty','created_at','completed_at'],
 'teaching.model_duties':['duty','iss'],
 'teaching.school_audit':['iss','event_id','revision','action','occurred_at','affected_count','changes']
};
const archiveAccess={...binding,'teaching.school_audit':['*']};
const auditAccess={...archiveAccess,'teaching.school_holds':['*']};
export const readAccess={archive:archiveAccess,monitor:monitorAccess,audit:auditAccess,exit:{...binding,...exitAccess}};
export const publicBinding=binding;

// Keep the allowed columns and the installation grants in one place.
export function monitorGrants(){
 return 'GRANT USAGE ON SCHEMA pilot,teaching TO school_monitor;\n'+
  Object.entries(monitorAccess).map(([table,columns])=>
   'GRANT SELECT('+columns.join(',')+') ON '+table+' TO school_monitor;').join('\n');
}

async function checkReadableColumns(db:Pool|PoolClient,allow:Record<string,string[]>){
 const {rowCount}=await db.query(`SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
  WHERE n.nspname IN ('teaching','pilot') AND c.relkind IN ('r','p','v','m','f')
   AND has_column_privilege(c.oid,a.attnum,'SELECT')
   AND NOT coalesce(($1::jsonb->(n.nspname||'.'||c.relname)) ?| ARRAY['*',a.attname::text],false) LIMIT 1`,[allow]);
 if(rowCount)throw Error('Excess operator read access');
}

const duties={
 web:[],monitor:[],audit:[],archive:[],exit:[],directory:[],policy:[],budget:[],
 emergency:['control_school'],approval:['model_approval'],duty:['model_request','model_result'],worker:['model_permit']
};
type Duty=keyof typeof duties;

// Check effective privileges, including inherited and column grants. A
// database login that can also assume another role is not an isolated duty.
export const isolatedLogin=`r.rolcanlogin
   AND NOT (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls)
   AND (r.rolvaliduntil IS NULL OR r.rolvaliduntil>clock_timestamp())
   AND NOT pg_has_role(r.oid,d.datdba,'MEMBER')
   AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid)`;
export async function checkOperatorLogin(db:Pool|PoolClient){
 const {rowCount}=await db.query(`
  SELECT 1 FROM pg_roles r JOIN pg_database d ON d.datname=current_database()
  WHERE r.rolname=session_user AND current_user=session_user AND ${isolatedLogin}`);
 if(!rowCount)throw Error('Use a dedicated operator login');
}

export async function checkSchoolDuty(db:Pool|PoolClient,duty:Duty){
 await checkOperatorLogin(db);
 const readonly=duty==='monitor'||duty==='audit'||duty==='archive'||duty==='exit';
 if(readonly)await checkReadableColumns(db,readAccess[duty]);
 if(duty==='budget')await checkReadableColumns(db,{...publicBinding,'teaching.ai_limits':['*']});
 // The web role needs row locks, not authority over enrollment. Check
 // column grants as well as table grants on the two locked relations.
 if(duty==='web'){
  const grants=await db.query(`SELECT 1 FROM pg_attribute a
   WHERE a.attnum>0 AND NOT a.attisdropped
    AND a.attrelid IN ('teaching.courses'::regclass,'teaching.schools'::regclass)
    AND (has_table_privilege(a.attrelid,'DELETE,TRUNCATE,TRIGGER')
     OR has_column_privilege(a.attrelid,a.attnum,'INSERT')
     OR has_column_privilege(a.attrelid,a.attnum,'UPDATE') IS DISTINCT FROM
       (a.attrelid='teaching.courses'::regclass AND a.attname='course_id'
         OR a.attrelid='teaching.schools'::regclass AND a.attname='revision')) LIMIT 1`);
  if(grants.rowCount)throw Error('Web directory grants must match required row locks');
 }
 const allowed=duties[duty];
 const {rowCount}=await db.query(`
  SELECT 1 WHERE has_column_privilege('teaching.school_sync_policy','max_age_seconds','INSERT,UPDATE')=$4
   AND NOT EXISTS (SELECT FROM pg_namespace WHERE nspname IN ('pilot','teaching') AND has_schema_privilege(oid,'CREATE'))
   AND NOT EXISTS (SELECT FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname IN ('pilot','teaching') AND p.prosecdef AND NOT (p.proname=ANY($1::text[]))
    AND has_function_privilege(p.oid,'EXECUTE'))
   AND NOT EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname IN ('pilot','teaching') AND c.relkind IN ('r','p','v','m')
    AND CASE WHEN $5 THEN c.oid<>'teaching.ai_limits'::regclass
     ELSE ($2 OR n.nspname='pilot' OR c.relname=ANY($3::text[])) END
    AND (has_any_column_privilege(c.oid,'INSERT,UPDATE,REFERENCES')
     OR has_table_privilege(c.oid,'DELETE,TRUNCATE,TRIGGER')))`,
  [allowed,readonly||duty==='emergency'||duty==='approval'||duty==='duty',
   ['school_holds','model_duties','ai_limits',...(duty==='worker'?[]:['model_orders']),
    ...(duty==='web'?['school_audit']:[]),
    ...(duty==='directory'?[]:['school_feed','accounts','school_identities','class_members','classes','course_teachers']),
    ...(duty==='directory'||duty==='policy'?[]:['school_sync_policy'])],duty==='policy',duty==='budget']);
 if(!rowCount)throw Error('Use a dedicated school login with independent grants');
}

// Bound operations run as individual database principals. Do not give a
// scheduler, emergency operator or auditor the web site's signing keys.
export async function schoolOperator(pool:Pool|PoolClient,env:NodeJS.ProcessEnv,duty:Duty='audit'):Promise<string>{
 if(env.PILOT_ISOLATION!=='true')throw Error('School binding required');
 const binding=await boundPilot(pool,env);
 await checkSchoolDuty(pool,duty);
 return binding.issuer;
}
