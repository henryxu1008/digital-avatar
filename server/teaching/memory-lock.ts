import type {PoolClient} from 'pg';

// Shared with the admin retention writer. Always take this before school,
// conversation/task or consent row locks, and never across a provider call.
export async function lockMemoryRealm(c:PoolClient,realm:string){
 await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['memory:'+realm]);
}
