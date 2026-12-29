import {execFile} from 'node:child_process';
import {promisify,parseEnv,isDeepStrictEqual} from 'node:util';
import {fileURLToPath} from 'node:url';
import {join,resolve,isAbsolute,relative,sep} from 'node:path';
import {readFile,readdir,mkdir,realpath,lstat} from 'node:fs/promises';
import {readBuildMode,studioVectorAsset} from '../server/build-profile.mjs';
import {pilotRelease,schoolLoginParameters} from '../server/deployment-config.mjs';
import {sha256} from './pilot-evidence.mjs';
import {requireCondition,renderFiles,readGenerated,verifyGenerated,writeNewDirectory} from './pilot-site.mjs';

const run=promisify(execFile);
const source=fileURLToPath(new URL('../',import.meta.url));
// Never copy a running tree, dotfiles, operator secrets or installed dependencies.
// An install only fills an exclusive, previously absent release directory.
export const cleanEnv=()=>Object.fromEntries(Object.entries(process.env).filter(([key])=>
 /^(PATH|SystemRoot|ComSpec|HOME|USERPROFILE|LOCALAPPDATA|APPDATA|TMP|TEMP|TMPDIR|LANG|LC_ALL|npm_config_cache)$/i.test(key)));
async function git(cwd,...args){
 const {stdout}=await run('git',args,{cwd,env:{...cleanEnv(),GIT_TERMINAL_PROMPT:'0',GIT_OPTIONAL_LOCKS:'0'},windowsHide:true});
 return stdout.trim();
}
export async function clean(cwd,revision){
 requireCondition(await git(cwd,'rev-parse','HEAD')===revision);
 await git(cwd,'diff','--quiet','HEAD','--');
 const other=await git(cwd,'ls-files','--others','--directory');
 requireCondition(other.split(/\r?\n/).every(name=>['','node_modules/','dist/'].includes(name)));
}
// The school manifest excludes the optional local model and runtime.
// Check Vite's input and output before copying or hashing any vector files.
export async function schoolAssetNames(path){
 requireCondition((await lstat(path)).isDirectory());
 const names=await readdir(path);
 requireCondition(!names.some(studioVectorAsset));
 return names;
}
async function buildDigest(root){
 const files=[];
 async function visit(dir){
  const folder=join(root,dir);
  const names=dir==='dist'?await schoolAssetNames(folder):await readdir(folder);
  for(const file of names.sort()){
   const name=dir+'/'+file,path=join(root,name),stat=await lstat(path);
   if(stat.isDirectory())await visit(name);
   else{
    requireCondition(stat.isFile()&&stat.nlink===1);
    files.push([name,sha256(await readFile(path))]);
   }
  }
 }
 await visit('dist');
 return sha256(JSON.stringify(files));
}
function outside(parent,child){
 const path=relative(parent,child);
 return isAbsolute(path)||path==='..'||path.startsWith('..'+sep);
}

// Check the installed sibling of OLD_APP, never the operator's current env.
// Preserve the original bytes for comparison with its independent install
// record. Ports and timers may differ, but never the school's namespace.
async function rollbackEvidence(plan,root,previous){
 requireCondition(Boolean(previous)===Boolean(plan.site.rollback));
 if(!previous)return null;
 const app=await realpath(previous),folder=resolve(app,'..');
 requireCondition(outside(folder,root)&&outside(root,folder));
 await clean(app,plan.site.rollback.release);
 requireCondition(['campus','remote'].includes(await readBuildMode(join(app,'dist'),true)));
 const prior=await rollbackProfiles(plan,join(folder,'config'));
 return {...prior,assets:await buildDigest(app)};
}

export async function rollbackProfiles(plan,directory){
 const templates=await renderFiles(plan);
 const files=await readGenerated(directory,templates);
 const read=name=>{
  const raw=files[name+'.public.env'],env=parseEnv(raw);
  // parseEnv may sort keys. The set and count of literal lines must be
  // exact, so duplicate assignments cannot hide an earlier value.
  const lines=raw.split('\n');
  requireCondition(lines.pop()===''&&isDeepStrictEqual(lines.sort(),Object.entries(env).map(([k,v])=>k+'='+v).sort()));
  return env;
 };
 const web=read('platform'),release=pilotRelease(web),login=schoolLoginParameters(web);
 requireCondition(release?.deliveryId&&release.deliveryId!==plan.id&&
  isDeepStrictEqual(release.scope,{...plan.identity,...plan.site.rollback})&&
  login.issuer===plan.registration.issuer&&login.id===plan.registration.id);
 for(const [name,profile] of Object.entries(plan.profiles)){
  const old=pilotRelease(read(name));
  requireCondition(isDeepStrictEqual(old?.scope,release.scope));
  if(profile.PILOT_DELIVERY_ID)requireCondition(isDeepStrictEqual(old,release));
 }
 for(const [name,unit] of Object.entries(templates)){
  if(!name.endsWith('.service'))continue;
  const line=unit.split('\n').find(l=>l.startsWith('EnvironmentFile=/etc/digital-avatar/'+plan.id+'/'));
  requireCondition(line&&files[name].split('\n').includes(line.replace(plan.id,release.deliveryId)));
 }
 const {configVersion,release:revision}=release.scope;
 return {release:revision,configVersion,deliveryId:release.deliveryId,profiles:sha256(JSON.stringify(files))};
}

export async function inspectInstallation(plan,folder,previous){
 const {site,id,identity}=plan;
 const root=await realpath(folder),app=join(root,'app');
 requireCondition((await lstat(app)).isDirectory()&&(await lstat(join(root,'config'))).isDirectory());
 await clean(app,site.release);
 // Git has already compared the canonical blobs. Requiring byte-identical
 // worktrees would reject the same verified revision across CRLF/LF hosts.
 await clean(source,site.release);
 requireCondition(await readBuildMode(join(app,'dist'),true)===site.build);
 const profiles=await verifyGenerated(join(root,'config'),plan);
 const prior=await rollbackEvidence(plan,root,previous);
 return {...identity,deliveryId:id,action:previous?'upgrade':'install',prior,
  assets:await buildDigest(app),profiles,lock:sha256(await readFile(join(app,'package-lock.json'))),
  checkedAt:new Date().toISOString()};
}

export async function install(plan,folder,previous,progress=()=>{}){
 progress('source');
 const {site}=plan;
 const root=resolve(folder),app=join(root,'app'),npm=process.env.npm_execpath;
 requireCondition(npm&&isAbsolute(npm)&&Boolean(previous)===Boolean(site.rollback));
 const parent=await realpath(resolve(root,'..'));
 requireCondition(parent===resolve(root,'..')&&outside(await realpath(source),root));
 const prior=await rollbackEvidence(plan,root,previous);
 await clean(source,site.release);
 progress('checkout');
 await mkdir(root,{mode:0o700});
 await git(root,'clone','--no-hardlinks','--no-checkout','--quiet','--',source,app);
 await git(app,'checkout','--quiet','--detach',site.release);
 await clean(app,site.release);
 const env={...cleanEnv(),VITE_TEACHING_MODE:site.build,VITE_STATIC_PREVIEW:'false',
  VITE_VERIFICATION_API_URL:'/api/verification',npm_config_offline:'true',CI:'true'};
 for(const args of [['ci','--offline','--ignore-scripts','--no-audit','--no-fund'],['run','build']]){
  progress(args[0]==='ci'?'dependencies':'build');
  if(args[0]==='run')await schoolAssetNames(join(app,'public'));
  await run(process.execPath,[npm,...args],{cwd:app,env,windowsHide:true,maxBuffer:8*1024*1024});
 }
 progress('configuration');
 await writeNewDirectory(join(root,'config'),await renderFiles(plan));
 progress('inspection');
 const inspected=await inspectInstallation(plan,root,previous);
 requireCondition(isDeepStrictEqual(prior,inspected.prior));
 return inspected;
}
