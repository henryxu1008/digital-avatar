import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {rollbackProfiles} from '../deploy/pilot-install.mjs';
import {sitePlan,renderFiles,writeNewDirectory,verifyGenerated} from '../deploy/pilot-site.mjs';
import example from '../deploy/pilot-site.example.json' with {type:'json'};

test('upgrade evidence is read from the original installation and remains bound to the school namespace',async t=>{
 const now=Date.parse('2028-01-01T00:00:00Z');
 const root=await mkdtemp(join(tmpdir(),'school-rollback-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const old=sitePlan(example,now);
 const rollback={release:example.release,configVersion:example.configVersion};
 const next=sitePlan({...example,rollback,release:'d'.repeat(40),configVersion:'new',webPort:4320},now);
 const files=await renderFiles(old);
 const path=join(root,'config');
 const check=()=>rollbackProfiles(next,path);
 await assert.rejects(check());
 await writeNewDirectory(path,files);
 const original={...rollback,deliveryId:old.id,profiles:await verifyGenerated(path,old)};
 assert.deepEqual(await check(),original);
 for(const [name,from,to] of [
  ['platform.public.env','PILOT_CONFIG_VERSION=config-1','PILOT_CONFIG_VERSION=wrong'],
  ['platform.public.env','PILOT_RELEASE='+example.release,'PILOT_RELEASE='+next.site.release],
  ['platform.public.env','SCHOOL_OIDC_ISSUER=https://login.example.edu','SCHOOL_OIDC_ISSUER=https://other.example.edu'],
  ['platform.public.env','SCHOOL_OIDC_CLIENT_ID=campus-web','SCHOOL_OIDC_CLIENT_ID=other'],
  ['platform.public.env','PILOT_SCHOOL_ID=sample','PILOT_SCHOOL_ID=other\nPILOT_SCHOOL_ID=sample'],
  ['execution.public.env',old.id,next.id],
  ['audit-export.public.env','SKILL_SESSION_ISSUER=urn:test','SKILL_SESSION_ISSUER=urn:other'],
  ['audit-verify.public.env','PILOT_TARGET=lab','PILOT_TARGET=other'],
  ['roster-sync.public.env','PLATFORM_ORIGIN=https://test.invalid','PLATFORM_ORIGIN=https://other.invalid'],
  ['model-worker.public.env','PILOT_ENVIRONMENT=simulation','PILOT_ENVIRONMENT=target'],
  ['watch.public.env','PILOT_OPENAI_PROJECT_ID=','PILOT_OPENAI_PROJECT_ID=proj_other'],
  ['digital-avatar.service',old.id,next.id]
 ]){
  const changed=files[name].replace(from,to);
  assert.notEqual(changed,files[name],name);
  await writeFile(join(path,name),changed);
  await assert.rejects(check(),name);
  await writeFile(join(path,name),files[name]);
 }
 assert.deepEqual(await check(),original);
 await rm(join(path,'execution.public.env'));
 await assert.rejects(check());
});
