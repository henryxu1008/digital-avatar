import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {copyFile,mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {promisify} from 'node:util';

const exec=promisify(execFile);

// Use the real runner, child IPC and teaching fixture. Replace only the Docker
// boundary so concurrent CI jobs cannot accidentally keep this test green.
async function shard(t,suites){
 const root=await mkdtemp(join(tmpdir(),'browser-shard-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const tests=join(root,'tests'),stub=join(root,'node_modules','testcontainers');
 await mkdir(tests);
 await mkdir(stub,{recursive:true});
 for(const name of ['run-browser-tests.mjs','browser-reaper.mjs']){
  await copyFile(new URL(name,import.meta.url),join(tests,name));
 }
 await writeFile(join(stub,'package.json'),JSON.stringify({type:'module',exports:'./index.mjs'}));
 await writeFile(join(stub,'index.mjs'),`
  import {writeFileSync} from 'node:fs';
  export function getContainerRuntimeClient(){return {}}
  export async function getReaper(){
   if(process.env.FAIL_REAPER)throw Error('reaper unavailable');
   writeFileSync('keeper.pid',String(process.pid));
  }
 `);
 for(const [name,body] of Object.entries(suites))await writeFile(join(tests,name+'-browser.mjs'),body);
 return (args=[],env={})=>exec(process.execPath,['tests/run-browser-tests.mjs',...args],
  {cwd:root,env:{...process.env,...env},timeout:30000,windowsHide:true});
}

const database=`
 import assert from 'node:assert/strict';
 import {readFileSync} from 'node:fs';
 import {PostgreSqlContainer} from '${import.meta.resolve('@testcontainers/postgresql')}';
 import {teachingDatabase} from '${new URL('./teaching-postgres.mjs',import.meta.url).href}';
 PostgreSqlContainer.prototype.start=async function(){
  assert.equal(readFileSync('keeper.pid','utf8'),String(process.ppid));
  throw Error('reached PostgreSQL');
 };
 await assert.rejects(teachingDatabase(),/reached PostgreSQL/);
`;

test('a shard with only new database suites connects the parent before startup and keeps it across children',async t=>{
 const run=await shard(t,{
  'remote-knowledge-graph':database,'remote-study':database,
  'service-consultation':`
   import assert from 'node:assert/strict';
   import {readFileSync} from 'node:fs';
   assert.equal(readFileSync('keeper.pid','utf8'),String(process.ppid));
  `,
 });
 const {stdout}=await run();
 assert.match(stdout,/Browser suites: 3\/3 passed/);
});

test('only selected suites request Docker, and failed initialization fails the requesting suite',async t=>{
 const run=await shard(t,{'new-database':database,'remote-teaching':''});
 const env={FAIL_REAPER:'1'};
 const {stdout}=await run(['--shard=2/2'],env);
 assert.match(stdout,/remote-teaching-browser.mjs PASS/);
 await assert.rejects(run(['--shard=1/2'],env),error=>{
  assert.equal(error.code,1);
  assert.match(error.stderr,/reaper unavailable/);
  assert.match(error.stderr,/Failed: new-database-browser.mjs/);
  return true;
 });
});
