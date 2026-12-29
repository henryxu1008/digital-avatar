import {readdir} from 'node:fs/promises';
import {fork} from 'node:child_process';
import {browserChildEnv,keepBrowserReaper} from './browser-reaper.mjs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
// The legacy file documents the retired interface and is kept for reference.
const allFiles=(await readdir(path.join(root,'tests')))
 .filter(f=>f.endsWith('-browser.mjs')&&f!=='identity-legacy-browser.mjs').sort();
const shardArg=process.argv.find(a=>a.startsWith('--shard='))?.slice(8);
const match=shardArg?.match(/^(\d+)\/(\d+)$/);
if(shardArg&&(!match||+match[1]<1||+match[1]>+match[2]||+match[2]>32)){
 console.error('Usage: --shard=INDEX/TOTAL (1-based, maximum 32)');process.exit(2);
}
const files=match?allFiles.filter((_,i)=>i%Number(match[2])===Number(match[1])-1):allFiles;
// Parallel shards on a developer machine otherwise rewrite one another's
// optimized dependencies. Keep a reusable Vite cache per shard.
if(match&&!process.env.VITE_CACHE_DIR)process.env.VITE_CACHE_DIR='node_modules/.vite-shard-'+match[1]+'-of-'+match[2];
const failed=[];
console.log('Browser shard '+(shardArg||'all')+': '+files.length+' suites');
for(const file of files){
 const started=Date.now();
 const code=await new Promise(resolve=>{
  const child=fork(path.join('tests',file),[],{cwd:root,env:browserChildEnv(),execArgv:['--experimental-strip-types']});
  keepBrowserReaper(child);
  child.on('error',()=>resolve(1));
  child.on('exit',code=>resolve(code??1));
 });
 console.log(file+' '+(code===0?'PASS':'FAIL')+' '+((Date.now()-started)/1000).toFixed(1)+'s');
 if(code!==0)failed.push(file);
}
console.log(`Browser suites: ${files.length-failed.length}/${files.length} passed`);
if(failed.length){console.error('Failed:',failed.join(', '));process.exitCode=1}
