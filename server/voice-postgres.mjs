import {sharedPool} from './shared-state.mjs';
import {inTransaction} from './teaching/db.ts';

const changed=()=>{throw Object.assign(Error('音色或渠道配置已更新，请重新核对。'),{status:409})};
export function voicePostgres(env){
 const realm=JSON.stringify([env.SKILL_SESSION_ISSUER,env.SKILL_SESSION_AUDIENCE]);
 const pool=()=>sharedPool(env);
 const query=(sql,...args)=>pool().query(sql,[realm,...args]);
 const one=async(sql,...args)=>(await query(sql,...args)).rows[0];
 const latest='SELECT revision,data,secret,actor,updated FROM teaching.voice_config WHERE realm=$1 ORDER BY revision DESC LIMIT 1';
 const count='SELECT count(*)::integer n FROM teaching.voice_assets WHERE realm=$1';
 const locked=work=>inTransaction(pool(),async c=>{
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['voice:'+realm]);
  return work(c);
 });
 return {
  read:()=>one(latest),
  history:async()=>(await query('SELECT revision,actor,updated FROM teaching.voice_config WHERE realm=$1 ORDER BY revision DESC LIMIT 50')).rows,
  count:async()=>(await one(count)).n,
  save:prepare=>locked(async c=>{
   const row=(await c.query(latest,[realm])).rows[0];
   const {values,result}=prepare(row,(await c.query(count,[realm])).rows[0].n);
   await c.query('INSERT INTO teaching.voice_config(realm,revision,data,secret,actor,updated) VALUES($1,$2,$3,$4,$5,$6)',[realm,...values]);
   return result;
  }),
  find:(id,owner)=>one('SELECT id,provider,name FROM teaching.voice_assets WHERE realm=$1 AND id=$2 AND owner=$3',id,owner),
  list:async owner=>(await query('SELECT id,name,created FROM teaching.voice_assets WHERE realm=$1 AND owner=$2 ORDER BY created DESC',owner)).rows,
  rename:async(name,owner,id,expected)=>{
   if(!(await query('UPDATE teaching.voice_assets SET name=$2 WHERE realm=$1 AND owner=$3 AND id=$4 AND name IN ($2,$5)',
    name,owner,id,expected)).rowCount)changed();
  },
  get:(owner,avatar)=>one('SELECT kind,id FROM teaching.voice_selections WHERE realm=$1 AND owner=$2 AND avatar=$3',owner,avatar),
  clear:(owner,avatar)=>query('DELETE FROM teaching.voice_selections WHERE realm=$1 AND owner=$2 AND avatar=$3',owner,avatar),
  select:(owner,avatar,kind,id,revision)=>locked(async c=>{
   if(((await c.query(latest,[realm])).rows[0]?.revision??0)!==revision)changed();
   if(kind==='clone'&&!(await c.query('SELECT 1 FROM teaching.voice_assets WHERE realm=$1 AND id=$2 AND owner=$3',[realm,id,owner])).rowCount)changed();
   await c.query(`INSERT INTO teaching.voice_selections(realm,owner,avatar,kind,id) VALUES($1,$2,$3,$4,$5)
    ON CONFLICT(realm,owner,avatar) DO UPDATE SET kind=EXCLUDED.kind,id=EXCLUDED.id`,[realm,owner,avatar,kind,id]);
  }),
  remove:(id,owner)=>locked(async c=>{
   await c.query('DELETE FROM teaching.voice_assets WHERE realm=$1 AND id=$2 AND owner=$3',[realm,id,owner]);
   await c.query("DELETE FROM teaching.voice_selections WHERE realm=$1 AND owner=$2 AND kind='clone' AND id=$3",[realm,owner,id]);
  }),
  add:(revision,...args)=>locked(async c=>{
   if(((await c.query(latest,[realm])).rows[0]?.revision??0)!==revision)changed();
   await c.query('INSERT INTO teaching.voice_assets(realm,id,owner,avatar,provider,name,created) VALUES($1,$2,$3,$4,$5,$6,$7)',[realm,...args]);
  })
 };
}
