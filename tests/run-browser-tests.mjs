import {readdir} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
// The legacy file documents the retired interface and is kept for reference.
const files=(await readdir(path.join(root,'tests')))
 .filter(f=>f.endsWith('-browser.mjs')&&f!=='identity-legacy-browser.mjs').sort();
const failed=[];
for(const file of files){
 const code=await new Promise(resolve=>{
  const child=spawn(process.execPath,['--experimental-strip-types',path.join('tests',file)],{cwd:root,stdio:'inherit'});
  child.on('error',()=>resolve(1));
  child.on('exit',code=>resolve(code??1));
 });
 if(code!==0)failed.push(file);
}
console.log(`Browser suites: ${files.length-failed.length}/${files.length} passed`);
if(failed.length){console.error('Failed:',failed.join(', '));process.exitCode=1}
