import {openSharingStore} from './service-sharing.mjs';
import {sharedPool,sharedState} from './shared-state.mjs';

const fail=(status,message)=>Object.assign(Error(message),{status});

// This is a delivery receipt and a minimal public projection. The market checks
// PostgreSQL on every read and dispatch. There is intentionally no public GET
// against this store, including while PostgreSQL is unavailable.
function projection(target,p){
 if(!['share','open'].includes(target)||!p?.id||!p.digest||
    !Number.isSafeInteger(p.version)||p.version<1||!Number.isSafeInteger(p.revision)||p.revision<1||
    typeof p.active!=='boolean')throw fail(400,'发布副本参数无效。');
 const visible=p.active&&p.audience==='public'&&(target==='share'||p.allowOpen===true);
 return JSON.stringify({id:p.id,version:p.version,revision:p.revision,active:p.active,digest:p.digest,allowOpen:visible&&p.allowOpen===true,
  ...(visible?{name:p.name,description:p.description,inputRate:p.inputRate,outputRate:p.outputRate}:{})});
}

export function createPublicationCopies(env=process.env){
 const issuer=env.SKILL_SESSION_ISSUER;
 if(sharedState(env))return postgresCopies(env,issuer);
 let db;
 function store(){
  if(!issuer)throw fail(503,'发布站点未配置。');
  if(!db){
   const opened=openSharingStore(env);
   try{
    opened.exec(`CREATE TABLE IF NOT EXISTS market_publication_copies (
      issuer TEXT NOT NULL,target TEXT NOT NULL,product TEXT NOT NULL,
      version INTEGER NOT NULL,revision INTEGER NOT NULL,active INTEGER NOT NULL,
      projection TEXT NOT NULL, PRIMARY KEY(issuer,target,product)) STRICT`);
    db=opened;
   }catch(error){opened.close();throw error}
  }
  return db;
 }
 function matches(target,p,data){
  const row=store().prepare('SELECT * FROM market_publication_copies WHERE issuer=? AND target=? AND product=?')
   .get(issuer,target,p.id);
  return row?.version===p.version&&row.revision===p.revision&&row.active===Number(p.active)&&row.projection===data;
 }
 async function deliver(target,p){
  const data=projection(target,p);
  // A revocation is a tombstone. Neither a delayed delivery nor a conflicting
  // replay at the same revision can replace it.
  store().prepare(`INSERT INTO market_publication_copies(issuer,target,product,version,revision,active,projection)
   VALUES (?,?,?,?,?,?,?) ON CONFLICT (issuer,target,product) DO UPDATE SET
    version=excluded.version,revision=excluded.revision,active=excluded.active,projection=excluded.projection
    WHERE excluded.revision>revision AND excluded.version>=version
      AND (active OR NOT excluded.active OR excluded.version>version)`)
   .run(issuer,target,p.id,p.version,p.revision,Number(p.active),data);
  if(!matches(target,p,data))throw fail(409,'发布副本已更新或内容冲突。');
 }
 async function verify(target,p){return matches(target,p,projection(target,p))}
 function acceptsOpen(id,version){
  return !!store().prepare(`SELECT 1 FROM market_publication_copies
   WHERE issuer=? AND target='open' AND product=? AND version=? AND active=1
    AND json_extract(projection,'$.allowOpen')=1`).get(issuer,id,version);
 }
 return {deliver,verify,acceptsOpen,close(){db?.close();db=undefined}};
}

// Use the already-locked product transaction on authorization and publication.
// Out-of-band repair and API metadata reads have a separate shared pool.
function postgresCopies(env,issuer){
 const db=c=>c??sharedPool(env);
 async function verify(target,p,c){
  const {rowCount}=await db(c).query(`SELECT 1 FROM teaching.market_publication_copies
   WHERE issuer=$1 AND target=$2 AND product=$3 AND version=$4 AND revision=$5 AND active=$6 AND projection=$7`,
   [issuer,target,p.id,p.version,p.revision,Number(p.active),projection(target,p)]);
  return !!rowCount;
 }
 async function deliver(target,p,c){
  const {rowCount}=await db(c).query(`INSERT INTO teaching.market_publication_copies AS current
   (issuer,target,product,version,revision,active,projection) VALUES($1,$2,$3,$4,$5,$6,$7)
   ON CONFLICT(issuer,target,product) DO UPDATE SET
    version=excluded.version,revision=excluded.revision,active=excluded.active,projection=excluded.projection
   WHERE excluded.revision>current.revision AND excluded.version>=current.version
    AND (current.active=1 OR excluded.active=0 OR excluded.version>current.version)`,
   [issuer,target,p.id,p.version,p.revision,Number(p.active),projection(target,p)]);
  if(!rowCount&&!await verify(target,p,c))throw fail(409,'发布副本已更新或内容冲突。');
 }
 async function acceptsOpen(id,version,c){
  const {rowCount}=await db(c).query(`SELECT 1 FROM teaching.market_publication_copies
   WHERE issuer=$1 AND target='open' AND product=$2 AND version=$3 AND active=1
    AND projection::jsonb->'allowOpen'='true'::jsonb`,[issuer,id,version]);
  return !!rowCount;
 }
 return {deliver,verify,acceptsOpen,close(){}};
}
