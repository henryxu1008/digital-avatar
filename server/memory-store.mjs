import {AsyncLocalStorage} from 'node:async_hooks';
import {lockMemoryRealm} from './teaching/memory-lock.ts';
import {inTransaction} from './teaching/db.ts';

const meta='id,owner,scope,source,changed,enabled,version,uses,expires';
const full=meta+',space,content';
export function memoryStore(db,pool,realm){
 const context=new AsyncLocalStorage();
 let queue=Promise.resolve();
 function serial(work){
  const pending=queue.then(work);
  queue=pending.catch(()=>{});
  return pending;
 }
 async function tx(work){
  if(context.getStore())return work();
  if(pool)return inTransaction(pool,async c=>{
   // Grant changes and version checks serialize only during database writes.
   // Never hold a connection or a lock while calling a provider.
   await lockMemoryRealm(c,realm);
   return context.run(c,()=>work(c));
  });
  return serial(async()=>{
   db.exec('BEGIN IMMEDIATE');
   try{const result=await context.run(db,work);db.exec('COMMIT');return result}
   catch(e){db.exec('ROLLBACK');throw e}
  });
 }
 function query(type,sqlite,postgres){
  return async(...args)=>{
   const c=context.getStore();
   if(db){
    const execute=()=>db.prepare(sqlite)[type](...args);
    return c?execute():serial(execute);
   }
   const {rows}=await (c??pool).query(postgres,[realm,...args]);
   // pg returns 64-bit epochs and aggregate counts as strings.
   for(const r of rows)for(const k of ['changed','expires','time','n','bytes','uses','users','total'])
    if(typeof r[k]==='string')r[k]=Number(r[k]);
   return type==='all'?rows:rows[0];
  };
 }
 const get=(...sql)=>query('get',...sql),all=(...sql)=>query('all',...sql),run=(...sql)=>query('run',...sql);
 const grant='SELECT g.id,g.mid,g.actor,g.reason,g.state,g.time,m.owner FROM ';
 const stats='SELECT count(*) AS total,coalesce(sum(uses),0) AS uses,count(distinct owner) AS users,coalesce(sum(length(embedding)),0) AS bytes FROM ';
 return {
  tx,
  read:get('SELECT value FROM memory_settings WHERE k=?','SELECT value FROM teaching.memory_settings WHERE realm=$1 AND k=$2'),
  write:run('INSERT OR REPLACE INTO memory_settings VALUES(?,?)',
   'INSERT INTO teaching.memory_settings VALUES($1,$2,$3) ON CONFLICT(realm,k) DO UPDATE SET value=EXCLUDED.value'),
  expire:run('DELETE FROM memories WHERE expires<=?','DELETE FROM teaching.memories WHERE realm=$1 AND expires<=$2'),
  prune:run('DELETE FROM memory_events WHERE time<?','DELETE FROM teaching.memory_events WHERE realm=$1 AND time<$2'),
  event:run('INSERT INTO memory_events VALUES(?,?,?,?)',
   'INSERT INTO teaching.memory_events VALUES($1,gen_random_uuid()::text,$2,$3,$4,$5)'),
  mine:get('SELECT '+full+' FROM memories WHERE id=? AND owner=?',
   'SELECT '+full+' FROM teaching.memories WHERE realm=$1 AND id=$2 AND owner=$3'),
  rows:admin=>all('SELECT '+(admin?meta:full)+' FROM memories'+(admin?'':' WHERE owner=?')+' ORDER BY changed DESC'+(admin?' LIMIT 500':''),
   'SELECT '+(admin?meta:full)+' FROM teaching.memories WHERE realm=$1'+(admin?'':' AND owner=$2')+' ORDER BY changed DESC'+(admin?' LIMIT 500':'')),
  grants:field=>all(grant+'memory_access g JOIN memories m ON m.id=g.mid WHERE '+field+'=? ORDER BY g.time DESC',
   grant+'teaching.memory_access g JOIN teaching.memories m ON m.id=g.mid AND m.realm=g.realm WHERE g.realm=$1 AND '+field+'=$2 ORDER BY g.time DESC'),
  events:all('SELECT * FROM memory_events ORDER BY rowid DESC LIMIT 200',
   'SELECT actor,event,target,time FROM teaching.memory_events WHERE realm=$1 ORDER BY time DESC LIMIT 200'),
  stats:admin=>get(stats+'memories'+(admin?'':' WHERE owner=?'),stats+'teaching.memories WHERE realm=$1'+(admin?'':' AND owner=$2')),
  stale:admin=>get('SELECT count(*) AS n FROM memories WHERE model<>?'+(admin?'':' AND owner=?'),
   'SELECT count(*) AS n FROM teaching.memories WHERE realm=$1 AND model<>$2'+(admin?'':' AND owner=$3')),
  grant:get(grant+'memory_access g JOIN memories m ON m.id=g.mid WHERE g.id=?',
   grant+'teaching.memory_access g JOIN teaching.memories m ON m.id=g.mid AND m.realm=g.realm WHERE g.realm=$1 AND g.id=$2'),
  active:get('SELECT 1 FROM memories WHERE id=? AND enabled=1 AND (expires IS NULL OR expires>?)',
   'SELECT 1 FROM teaching.memories WHERE realm=$1 AND id=$2 AND enabled=1 AND (expires IS NULL OR expires>$3)'),
  body:get('SELECT content FROM memories WHERE id=?','SELECT content FROM teaching.memories WHERE realm=$1 AND id=$2'),
  decide:run('UPDATE memory_access SET state=?,time=? WHERE id=?',
   'UPDATE teaching.memory_access SET state=$2,time=$3 WHERE realm=$1 AND id=$4'),
  previous:get('SELECT state FROM memory_access WHERE actor=? AND mid=?',
   'SELECT state FROM teaching.memory_access WHERE realm=$1 AND actor=$2 AND mid=$3'),
  apply:run('INSERT OR REPLACE INTO memory_access VALUES(?,?,?,?,?,?)',
   `INSERT INTO teaching.memory_access VALUES($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT(realm,mid,actor) DO UPDATE SET id=EXCLUDED.id,reason=EXCLUDED.reason,state=EXCLUDED.state,time=EXCLUDED.time`),
  clear:run('DELETE FROM memories WHERE owner=?','DELETE FROM teaching.memories WHERE realm=$1 AND owner=$2'),
  remove:run('DELETE FROM memories WHERE id=?','DELETE FROM teaching.memories WHERE realm=$1 AND id=$2'),
  toggle:run('UPDATE memories SET enabled=1-enabled,version=version+1,changed=? WHERE id=?',
   'UPDATE teaching.memories SET enabled=1-enabled,version=version+1,changed=$2 WHERE realm=$1 AND id=$3'),
  requests:get("SELECT count(*) AS n FROM memory_events WHERE actor=? AND event='模型请求' AND time>=?",
   "SELECT count(*) AS n FROM teaching.memory_events WHERE realm=$1 AND actor=$2 AND event='模型请求' AND time>=$3"),
  outdated:get('SELECT '+full+' FROM memories WHERE owner=? AND model<>? ORDER BY changed DESC LIMIT 1',
   'SELECT '+full+' FROM teaching.memories WHERE realm=$1 AND owner=$2 AND model<>$3 ORDER BY changed DESC LIMIT 1'),
  reindex:run('UPDATE memories SET embedding=?,model=? WHERE id=? AND version=?',
   'UPDATE teaching.memories SET embedding=$2,model=$3 WHERE realm=$1 AND id=$4 AND version=$5'),
  duplicate:get('SELECT 1 FROM memories WHERE owner=? AND scope=? AND space=? AND content=? AND id<>?',
   'SELECT 1 FROM teaching.memories WHERE realm=$1 AND owner=$2 AND scope=$3 AND space=$4 AND content=$5 AND id<>$6'),
  count:get('SELECT count(*) AS n FROM memories WHERE owner=?','SELECT count(*) AS n FROM teaching.memories WHERE realm=$1 AND owner=$2'),
  revoke:run('DELETE FROM memory_access WHERE mid=?','DELETE FROM teaching.memory_access WHERE realm=$1 AND mid=$2'),
  edit:run('UPDATE memories SET content=?,scope=?,space=?,source=?,changed=?,version=version+1,embedding=?,model=?,expires=? WHERE id=?',
   'UPDATE teaching.memories SET content=$2,scope=$3,space=$4,source=$5,changed=$6,version=version+1,embedding=$7,model=$8,expires=$9 WHERE realm=$1 AND id=$10'),
  create:run('INSERT INTO memories(id,owner,scope,space,content,source,changed,enabled,version,expires,embedding,model) VALUES(?,?,?,?,?,?,?,1,1,?,?,?)',
   'INSERT INTO teaching.memories(realm,id,owner,scope,space,content,source,changed,enabled,version,expires,embedding,model) VALUES($1,$2,$3,$4,$5,$6,$7,$8,1,1,$9,$10,$11)'),
  candidates:all('SELECT '+full+',embedding FROM memories WHERE owner=? AND enabled=1 AND model=?',
   'SELECT '+full+',embedding FROM teaching.memories WHERE realm=$1 AND owner=$2 AND enabled=1 AND model=$3'),
  used:run('UPDATE memories SET uses=uses+1 WHERE id=?','UPDATE teaching.memories SET uses=uses+1 WHERE realm=$1 AND id=$2')
 };
}
