import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,writeFile,mkdir,readFile,copyFile,rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {unzipSync,zipSync} from 'fflate';
import {freeze,verifyFreeze,traceFreeze} from '../deploy/pilot-freeze.mjs';
import {sha256} from '../deploy/pilot-evidence.mjs';

test('sealed candidate restores an exact offline checkout without parent data or development files',async t=>{
 const root=await mkdtemp(join(tmpdir(),'school-package-'));
 t.after(()=>rm(root,{recursive:true,force:true,maxRetries:3}));
 const src=join(root,'source'),out=join(root,'delivery');
 await mkdir(src);
 const git=(...args)=>execFileSync('git',args,{cwd:src,encoding:'utf8',windowsHide:true}).trim();
 const commit=()=>{
  git('add','-f','.');
  git('-c','commit.gpgsign=false','-c','user.name=Test','-c','user.email=t@example.invalid','commit','-qm','fixture');
  return git('rev-parse','HEAD');
 };
 git('init','-q');
 await writeFile(join(src,'old.txt'),'not for export');
 const old=commit();
 for(const file of ['.gitattributes','.gitignore','index.html','package.json','package-lock.json',
  'tsconfig.json','tsconfig.teaching.json','ui-language-plugin.mjs','vite.config.mjs','server/providers.json',
  'server/skill-browser.Dockerfile','public/favicon.svg','deploy/pilot-site.example.json','deploy/platform.env.example',
  'deploy/execution.env.example','deploy/nginx.conf.example','docs/pilot-release.md','docs/pilot-delivery.md',
  'server/teaching/migrations/001_teaching.sql','tests/pilot-capacity.mjs','tests/pilot-capacity-https.mjs',
  'tests/pilot-capacity-run.mjs','tests/pilot-capacity-gates.test.mjs','tests/pilot-runtime.mjs','tests/teaching-fixture.ts',
  'tests/teaching-postgres.mjs','tests/teaching-test-client.mjs','tests/teaching-test-server.mjs',
  'tests/teaching-http-child.mjs','tests/browser-reaper.mjs']){
  const dest=join(src,file);
  await mkdir(dirname(dest),{recursive:true});
  await copyFile(new URL('../'+file,import.meta.url),dest);
 }
 for(const file of ['.env','tests/sample.json','deploy/platform.env','local-data/example.sqlite',
  'public/studio-vectors/transformers.min.js','public/studio-vectors/model/onnx/example.onnx']){
  const dest=join(src,file);
  await mkdir(dirname(dest),{recursive:true});
  await writeFile(dest,'fixture material excluded');
 }
 const drills=['tests/pilot-alerts.yml','tests/pilot-alert-drill-loopback.mjs'];
 const copy=file=>copyFile(new URL('../'+file,import.meta.url),join(src,file));
 for(const file of ['docs/pilot-alert-drill.md','deploy/pilot-alerts.yml','deploy/pilot-watch.mjs',
  'deploy/pilot-alert-drill.mjs',...drills])await copy(file);
 await assert.rejects(freeze(commit(),out,src)); // no field checklist
 await copy('docs/pilot-onsite.md');
 let incomplete;
 for(const file of drills){
  await rm(join(src,file));
  incomplete=commit();
  await assert.rejects(freeze(incomplete,out,src));
  await copy(file);
 }
 const source=commit();
 await assert.rejects(freeze(old,out,src));
 const receipt=await freeze(source,out,src);
 assert.equal(receipt.kind,'school-candidate-v2');
 const path=join(out,'school-pilot.zip');
 await assert.rejects(freeze(source,out,src),{code:'EEXIST'});
 assert.equal(git('rev-parse','HEAD'),source);
 assert.notEqual(receipt.release,source);
 assert.deepEqual(await verifyFreeze(path,receipt.digest),receipt);
 assert.deepEqual(await traceFreeze(path,receipt.digest,source,src),{
  ...receipt,sourceVerified:true,sourceTree:git('rev-parse','HEAD^{tree}'),parents:[incomplete]
 });
 await assert.rejects(traceFreeze(path,receipt.digest,incomplete,src));
 await assert.rejects(traceFreeze(path,'0'.repeat(64),source,src));
 await assert.rejects(verifyFreeze(path,'0'.repeat(64)));
 const data=unzipSync(await readFile(path));
 const file=join(root,'release.bundle'),clone=join(root,'clone');
 await writeFile(file,data['school.bundle']);
 git('clone','-q','--branch','pilot','--',file,clone);
 assert.equal(git('-C',clone,'rev-parse','HEAD'),receipt.release);
 assert.equal(git('-C',clone,'rev-list','--count','--all'),'1');
 assert.match(git('-C',clone,'ls-files','docs/pilot-onsite.md'),/pilot-onsite/);
 for(const file of drills)assert.equal(git('-C',clone,'rev-parse','HEAD:'+file),git('rev-parse','HEAD:'+file));
 assert.doesNotMatch(git('-C',clone,'ls-files'),/old\.txt|sample\.json|^deploy\/platform\.env$|^\.env$|local-data|studio-vectors\//m);
 assert.equal(JSON.parse(Buffer.from(data['site.example.json'])).release,receipt.release);
 for(const patch of [{'README.md':Buffer.from('changed')},{'extra.txt':Buffer.from('hidden')} ]){
  const bytes=zipSync({...data,...patch},{level:0});
  const bad=join(root,'bad.zip');
  await writeFile(bad,bytes);
  await assert.rejects(verifyFreeze(bad,sha256(bytes)));
 }
 // Model the old projection of the same source: omit the two test inputs,
 // retaining the parentless commit's subject, author and timestamp.
 git('-C',clone,'rm','-q','--cached','--',...drills);
 execFileSync('git',['-c','commit.gpgsign=false','commit','-q','--amend','--no-edit'],{
  cwd:clone,windowsHide:true,env:{...process.env,GIT_COMMITTER_NAME:'School Release',
   GIT_COMMITTER_EMAIL:'release@school.invalid',GIT_COMMITTER_DATE:git('-C',clone,'log','-1','--format=%cI')}
 });
 const release=git('-C',clone,'rev-parse','HEAD'),tree=git('-C',clone,'rev-parse','HEAD^{tree}');
 const previous=join(root,'previous.bundle');
 git('-C',clone,'bundle','create',previous,'refs/heads/pilot');
 const json=value=>Buffer.from(JSON.stringify(value,null,2)+'\n');
 const payload={'README.md':data['README.md'],'school.bundle':await readFile(previous),
  'site.example.json':json({...JSON.parse(Buffer.from(data['site.example.json'])),release})};
 const manifest=JSON.parse(Buffer.from(data['manifest.json']));
 Object.assign(manifest,{release,tree,count:manifest.count-drills.length});
 for(const [name,bytes] of Object.entries(payload))manifest.sha256[name]=sha256(bytes);
 for(const kind of ['school-candidate-v2','unknown','school-candidate-v1']){
  const bytes=zipSync({...payload,'manifest.json':json({...manifest,kind})},{level:0});
  const path=join(root,kind+'.zip');
  await writeFile(path,bytes);
  if(kind==='school-candidate-v1'){
   const traced=await traceFreeze(path,sha256(bytes),source,src);
   assert.equal(traced.kind,kind);
   assert.equal(traced.sourceVerified,true);
  }else await assert.rejects(verifyFreeze(path,sha256(bytes)));
 }
 await writeFile(join(src,'package.json'),'changed');
 await assert.rejects(traceFreeze(path,receipt.digest,source,src));
 await assert.rejects(freeze(source,join(root,'other'),src));
});
