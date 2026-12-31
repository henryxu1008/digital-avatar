import {createHash} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat, open, realpath, readdir} from 'node:fs/promises';
import {resolve, join, isAbsolute} from 'node:path';

const categories=['knowledge','voice','memory','visitor','unknown'];
const formats={knowledge:'knowledge-export',voice:'voice-export',memory:'memory-export',visitor:'legacy-visitor-export'};
const MAX_MANIFEST=2*1024*1024, MAX_ENTRIES=10000;
const HEX=/^[a-f0-9]{64}$/;
const validDigest=value=>typeof value==='string'&&HEX.test(value);
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const exact=(value,fields)=>object(value)&&Object.keys(value).length===fields.length&&fields.every(key=>Object.hasOwn(value,key));
const identity=value=>typeof value==='string'&&value.length>0&&value.length<=512&&value.trim()===value&&!/\s|\p{Cc}/u.test(value);
// Flat ASCII file names only: no traversal, alternate streams, Windows devices,
// reserved manifest name, UNC paths, or case-folding ambiguities.
const filename=value=>typeof value==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,119}$/.test(value)&&
 !/[.]$/.test(value)&&!/^manifest\.json$/i.test(value)&&!/(?:-wal|-journal|-shm)$/i.test(value)&&
 !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(value);
const fail=code=>{throw Object.assign(new Error(code),{preflightCode:code});};
const errorCode=error=>error?.preflightCode??'archive_unreadable';
const sameFile=(a,b)=>a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.mtimeNs===b.mtimeNs&&a.ctimeNs===b.ctimeNs&&a.nlink===b.nlink;

async function localRoot(directory){
 if(typeof directory!=='string'||!isAbsolute(directory)||/^[/\\]{2}/.test(directory)||/^\\\\\?\\/.test(directory))fail('invalid_snapshot_root');
 const resolved=resolve(directory), actual=await realpath(resolved);
 if((process.platform==='win32'?actual.toLowerCase():actual)!==(process.platform==='win32'?resolved.toLowerCase():resolved)||
    !(await lstat(resolved)).isDirectory())fail('invalid_snapshot_root');
 return resolved;
}
async function noSidecars(path){
 for(const suffix of ['-wal','-journal','-shm']){
  // Even a zero-length sidecar is evidence that the operator must recheck
  // the frozen copy. Never open SQLite or perform a checkpoint here.
  try{await lstat(path+suffix);fail('uncheckpointed_archive');}
  catch(error){if(error.code!=='ENOENT')throw error;}
 }
}
async function readFrozen(root,name,{manifest=false}={}){
 const path=join(root,name);
 await noSidecars(path);
 const before=await lstat(path,{bigint:true});
 if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1n)fail('unsafe_archive');
 if(before.size===0n)fail('empty_archive');
 if(manifest&&before.size>BigInt(MAX_MANIFEST))fail('invalid_manifest');
 let handle;
 try{
  handle=await open(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
  if(!sameFile(before,await handle.stat({bigint:true})))fail('archive_changed');
  const hash=createHash('sha256'), parts=[];
  let total=0n;
  const stream=handle.createReadStream({autoClose:false});
  for await(const chunk of stream){
   total+=BigInt(chunk.length);
   if(total>before.size)fail('archive_changed');
   hash.update(chunk);
   if(manifest)parts.push(chunk);
  }
  if(total!==before.size||!sameFile(before,await handle.stat({bigint:true}))||
     !sameFile(before,await lstat(path,{bigint:true})))fail('archive_changed');
  await noSidecars(path);
  return {hash:hash.digest('hex'),bytes:manifest?Buffer.concat(parts):undefined,path,before};
 }finally{await handle?.close();}
}

function makeReport(){
 return {format:'digital-avatar-history-preflight-report-v1',readOnly:true,ready:false,
  total:0,eligible:0,quarantined:0,categories:Object.fromEntries(categories.map(category=>[category,{eligible:0,quarantined:0,reasons:{}}])),reasons:{}};
}
function increment(counts,reason){counts[reason]=(counts[reason]??0)+1;}
function add(report,category,reasons){
 report.total++;
 const count=report.categories[category];
 if(reasons.size){report.quarantined++;count.quarantined++;for(const reason of reasons)increment(count.reasons,reason);}
 else{report.eligible++;count.eligible++;}
}
function group(entries,key){
 const groups=new Map();
 entries.forEach((entry,i)=>{const k=key(entry);if(k!==undefined){if(!groups.has(k))groups.set(k,[]);groups.get(k).push(i);}});
 return [...groups.values()].filter(list=>list.length>1);
}
function entryReasons(entry,issuer,audience){
 const reasons=new Set();
 if(!exact(entry,['category','format','archive','sha256','checkpoint','source','ownership'])){
  reasons.add('invalid_entry');return reasons;
 }
 if(!Object.hasOwn(formats,entry.category)||formats[entry.category]!==entry.format)reasons.add('unknown_archive');
 if(!filename(entry.archive)||!validDigest(entry.sha256))reasons.add('invalid_archive_reference');
 if(!exact(entry.checkpoint,['offline','checkpointed'])||entry.checkpoint.offline!==true||entry.checkpoint.checkpointed!==true)reasons.add('uncheckpointed_archive');
 const source=entry.source;
 if(!exact(source,['issuer','audience','record','owner'])||!identity(source.issuer)||!identity(source.audience)||!identity(source.record)||!identity(source.owner))reasons.add('unknown_ownership');
 else if(source.issuer!==issuer||source.audience!==audience)reasons.add('scope_mismatch');
 const ownership=entry.ownership;
 if(!Array.isArray(ownership)||ownership.length===0)reasons.add('unknown_ownership');
 else if(ownership.length!==1)reasons.add('ambiguous_ownership');
 else{
  const evidence=ownership[0];
  if(!exact(evidence,['kind','issuer','audience','record','owner','file','sha256'])||
     evidence.kind!==(entry.category==='visitor'?'legacy-visitor-source-record':'source-owner-record')||
     !identity(evidence.issuer)||!identity(evidence.audience)||!identity(evidence.record)||!identity(evidence.owner)||
     !filename(evidence.file)||!validDigest(evidence.sha256))reasons.add('unknown_ownership');
  else if(!object(source)||['issuer','audience','record','owner'].some(field=>evidence[field]!==source[field]))reasons.add('ownership_mismatch');
  else if(filename(entry.archive)&&evidence.file.toLowerCase()===entry.archive.toLowerCase())reasons.add('invalid_ownership_evidence');
 }
 return reasons;
}

// The manifest digest must come from the independent authorized source
// custodian. It is a pin, not a signature or permission to import.
export async function preflightHistory({directory,manifestSha256,issuer,audience}={}){
 const report=makeReport();
 try{
  if(!validDigest(manifestSha256)||!identity(issuer)||!identity(audience))fail('invalid_preflight_arguments');
  const root=await localRoot(directory);
  const inventory=(await readdir(root)).sort();
  const frozen=await readFrozen(root,'manifest.json',{manifest:true});
  if(frozen.hash!==manifestSha256)fail('manifest_digest_mismatch');
  let manifest;
  try{const text=new TextDecoder('utf-8',{fatal:true}).decode(frozen.bytes);manifest=JSON.parse(text);if(JSON.stringify(manifest)!==text)fail('invalid_manifest');}catch{fail('invalid_manifest');}
  if(!exact(manifest,['format','issuer','audience','entries'])||manifest.format!=='digital-avatar-history-preflight-v1'||
     !identity(manifest.issuer)||!identity(manifest.audience)||!Array.isArray(manifest.entries)||manifest.entries.length===0||manifest.entries.length>MAX_ENTRIES)fail('invalid_manifest');
  if(manifest.issuer!==issuer||manifest.audience!==audience)fail('scope_mismatch');
  const entries=manifest.entries;
  const reasons=entries.map(entry=>entryReasons(entry,issuer,audience));
  const checked=entries.map(()=>[]), actualDigests=new Map(), actualEvidenceDigests=new Map();
  // Quarantine every member of a collision, not just subsequent entries.
  // Equal payload digest is duplicate even if record/owner/category differ.
  for(const indexes of [...group(entries,e=>filename(e?.archive)?e.archive.toLowerCase():undefined),
   ...group(entries,e=>validDigest(e?.sha256)?e.sha256:undefined),
   ...group(entries,e=>object(e?.source)&&identity(e.source.record)&&identity(e.source.issuer)&&identity(e.source.audience)&&typeof e.category==='string'?
      JSON.stringify([e.category,e.source.issuer,e.source.audience,e.source.record]):undefined)])
   for(const index of indexes)reasons[index].add('duplicate_archive');
  const archiveNames=new Set(entries.filter(e=>filename(e?.archive)).map(e=>e.archive.toLowerCase()));
  const archiveDigests=new Set(entries.filter(e=>validDigest(e?.sha256)).map(e=>e.sha256));
  for(const indexes of [...group(entries,e=>filename(e?.ownership?.[0]?.file)?e.ownership[0].file.toLowerCase():undefined),
   ...group(entries,e=>validDigest(e?.ownership?.[0]?.sha256)?e.ownership[0].sha256:undefined)])
   for(const index of indexes)reasons[index].add('ambiguous_ownership');
  for(let i=0;i<entries.length;i++){
   const entry=entries[i], issues=reasons[i];
   const evidence=entry?.ownership?.[0];
   if(filename(evidence?.file)&&archiveNames.has(evidence.file.toLowerCase())||validDigest(evidence?.sha256)&&archiveDigests.has(evidence.sha256))issues.add('invalid_ownership_evidence');
   // Do not open originals for unidentified, duplicate or uncheckpointed
   // entries. Review the opaque evidence bytes first; hash the archive only
   // after that succeeds. Neither file is parsed or copied.
   if(!issues.size){
    try{const result=await readFrozen(root,evidence.file);checked[i].push(result);if(!actualEvidenceDigests.has(result.hash))actualEvidenceDigests.set(result.hash,[]);actualEvidenceDigests.get(result.hash).push(i);if(result.hash!==evidence.sha256)issues.add('ownership_digest_mismatch');}
    catch(error){issues.add(errorCode(error));}
   }
   if(!issues.size){
    try{const result=await readFrozen(root,entry.archive);checked[i].push(result);if(!actualDigests.has(result.hash))actualDigests.set(result.hash,[]);actualDigests.get(result.hash).push(i);if(result.hash!==entry.sha256)issues.add('archive_digest_mismatch');}
    catch(error){issues.add(errorCode(error));}
   }
  }
  // Recheck observed file metadata and sidecars after all payload reads.
  for(let i=0;i<checked.length;i++)for(const {path,before} of checked[i]){
   try{if(!sameFile(before,await lstat(path,{bigint:true})))fail('archive_changed');await noSidecars(path);}
   catch(error){reasons[i].add(errorCode(error));}
  }
  for(const indexes of actualDigests.values())if(indexes.length>1)for(const i of indexes)reasons[i].add('duplicate_archive');
  for(const indexes of actualEvidenceDigests.values())if(indexes.length>1)for(const i of indexes)reasons[i].add('ambiguous_ownership');
  for(const [hash,indexes] of actualEvidenceDigests)if(actualDigests.has(hash)){for(const i of [...indexes,...actualDigests.get(hash)])reasons[i].add('invalid_ownership_evidence');}
  // Recheck the pinned metadata and directory inventory after examining the payloads.
  if((await readFrozen(root,'manifest.json',{manifest:true})).hash!==manifestSha256)fail('manifest_digest_mismatch');
  if(JSON.stringify(inventory)!==JSON.stringify((await readdir(root)).sort()))fail('archive_changed');
  entries.forEach((entry,i)=>add(report,categories.includes(entry?.category)?entry.category:'unknown',reasons[i]));
  const listed=new Set(['manifest.json']);
  for(const entry of entries)for(const name of [entry?.archive,...(Array.isArray(entry?.ownership)?entry.ownership.map(e=>e?.file):[])])if(filename(name)){
   listed.add(name);for(const suffix of ['-wal','-journal','-shm'])listed.add(name+suffix);
  }
  for(const name of inventory)if(!listed.has(name))add(report,'unknown',new Set(['unlisted_archive']));
  report.ready=report.quarantined===0;
 }catch(error){increment(report.reasons,errorCode(error));}
 return report;
}



