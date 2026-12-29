import type {Pool} from 'pg';
import {readPilotBinding} from '../pilot-isolation.mjs';

// Bound operations run as individual database principals. Do not give a
// scheduler, emergency operator or auditor the web site's signing keys.
export async function schoolOperator(pool:Pool,env:NodeJS.ProcessEnv):Promise<string>{
 const binding=await readPilotBinding(pool);
 if(env.PILOT_ISOLATION!=='true'||!binding.issuer||!binding.schoolId||!binding.origin||
    binding.issuer!==env.SKILL_SESSION_ISSUER||binding.schoolId!==env.PILOT_SCHOOL_ID||
    binding.origin!==env.PLATFORM_ORIGIN||binding.projectId!==(env.PILOT_OPENAI_PROJECT_ID??''))
  throw Error('School binding mismatch');
 const role=await pool.query(`
  SELECT 1 FROM pg_roles r JOIN pg_database d ON d.datname=current_database()
   WHERE r.rolname=session_user AND current_user=session_user AND r.rolcanlogin
    AND NOT (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls)
    AND NOT pg_has_role(r.oid,d.datdba,'MEMBER')`);
 if(!role.rowCount)throw Error('Use a dedicated school operator login');
 return binding.issuer;
}
