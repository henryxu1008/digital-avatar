import {fork} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {prepareBrowserDatabase} from './browser-reaper.mjs';
import {schoolCertificate} from './oidc-fixture.mjs';

// Trust the short-lived school certificate only inside the one test
// process that contains the production OIDC client. Never change OS trust.
const dir=await mkdtemp(join(tmpdir(),'campus-oidc-'));
try{
 const certificate=await schoolCertificate(dir);
 await prepareBrowserDatabase();
 const child=fork(new URL('./oidc-devices.mjs',import.meta.url),[],{
  execArgv:['--experimental-strip-types'],
  env:{...process.env,NODE_EXTRA_CA_CERTS:certificate,NODE_TLS_REJECT_UNAUTHORIZED:'1',
   VITE_TEACHING_MODE:'campus',VITE_STATIC_PREVIEW:'false'}
 });
 child.send({dir});
 const [code]=await once(child,'exit');
 process.exitCode=code??1;
}finally{await rm(dir,{recursive:true,force:true})}
