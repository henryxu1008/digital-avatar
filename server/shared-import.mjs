import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {stat} from 'node:fs/promises';
import {isDeepStrictEqual} from 'node:util';
import {inTransaction} from './teaching/db.ts';
import {importMarketOpen} from './market-open-postgres.mjs';
import {importSafetyArchive,readSafetyArchive} from './content-safety.mjs';
import {sharingCodec} from './service-sharing.mjs';
import {trustedKey} from './community-postgres.mjs';

// Import only frozen, checkpointed copies. SQLite snapshots and policies have
// no issuer column, so the operator must select a single school's archive.
async function fingerprint(issuer,files){
 const sum=createHash('sha256').update(JSON.stringify(['shared-v1',issuer]));
 for(const [name,path] of Object.entries(files)){
  if(!path)continue;
  if(!path.trim()||path===':memory:'||!(await stat(path)).isFile())throw Error('Expected a frozen SQLite archive');
  for(const suffix of ['-wal','-journal']){
   const side=await stat(path+suffix).catch(e=>{if(e.code!=='ENOENT')throw e});
   if(side?.size)throw Error('Archive must be checkpointed and offline');
  }
  const file=createHash('sha256');
  for await(const chunk of createReadStream(path))file.update(chunk);
  sum.update(name+':'+file.digest('hex'));
 }
 return sum.digest('hex');
}

const columns={
 trusted_learning_sources:'id,enabled,revision',learning_snapshots:'id,owner,hash,data,source_key',
 community_publications:'id,owner,revision,data,snapshot_id',community_comments:'id,work,owner,data',
 community_favorites:'owner,work',learning_events:'actor,action,target,time',community_events:'work,actor,action,time'
};
async function importCommunity(c,iss,db){
 const counts={};
 for(const [name,fields] of Object.entries(columns)){
  counts[name]=0;
  if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name))continue;
  const target=name==='learning_events'?'community_learning_events':name;
  const keys=fields.split(',');
  const page=[];
  async function insert(){
   const values=page.map((_,i)=>'($1,'+keys.map((_,j)=>'$'+(i*keys.length+j+2)).join(',')+')').join(',');
   const args=page.flatMap(row=>keys.map(key=>row[key]));
   const inserted=await c.query(`INSERT INTO teaching.${target}(iss,${fields}) VALUES ${values} RETURNING ${fields}`,[iss,...args]);
   if(!isDeepStrictEqual(inserted.rows,page))throw Error('Community row mismatch: '+name);
   counts[name]+=page.length;
   page.length=0;
  }
  for(const item of db.prepare('SELECT * FROM '+name+' ORDER BY rowid').iterate()){
   const row={...item};
   delete row.seq;
   if(name==='trusted_learning_sources'){
    if(![0,1].includes(row.enabled))throw Error('Invalid source state');
    row.enabled=!!row.enabled;
   }
   if(row.data){
    row.data=JSON.parse(row.data);
    const comment=name==='community_comments';
    if(row.data?.id!==row.id||row.data[comment?'userId':'ownerId']!==row.owner||
       comment&&row.data.workId!==row.work)throw Error('Inconsistent community data');
   }
   if(name==='learning_snapshots')row.source_key=trustedKey(row.owner,row.data);
   if(name==='community_publications'){
    if(row.data.serverRevision!==row.revision)throw Error('Publication revision mismatch');
    row.snapshot_id=row.data.snapshotId;
   }
   page.push(row);
   if(page.length===100)await insert();
  }
  if(page.length)await insert();
 }
 return counts;
}
function tables(db,names){
 const found=names.filter(name=>db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name));
 if(!found.length)throw Error('Unrecognized archive');
 return found;
}
function checkSharing(db,issuer,env){
 const names=tables(db,['market_open_grants','market_open_events','market_publication_copies']);
 if(names.includes('market_open_grants')!==names.includes('market_open_events'))throw Error('Incomplete open platform archive');
 for(const name of names){
  if(db.prepare('SELECT 1 FROM '+name+' WHERE issuer IS NOT ? LIMIT 1').get(issuer))
   throw Error('Unexpected issuer in the market archive');
 }
 if(!names.includes('market_open_grants'))return;
 const codec=sharingCodec(env);
 for(const row of db.prepare('SELECT ref,signing FROM market_open_grants WHERE signing IS NOT NULL AND revoked_at IS NULL AND expires_at>?').iterate(Date.now())){
  const value=env.SERVICE_SHARING_ENCRYPTION_KEY?.length>=32&&codec.unseal(row.signing);
  if(!value?.key||value.issuer!==issuer||value.ref!==row.ref)throw Error('Signed grant cannot be restored');
 }
}
function open(path){
 const db=new DatabaseSync(path,{readOnly:true});
 try{
  if(db.prepare('PRAGMA quick_check').get().quick_check!=='ok')throw Error('SQLite integrity check failed');
  db.exec('BEGIN');
  return db;
 }catch(error){db.close();throw error}
}
export async function importShared(pool,issuer,{sharing,safety,community,fresh=false,dryRun=false,expectedDigest,env={}}={}){
 const files={sharing,safety,community};
 if(!issuer||fresh===!!(sharing||safety||community))throw Error('Select fresh initialization or an archive, never both');
 if(!fresh&&!safety)throw Error('A migration requires the prior safety policy');
 const digest=await fingerprint(issuer,files);
 if(expectedDigest!==undefined&&digest!==expectedDigest)throw Error('Archive does not match preview');
 const rollback=Error('Dry run');
 let report;
 try{
  return await inTransaction(pool,async c=>{
   await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['shared-import:'+issuer]);
   const previous=(await c.query('SELECT digest,counts FROM teaching.shared_imports WHERE iss=$1',[issuer])).rows[0];
   if(previous){
    if(previous.digest!==digest)throw Error('This school was initialized from another archive');
    return {digest,counts:previous.counts,reused:true,dryRun};
   }
   const counts={safety:await importSafetyArchive(c,issuer,safety?readSafetyArchive(safety):[])};
   if(sharing){
    const db=open(sharing);
    try{checkSharing(db,issuer,env);counts.open=await importMarketOpen(c,db,issuer)}finally{db.close()}
   }
   if(community){
    const db=open(community);
    try{
     const names=tables(db,Object.keys(columns));
     for(const group of [['learning_snapshots','trusted_learning_sources','community_favorites','learning_events'],
       ['community_publications','community_comments','community_events']]){
      if(group.some(t=>names.includes(t))&&!group.every(t=>names.includes(t)))throw Error('Incomplete community archive');
     }
     counts.community=await importCommunity(c,issuer,db);
    }finally{db.close()}
   }
   if(digest!==await fingerprint(issuer,files))throw Error('Archive changed during import');
   await c.query('INSERT INTO teaching.shared_imports(iss,digest,counts) VALUES($1,$2,$3)',[issuer,digest,counts]);
   report={digest,counts,reused:false,dryRun};
   if(dryRun)throw rollback;
   return report;
  });
 }catch(error){if(error===rollback)return report;throw error}
}
export const initializeShared=(pool,issuer)=>importShared(pool,issuer,{fresh:true});
