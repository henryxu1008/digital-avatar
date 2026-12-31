import type {PoolClient} from 'pg';
import {fail,type Actor} from './context.ts';
import {lockSchool,lockOpenManager} from './db.ts';
import {syncMode} from './school-sessions.ts';

// Background consumers don't have an HTTP cookie. Always check the roster,
// emergency holds, identity revocation and freshness for both principals.
export async function marketActor(c:PoolClient,a:Actor,permission?:string,requireIdentity=false){
 if(permission==='open:manage')await lockOpenManager(c,a);
 else await lockSchool(c,a);
 const {rows:[row]}=await c.query<{active:boolean|null;permissions:string[]|null}>(`
  SELECT i.active,i.permissions FROM teaching.accounts a
  LEFT JOIN teaching.school_identities i ON i.iss=a.iss AND i.account_id=a.id
  WHERE a.iss=$1 AND a.id=$2
   AND NOT EXISTS(SELECT 1 FROM teaching.school_holds h WHERE h.iss=$1 AND h.active AND h.target IN ('',a.id))
   AND NOT EXISTS(SELECT 1 FROM teaching.school_sync_policy p WHERE p.iss=$1 AND ${syncMode()}<>'current')`,[a.iss,a.sub]);
 if(!row||row.active===false||requireIdentity&&!row.active)fail(403,'服务账户授权已失效。');
 const permissions=(a.permissions??[]).filter(p=>!row.permissions||row.permissions.includes(p));
 if(permission&&(a.role!=='管理端'||!permissions.includes(permission)))fail(403,'缺少服务管理权限。');
 return {...a,permissions};
}
