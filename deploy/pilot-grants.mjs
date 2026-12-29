import {pathToFileURL} from 'node:url';
import {Pool,escapeLiteral} from 'pg';
import {z} from 'zod';
import {context,scope,stamp,fresh,readReport} from './pilot-evidence.mjs';
import {operatorDatabase,pilotCoordinates} from '../server/deployment-config.mjs';
import {schoolOperator,isolatedLogin} from '../server/teaching/school-operator.ts';
import {operatorDuty,schoolDuties,schoolGrants} from '../server/teaching/school-grants.mjs';
import {accessSql} from '../server/teaching/recovery.ts';
import {snapshot,teachingOperatorGrants} from '../server/teaching/db.ts';

const login=z.string().regex(/^(?!pg_|public$|postgres$)[a-z][a-z0-9_]{0,62}$/);
const users=z.strictObject(Object.fromEntries(schoolDuties.map(key=>[key,login])))
 .refine(roles=>new Set(Object.values(roles)).size===schoolDuties.length);
const grantReport=stamp.extend({duty:z.enum(schoolDuties),login,verified:z.literal(true)});
export function verifyGrantReports(reports,roles,site,now=Date.now()){
 const expected=users.parse(roles),binding=scope.parse(site);
 const seen=new Set();
 for(const row of z.array(grantReport).length(schoolDuties.length).parse(reports)){
  if(seen.has(row.duty)||expected[row.duty]!==row.login||!fresh(row.checkedAt,now,86400)||
   Object.keys(binding).some(key=>row[key]!==binding[key]))throw Error('Invalid grant evidence');
  seen.add(row.duty);
 }
 return true;
}

// Compare the exact same named grants as the recovery checkpoint, including
// column privileges, grant options and default ACLs. The role must have no
// membership and no elevated cluster authority. A PUBLIC grant is additive.
function validGrants(roles){
 const expected=Object.entries(roles).flatMap(([key,user])=>schoolGrants(key,user).entries
  .map(([object,privilege])=>({user,object,privilege})));
 const data=escapeLiteral(JSON.stringify(expected));
 const archive=Object.entries(roles).filter(([key])=>operatorDuty(key)==='archive').map(([,user])=>user);
 return `WITH expected AS (
    SELECT * FROM jsonb_to_recordset(${data}) AS x("user" text,object text,privilege text)
   ), targets AS (SELECT DISTINCT "user" FROM expected),
   principals AS (
    SELECT r.rolname::text AS name FROM pg_roles r JOIN pg_database d ON d.datname=current_database()
    JOIN targets t ON r.rolname=t."user" WHERE ${isolatedLogin}
     AND has_database_privilege(r.oid,d.oid,'CONNECT')
     AND NOT has_database_privilege(r.oid,d.oid,'CREATE')
     AND (r.rolname::text<>ALL(ARRAY[${archive.map(escapeLiteral).join(',')}]::text[])
       OR has_function_privilege(r.oid,'pg_catalog.pg_control_system()','EXECUTE'))
   ), entries AS (SELECT entry::jsonb AS e FROM (${accessSql}) acl),
   actual AS (
    SELECT e->>3 AS "user",e->>0 AS object,e->>4 AS privilege FROM entries
    WHERE e->>3 IN (SELECT "user" FROM targets)
   )
   SELECT (SELECT count(*) FROM principals)=${Object.keys(roles).length}
    AND NOT EXISTS (SELECT * FROM expected EXCEPT ALL SELECT * FROM actual)
    AND NOT EXISTS (SELECT * FROM actual EXCEPT ALL SELECT * FROM expected)
    AND NOT EXISTS (SELECT FROM entries WHERE e->>1 IN (SELECT "user" FROM targets)
      OR e->>3 IN (SELECT "user" FROM targets) AND (e->>5)::boolean
      OR e->>3 IS NULL AND e->>4 IS NOT NULL AND e->>0 NOT LIKE 'routine %')
    AND NOT EXISTS (SELECT FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      WHERE n.nspname IN ('pilot','teaching') AND p.prosecdef AND a.grantee=0)`;
}

export function grantPlan(env,input){
 const site=context(env),roles=users.parse(input);
 const {schoolId,issuer,origin,projectId}=pilotCoordinates(env);
 const check=(condition,message)=>'DO '+escapeLiteral('BEGIN IF ('+condition+') IS NOT TRUE THEN RAISE EXCEPTION '+
  escapeLiteral(message)+'; END IF; END')+';';
 const coordinates=[schoolId,issuer,origin,projectId].map(escapeLiteral).join(',');
 const siteMatch=`SELECT count(*)=1 AND bool_and((school_id,issuer,origin,project_id)=(${coordinates}))
   AND NOT EXISTS (SELECT FROM teaching.schools WHERE iss<>${escapeLiteral(issuer)}) FROM pilot.binding`;
 const blocks=Object.entries(roles).map(([key,user])=>'-- '+key+'\n'+schoolGrants(key,user).sql);
 return [
  '-- '+site.schoolId+' / '+site.environment+' / '+site.target+' / '+site.release+' / '+site.configVersion,
  'BEGIN;', 'SET LOCAL search_path=pg_catalog;', 'SET LOCAL standard_conforming_strings=on;',
  "SET LOCAL lock_timeout='5s';", "SET LOCAL statement_timeout='30s';",
  'LOCK TABLE pilot.binding IN SHARE MODE;',
  check(siteMatch,'Wrong school binding'),...blocks,
  check(validGrants(roles),'Review missing, excessive or conflicting grants'), 'COMMIT;'
 ].join('\n');
}

export async function verifyGrants(env,input,key){
 const site=context(env),roles=users.parse(input),duty=z.enum(schoolDuties).parse(key);
 const user=roles[duty],url=operatorDatabase(env.TEACHING_DATABASE_URL);
 if(decodeURIComponent(url.username)!==user)throw Error('Wrong login');
 const pool=new Pool({connectionString:url.href,max:1,connectionTimeoutMillis:5000,statement_timeout:10000});
 try{
  await snapshot(pool,async db=>{
   await db.query('SET LOCAL search_path=pg_catalog');
   await schoolOperator(db,env,operatorDuty(duty));
   await teachingOperatorGrants(db);
   const {rows:[row]}=await db.query('SELECT current_user AS login,('+validGrants({[duty]:user})+') AS ok');
   if(!row.ok||row.login!==user)throw Error('Unexpected pilot grants');
  });
 }finally{await pool.end()}
 return {...site,checkedAt:new Date().toISOString(),duty,login:user,verified:true};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{
  const [, ,command,file,duty]=process.argv;
  const roles=await readReport(file);
  if(command==='plan'&&process.argv.length===4)console.log(grantPlan(process.env,roles));
  else if(command==='verify'&&process.argv.length===5)console.log(JSON.stringify(await verifyGrants(process.env,roles,duty)));
  else throw Error('Unknown command');
 }catch{
  console.error('School grant validation failed. Review site, roles, direct login and database grants.');
  process.exitCode=1;
 }
}
