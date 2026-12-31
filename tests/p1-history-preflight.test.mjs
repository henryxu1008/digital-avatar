import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, writeFile, readFile, readdir, stat, rm, link} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {preflightHistory} from '../server/p1-history-preflight.mjs';

const sha=value=>createHash('sha256').update(value).digest('hex');
const issuer='synthetic-private-issuer',audience='synthetic-private-audience';
const categories=['knowledge','voice','memory','visitor'];
const format=category=>category==='visitor'?'legacy-visitor-export':category+'-export';
async function fixture(t){
 const directory=await mkdtemp(join(tmpdir(),'p1-history-synthetic-'));
 t.after(()=>rm(directory,{recursive:true,force:true}));
 const manifest={format:'digital-avatar-history-preflight-v1',issuer,audience,entries:[]};
 for(const category of categories){
  const body=Buffer.from('synthetic original containing private contact and credential '+category);
  const proof=Buffer.from('synthetic authoritative ownership statement '+category);
  const source={issuer,audience,record:'synthetic-private-record-'+category,owner:'synthetic-private-owner-'+category};
  const archive=category+'.bin',file=category+'-evidence.bin';
  await writeFile(join(directory,archive),body);await writeFile(join(directory,file),proof);
  manifest.entries.push({category,format:format(category),archive,sha256:sha(body),checkpoint:{offline:true,checkpointed:true},source,
   ownership:[{kind:category==='visitor'?'legacy-visitor-source-record':'source-owner-record',...source,file,sha256:sha(proof)}]});
 }
 async function seal(text=JSON.stringify(manifest)){await writeFile(join(directory,'manifest.json'),text);return sha(text);}
 async function run({manifestSha256,...args}={}){return preflightHistory({directory,issuer,audience,manifestSha256:manifestSha256??await seal(),...args});}
 return {directory,manifest,seal,run};
}
function privateFree(report,fixture){
 const output=JSON.stringify(report);
 assert(!output.includes('synthetic-private'));
 assert(!output.includes('credential'));
 assert(!output.includes('contact'));
 assert(!output.includes(fixture.directory));
 assert(!output.includes('.bin'));
 assert(!output.includes('sha256'));
 for(const entry of fixture.manifest.entries)assert(!output.includes(entry.sha256));
}
async function contents(directory){
 const files=(await readdir(directory)).sort();
 return Promise.all(files.map(async file=>({file,hash:sha(await readFile(join(directory,file))),mtime:(await stat(join(directory,file))).mtimeMs})));
}
test('all four explicit owners and byte digests qualify only for manual review; source contents unchanged',async t=>{
 const f=await fixture(t), manifestSha256=await f.seal(),before=await contents(f.directory);
 const report=await f.run({manifestSha256});
 assert.equal(report.ready,true);assert.equal(report.eligible,4);assert.equal(report.quarantined,0);
 for(const category of categories)assert.equal(report.categories[category].eligible,1);
 assert.deepEqual(await contents(f.directory),before);privateFree(report,f);
});
test('unknown, contradictory, and ambiguous ownership quarantine originals without reading them',async t=>{
 const f=await fixture(t),[knowledge,voice,memory,visitor]=f.manifest.entries;
 knowledge.ownership=[];voice.ownership[0].owner='other';memory.ownership.push({...memory.ownership[0]});visitor.ownership[0].kind='source-owner-record';
 for(const entry of f.manifest.entries)await rm(join(f.directory,entry.archive));
 const report=await f.run();assert.equal(report.ready,false);assert.equal(report.quarantined,5);assert.equal(report.categories.unknown.reasons.unlisted_archive,1);
 assert.deepEqual(report.categories.knowledge.reasons,{unknown_ownership:1});
 assert.deepEqual(report.categories.voice.reasons,{ownership_mismatch:1});
 assert.deepEqual(report.categories.memory.reasons,{ambiguous_ownership:1});
 assert.deepEqual(report.categories.visitor.reasons,{unknown_ownership:1});privateFree(report,f);
});
test('issuer and audience mismatch never fall back to another scope',async t=>{
 const f=await fixture(t);
 f.manifest.entries[0].source.issuer='other';f.manifest.entries[0].ownership[0].issuer='other';
 f.manifest.entries[1].source.audience='other';f.manifest.entries[1].ownership[0].audience='other';
 let report=await f.run();assert.equal(report.categories.knowledge.reasons.scope_mismatch,1);assert.equal(report.categories.voice.reasons.scope_mismatch,1);
 report=await f.run({issuer:'wrong'});assert.equal(report.total,0);assert.deepEqual(report.reasons,{scope_mismatch:1});privateFree(report,f);
});
test('checks archive and ownership actual bytes, not matching declarations alone',async t=>{
 const f=await fixture(t);
 await writeFile(join(f.directory,'knowledge.bin'),'changed');
 await writeFile(join(f.directory,'memory-evidence.bin'),'changed-evidence');
 const report=await f.run();assert.equal(report.eligible,2);
 assert.deepEqual(report.categories.knowledge.reasons,{archive_digest_mismatch:1});
 assert.deepEqual(report.categories.memory.reasons,{ownership_digest_mismatch:1});privateFree(report,f);
});
test('checkpoint claims and even empty WAL/SHM files block preflight',async t=>{
 const f=await fixture(t);f.manifest.entries[0].checkpoint.checkpointed=false;
 await writeFile(join(f.directory,'voice.bin-wal'),'');
 await writeFile(join(f.directory,'memory-evidence.bin-shm'),'');
 await writeFile(join(f.directory,'visitor.bin-journal'),'x');
 const report=await f.run();assert.equal(report.quarantined,4);
 for(const category of categories)assert.equal(report.categories[category].reasons.uncheckpointed_archive,1);privateFree(report,f);
});
test('duplicate record, archive path, declared digest, and actual digest quarantine every collision member',async t=>{
 const f=await fixture(t),[knowledge,voice,memory,visitor]=f.manifest.entries;
 const duplicate=structuredClone(knowledge);duplicate.archive='another.bin';duplicate.sha256=sha('other');
 duplicate.ownership[0].file='other-evidence.bin';duplicate.ownership[0].sha256=sha('different');
 f.manifest.entries.push(duplicate);
 voice.archive=voice.archive.toUpperCase();memory.archive=voice.archive.toLowerCase();
 visitor.sha256=memory.sha256;
 const report=await f.run();assert.equal(report.quarantined,6);
 assert.equal(report.categories.unknown.quarantined,1);
 assert.equal(report.categories.knowledge.reasons.duplicate_archive,2);
 for(const category of ['voice','memory','visitor'])assert.equal(report.categories[category].reasons.duplicate_archive,1);
 // Separate actual-byte collision, with different declared digests.
 const second=await fixture(t);await writeFile(join(second.directory,'voice.bin'),await readFile(join(second.directory,'knowledge.bin')));
 const actual=await second.run();assert.equal(actual.categories.knowledge.reasons.duplicate_archive,1);
 assert.equal(actual.categories.voice.reasons.duplicate_archive,1);assert.equal(actual.categories.voice.reasons.archive_digest_mismatch,1);
 privateFree(report,f);
});
test('unknown format/category, invalid path, empty files and hard links fail closed',async t=>{
 const f=await fixture(t);f.manifest.entries[0].category='secret-contact';f.manifest.entries[0].format='secret-format';f.manifest.entries[1].archive='../private-file';
 await writeFile(join(f.directory,'memory.bin'),'');
 await link(join(f.directory,'visitor.bin'),join(f.directory,'extra.bin'));
 const report=await f.run();assert.equal(report.quarantined,6);assert.equal(report.categories.unknown.reasons.unknown_archive,1);assert.equal(report.categories.unknown.reasons.unlisted_archive,2);
 assert.equal(report.categories.voice.reasons.invalid_archive_reference,1);assert.equal(report.categories.memory.reasons.empty_archive,1);
 assert.equal(report.categories.visitor.reasons.unsafe_archive,1);privateFree(report,f);
});
test('untrusted manifest digest, duplicate JSON object keys and unknown fields never reveal input',async t=>{
 const f=await fixture(t);const pinned=await f.seal();await writeFile(join(f.directory,'manifest.json'),'different');
 let report=await f.run({manifestSha256:pinned});assert.deepEqual(report.reasons,{manifest_digest_mismatch:1});
 const text=JSON.stringify(f.manifest).replace('"issuer":','"issuer":"different","issuer":');
 report=await f.run({manifestSha256:await f.seal(text)});assert.deepEqual(report.reasons,{invalid_manifest:1});
 f.manifest.entries[0].secret='sensitive';report=await f.run();assert.equal(report.categories.knowledge.reasons.invalid_entry,1);
 privateFree(report,f);
});
test('CLI fixed-shape JSON, no apply option, success and failure exit codes',async t=>{
 const f=await fixture(t),manifestSha256=await f.seal();
 const script=fileURLToPath(new URL('../scripts/p1-history-preflight.mjs',import.meta.url));
 const args=[script,'--directory',f.directory,'--manifest-sha256',manifestSha256,'--issuer',issuer,'--audience',audience];
 const invoke=extra=>spawnSync(process.execPath,[...args,...extra],{encoding:'utf8'});
 let result=invoke([]);assert.equal(result.status,0,result.stderr);assert.equal(result.stderr,'');privateFree(JSON.parse(result.stdout),f);
 await writeFile(join(f.directory,'knowledge.bin'),'changed');result=invoke([]);assert.equal(result.status,2);privateFree(JSON.parse(result.stdout),f);
 result=invoke(['--apply']);assert.equal(result.status,1);assert.equal(result.stderr,'');privateFree(JSON.parse(result.stdout),f);
});


test('reused ownership evidence and unlisted artifacts fail closed; relative and UNC roots are rejected before reading',async t=>{
 const f=await fixture(t),[knowledge,voice]=f.manifest.entries;
 voice.ownership[0].sha256=knowledge.ownership[0].sha256;
 await writeFile(join(f.directory,'unlisted-private-file'),'synthetic unreviewed original');
 const report=await f.run();assert.equal(report.eligible,2);assert.equal(report.quarantined,3);
 assert.equal(report.categories.knowledge.reasons.ambiguous_ownership,1);assert.equal(report.categories.voice.reasons.ambiguous_ownership,1);
 assert.equal(report.categories.unknown.reasons.unlisted_archive,1);privateFree(report,f);
 for(const directory of ['relative-fixture','\\\\synthetic-network\\fixture']){
  const rejected=await f.run({directory});assert.equal(rejected.total,0);assert.deepEqual(rejected.reasons,{invalid_snapshot_root:1});
 }
});

test('payload claimed as ownership evidence blocks both rows, by name or by hash',async t=>{
 for(const alias of ['name','hash','measured']){
  const f=await fixture(t),[knowledge,voice]=f.manifest.entries;
  if(alias==='name')voice.ownership[0].file=knowledge.archive;
  if(alias==='hash')voice.ownership[0].sha256=knowledge.sha256;
  if(alias==='measured')await writeFile(join(f.directory,voice.ownership[0].file),await readFile(join(f.directory,knowledge.archive)));
  const report=await f.run();assert.equal(report.ready,false);
  for(const category of ['knowledge','voice']){
   assert.equal(report.categories[category].eligible,0,alias);
   assert.equal(report.categories[category].reasons.invalid_ownership_evidence,1,alias);
  }
  privateFree(report,f);
 }
});
test('index all candidate evidence, even the second choice of an ambiguous claim',async t=>{
 const f=await fixture(t),[knowledge,voice,memory]=f.manifest.entries;
 voice.ownership.push({...voice.ownership[0],file:knowledge.archive,sha256:memory.ownership[0].sha256});
 const report=await f.run();
 assert.equal(report.categories.knowledge.reasons.invalid_ownership_evidence,1);
 assert.equal(report.categories.voice.reasons.invalid_ownership_evidence,1);
 assert.equal(report.categories.memory.reasons.ambiguous_ownership,1);
 assert.equal(report.categories.visitor.eligible,1);privateFree(report,f);
});
