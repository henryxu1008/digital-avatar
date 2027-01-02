import {z} from 'zod';
import type {PoolClient} from 'pg';
import type {Principal} from './market-policy.ts';
import {fail} from './context.ts';

export const dispatch=z.strictObject({
 handlerId:z.string().min(1).max(160).refine(s=>!s.includes('\0')),
 priority:z.enum(['普通','紧急','低'])
});
export const newDispatch=dispatch.extend({trace:z.string().trim().max(160).regex(/^[\p{L}\p{N}._:/-]*$/u).optional()});
// In OIDC mode an assignee must be a currently authorized roster identity.
// Signed-session setups without a directory can self-assign only; never
// accept a different operator merely because a client-side role says so.
export async function deskHandlers(c:PoolClient,a:Principal,id?:string){
 const {rows}=await c.query<{id:string;name:string}>(`SELECT a.id,a.name FROM teaching.accounts a
  WHERE a.iss=$1 AND a.enabled AND a.role='管理端' AND ($3::text IS NULL OR a.id=$3)
   AND (a.id=$2 OR (a.directory_current AND EXISTS(SELECT 1 FROM teaching.school_identities i
    WHERE i.iss=a.iss AND i.account_id=a.id AND i.active AND 'products:operate'=ANY(i.permissions))))
   AND NOT EXISTS(SELECT 1 FROM teaching.school_holds h WHERE h.iss=a.iss AND h.active AND h.target IN ('',a.id))
  ORDER BY a.name,a.id`,[a.iss,a.sub,id??null]);
 return rows;
}
export async function checkDispatch(c:PoolClient,a:Principal,d:z.infer<typeof dispatch>){
 if(a.role!=='管理端'||!a.permissions?.includes('products:operate'))fail(403,'需要工单受理权限');
 if(!(await deskHandlers(c,a,d.handlerId)).length)fail(422,'指派人已不可受理，请重新选择');
}
