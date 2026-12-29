import {execFileSync} from 'node:child_process';
import {lstat,readFile,mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {unzipSync,zipSync} from 'fflate';
import {clean,cleanEnv} from './pilot-install.mjs';
import {sha256} from './pilot-evidence.mjs';
import {archiveDigest,releaseId} from './pilot-recovery-evidence.mjs';
import {sitePlan,requireCondition as check,writeNewDirectory} from './pilot-site.mjs';

const base=fileURLToPath(new URL('../',import.meta.url));
const branch='refs/heads/pilot';
const fixed=['.gitattributes','.gitignore','index.html','package.json','package-lock.json',
 'tsconfig.json','tsconfig.teaching.json','ui-language-plugin.mjs','vite.config.mjs',
 'server/providers.json','server/skill-browser.Dockerfile','public/favicon.svg',
 'deploy/pilot-site.example.json','deploy/platform.env.example','deploy/execution.env.example',
 'deploy/nginx.conf.example','docs/pilot-release.md','docs/pilot-delivery.md',
 // Include the synthetic classroom required by the existing capacity runner.
 ...['browser-reaper.mjs','pilot-capacity.mjs','pilot-capacity-https.mjs','pilot-capacity-run.mjs',
 'pilot-capacity-gates.test.mjs','pilot-runtime.mjs','teaching-fixture.ts','teaching-postgres.mjs',
 'teaching-test-client.mjs','teaching-test-server.mjs','teaching-http-child.mjs'].map(file=>'tests/'+file)];
// Older releases did not project the two synthetic alert drills from tests/.
// Rebuild their original projection only when reading a historical manifest.
const legacy='school-candidate-v1',current='school-candidate-v2';
const onsite=[...fixed,'docs/pilot-onsite.md','docs/pilot-alert-drill.md','deploy/pilot-alerts.yml',
 'deploy/pilot-watch.mjs','deploy/pilot-alert-drill.mjs','tests/pilot-alerts.yml','tests/pilot-alert-drill-loopback.mjs'];
const sourcePath=/^(?:(?:src|shared|api|server)\/(?:[\w-]+\/)*[\w.-]+\.(?:mjs|ts|tsx|mts|css|svg)|server\/teaching\/migrations\/\d{3}_[a-z0-9_]+\.sql|deploy\/[\w.-]+\.(?:mjs|sh|service|timer|sql|yaml|yml)|docs\/[a-z0-9-]+\.md)$/;
const files=['README.md','site.example.json','school.bundle','manifest.json'];
const git=(cwd,args,env={},input)=>execFileSync('git',['--no-replace-objects',...args],{
 cwd,env:{...cleanEnv(),GIT_TERMINAL_PROMPT:'0',...env},input,windowsHide:true,
 stdio:['pipe','pipe','pipe'],maxBuffer:32*1024*1024
});
const text=(cwd,...args)=>git(cwd,args).toString().trim();
const json=data=>Buffer.from(JSON.stringify(data,null,2)+'\n');

async function temporary(work){
 const dir=await mkdtemp(join(tmpdir(),'school-release-'));
 try{return await work(dir)}
 finally{await rm(dir,{recursive:true,force:true,maxRetries:3})}
}

// Only tracked deployable blobs. Never walk the working directory or transfer
// the developer's refs, parent history, config, samples, live logs or caches.
function entries(cwd,revision,kind){
 check(kind===current||kind===legacy);
 const required=kind===current?onsite:fixed;
 const all=text(cwd,'ls-tree','-rz',revision).split('\0').filter(Boolean);
 const index=[],names=new Map();
 for(const row of all){
  const [header,name,...extra]=row.split('\t');
  if(!required.includes(name)&&!sourcePath.test(name))continue;
  check(!extra.length&&/^100(?:644|755) blob [a-f0-9]{40}$/.test(header));
  check(!names.has(name.toLowerCase()));
  names.set(name.toLowerCase(),name);
  index.push(row);
 }
 check(required.every(name=>names.get(name.toLowerCase())===name));
 check(index.some(row=>row.includes('\tserver/teaching/migrations/')));
 return {index,all};
}

async function assemble(cwd,source,dir,kind){
 await clean(cwd,releaseId.parse(source));
 const {index}=entries(cwd,source,kind);
 const store=join(dir,'release.git');
 git(dir,['init','--bare','--quiet','--initial-branch=pilot',store]);
 const objects=text(cwd,'rev-parse','--path-format=absolute','--git-path','objects');
 const date=text(cwd,'show','-s','--format=%ct',source)+' +0000';
 const env={GIT_ALTERNATE_OBJECT_DIRECTORIES:objects,GIT_AUTHOR_DATE:date,GIT_COMMITTER_DATE:date,
  GIT_AUTHOR_NAME:'School Release',GIT_COMMITTER_NAME:'School Release',
  GIT_AUTHOR_EMAIL:'release@school.invalid',GIT_COMMITTER_EMAIL:'release@school.invalid'};
 const run=(args,input)=>git(store,args,env,input).toString().trim();
 run(['update-index','-z','--index-info'],index.join('\0')+'\0');
 const tree=run(['write-tree']);
 // A parentless release permits a self-contained bundle with no earlier data.
 const release=run(['commit-tree',tree,'-m','School delivery candidate from '+source]);
 run(['update-ref',branch,release]);
 const path=join(dir,'school.bundle');
 run(['bundle','create',path,branch]);
 return buildFiles(cwd,source,release,tree,index.length,await readFile(path),kind);
}

function buildFiles(cwd,source,release,tree,count,bundle,kind){
 const blob=name=>git(cwd,['show',source+':'+name]);
 const template=JSON.parse(blob('deploy/pilot-site.example.json'));
 check(template.environment==='simulation'&&template.rollback===null);
 const {site}=sitePlan({...template,release});
 const payload={'README.md':blob('docs/pilot-release.md'),'site.example.json':json(site),'school.bundle':bundle};
 const manifest={kind,decision:'requires-independent-review',paidModels:'not-approved',
  source,release,tree,count,lock:sha256(blob('package-lock.json')),
  sha256:Object.fromEntries(Object.entries(payload).map(([name,data])=>[name,sha256(data)]))};
 return {...payload,'manifest.json':json(manifest)};
}

export async function freeze(source,output,cwd=base){
 const data=await temporary(dir=>assemble(cwd,source,dir,current));
 const zip=zipSync(data,{level:0,mtime:new Date(2000,0,1)});
 const digest=sha256(zip);
 await writeNewDirectory(output,{'school-pilot.zip':zip,'school-pilot.sha256':digest+'  school-pilot.zip\n'});
 return {...JSON.parse(data['manifest.json']),digest};
}

export async function verifyFreeze(path,approved){
 const stat=await lstat(path);
 check(stat.isFile()&&stat.size<=128*1024*1024);
 const zip=await readFile(path);
 check(sha256(zip)===archiveDigest.parse(approved));
 const names=new Set();
 const data=unzipSync(zip,{filter:entry=>{
  check(files.includes(entry.name)&&!names.has(entry.name)&&entry.originalSize===entry.size&&entry.compression===0);
  names.add(entry.name);
  return true;
 }});
 check(names.size===files.length);
 const manifest=JSON.parse(Buffer.from(data['manifest.json']));
 const {kind,release,tree,source}=manifest;
 releaseId.parse(source);
 releaseId.parse(release);
 return temporary(async dir=>{
  const path=join(dir,'school.bundle');
  await writeFile(path,data['school.bundle'],{flag:'wx',mode:0o600});
  git(dir,['init','-q','--bare']);
  git(dir,['bundle','verify',path]);
  check(text(dir,'bundle','list-heads',path)===release+' '+branch);
  git(dir,['fetch','--quiet','--no-tags',path,branch+':'+branch]);
  check(text(dir,'rev-list','--all','--count')==='1'&&text(dir,'rev-parse',branch+'^{tree}')===tree);
  check(text(dir,'log','-1','--format=%s',branch)==='School delivery candidate from '+source);
  git(dir,['fsck','--strict','--no-reflogs',branch]);
  const {index,all}=entries(dir,release,kind);
  check(index.length===all.length);
  const rebuilt=buildFiles(dir,release,release,tree,index.length,data['school.bundle'],kind);
  const expected={...JSON.parse(rebuilt['manifest.json']),source};
  check(json(expected).equals(data['manifest.json']));
  for(const name of ['site.example.json','README.md'])check(rebuilt[name].equals(data[name]));
  return {...expected,digest:approved};
 });
}

// Publisher only. The caller supplies a checked-out source revision independently
// of the ZIP. Git can repack equivalent objects differently, so compare the
// projected commit and tree rather than assuming identical transport bytes.
export async function traceFreeze(path,digest,revision,cwd=base){
 const source=releaseId.parse(revision);
 const verified=await verifyFreeze(path,digest);
 check(verified.source===source);
 const rebuilt=await temporary(dir=>assemble(cwd,source,dir,verified.kind));
 const projection=JSON.parse(rebuilt['manifest.json']);
 for(const key of ['release','tree','count','lock'])check(projection[key]===verified[key]);
 for(const name of ['README.md','site.example.json'])check(projection.sha256[name]===verified.sha256[name]);
 const [sourceTree,...parents]=text(cwd,'show','-s','--format=%T %P',source).split(' ');
 return {...verified,sourceTree,parents,sourceVerified:true};
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 const [mode,input,out,revision,...extra]=process.argv.slice(2);
 try{
  check(!extra.length&&input&&out&&['create','verify','trace'].includes(mode));
  check((mode==='trace')===(revision!==undefined));
  const result=mode==='trace'?await traceFreeze(input,out,revision):
   mode==='create'?await freeze(input,out):await verifyFreeze(input,out);
  console.log(JSON.stringify(result));
 }catch{
  console.error(JSON.stringify({decision:'blocked',reason:'release-'+(mode==='trace'?'trace':mode==='verify'?'verification':'preparation')}));
  process.exitCode=1;
 }
}
