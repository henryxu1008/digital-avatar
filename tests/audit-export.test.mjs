import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import test from 'node:test';
import {teachingDatabase} from './teaching-postgres.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {web} from './deployment-fixture.mjs';
import {initializePilotDatabase} from '../server/pilot-isolation.mjs';
import {migrate} from '../server/teaching/db.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {exportAuditArchive,verifyAuditArchive} from '../server/teaching/audit-export.ts';

async function login(db,name,grants){
 const url=new URL(db.connectionString);
 url.username=name;
 url.password=randomUUID();
 await db.pool.query(`CREATE ROLE ${name} LOGIN PASSWORD '${url.password}';
  GRANT USAGE ON SCHEMA pilot TO ${name};
  GRANT SELECT(school_id,issuer,origin,project_id) ON pilot.binding TO ${name};
  GRANT EXECUTE ON FUNCTION pg_catalog.pg_control_system() TO ${name};`+grants);
 return url.href;
}

test('independent audit archive catches late commits, delivery failure, older restores and mismatched operators',async t=>{
 const source=await teachingDatabase(t),external=await teachingDatabase(t);
 const dir=await mkdtemp(join(tmpdir(),'archive-check-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const file=join(dir,'status.json');
 const {pool}=source,sink=external.pool;
 const roster=teachingSnapshot(),issuer=roster.iss,schoolId='north';
 const identity={PILOT_ISOLATION:'true',PILOT_SCHOOL_ID:schoolId,SKILL_SESSION_ISSUER:issuer,PLATFORM_ORIGIN:web.PLATFORM_ORIGIN};
 await migrate(pool);
 await initializePilotDatabase({...web,...identity,TEACHING_DATABASE_URL:source.connectionString,
  PILOT_BINDING_KEY:randomUUID(),SCHOOL_OIDC_ISSUER:'https://school-id.example/realm',
  SCHOOL_OIDC_CLIENT_ID:'campus',SCHOOL_OIDC_CLIENT_SECRET:randomUUID()},pool);
 await replaceRoster(pool,roster);
 await sink.query(await readFile(new URL('../deploy/digital-avatar-audit-export.sql',import.meta.url),'utf8'));
 await sink.query('INSERT INTO pilot.binding(school_id,issuer,origin) VALUES ($1,$2,$3)',[schoolId,issuer,identity.PLATFORM_ORIGIN]);
 const reader=await login(source,'audit_source','GRANT USAGE ON SCHEMA teaching TO audit_source; GRANT SELECT ON teaching.school_audit TO audit_source');
 const writer=await login(external,'delivery','GRANT SELECT ON pilot.events TO delivery; GRANT INSERT(event_id,iss,event) ON pilot.events TO delivery');
 const verifier=await login(external,'verification','GRANT SELECT ON pilot.events TO verification');
 const send={...identity,TEACHING_DATABASE_URL:reader,AUDIT_DATABASE_URL:writer};
 const verify={...send,AUDIT_DATABASE_URL:verifier,AUDIT_STATUS_FILE:file};
 await assert.rejects(verifyAuditArchive(verify),/pending/);
 const cli=(cmd,env)=>promisify(execFile)(process.execPath,['--experimental-strip-types','server/teaching/audit-export.ts',cmd],
  {env:{...env,PATH:process.env.PATH,SystemRoot:process.env.SystemRoot},windowsHide:true});
 const initial=JSON.parse((await cli('export',send)).stdout);
 assert.ok(initial.count>0);
 const info=JSON.parse((await cli('verify',verify)).stdout);
 assert.deepEqual(Object.keys(info).sort(),['count','digest','highWater','issuer','schoolId','verifiedAt']);
 assert.deepEqual(info,JSON.parse(await readFile(file,'utf8')));
 assert.equal(info.digest,initial.digest);
 assert.equal(info.schoolId,schoolId);
 assert.equal(info.issuer,issuer);
 assert.ok(Number.isFinite(Date.parse(info.verifiedAt)));
 assert.match(info.digest,/^[a-f0-9]{64}$/);
 const insert="INSERT INTO teaching.school_audit(iss,action) SELECT $1,'test.event' FROM generate_series(1,$2::int)";
 const early=await pool.connect();
 try{
  await early.query('BEGIN');
  await early.query(insert,[issuer,1]);
  await pool.query(insert,[issuer,520]);
  const first=await exportAuditArchive(send);
  assert.equal(first.count,initial.count+520);
  await early.query('COMMIT');
  await assert.rejects(verifyAuditArchive(verify),/pending/);
  const late=await exportAuditArchive(send);
  assert.equal(late.highWater,first.highWater);
  assert.equal(late.count,first.count+1);
  assert.notEqual(late.digest,first.digest);
  assert.equal((await verifyAuditArchive(verify)).digest,late.digest);
  assert.equal((await exportAuditArchive(send)).digest,late.digest);
 }finally{await early.query('ROLLBACK');early.release()}
 await assert.rejects(exportAuditArchive(verify),/permissions/);
 await assert.rejects(verifyAuditArchive(send),/permissions/);
 await assert.rejects(exportAuditArchive({...send,PILOT_SCHOOL_ID:'wrong'}));
 // Distinct URLs and a correctly scoped, separately named account on the
 // teaching cluster must never pass for an independent archive.
 await pool.query('CREATE TABLE pilot.events(event_id bigint PRIMARY KEY,iss text,event jsonb,received_at timestamptz)');
 const local=await login(source,'local_delivery','GRANT SELECT ON pilot.events TO local_delivery; GRANT INSERT(event_id,iss,event) ON pilot.events TO local_delivery');
 await assert.rejects(exportAuditArchive({...send,AUDIT_DATABASE_URL:local}),/Independent PostgreSQL cluster/);
 assert.equal((await pool.query('SELECT 1 FROM pilot.events')).rowCount,0);
 await pool.query('GRANT SELECT(name) ON teaching.accounts TO audit_source');
 await assert.rejects(exportAuditArchive(send),/Excess operator read access/);
 await pool.query('REVOKE SELECT(name) ON teaching.accounts FROM audit_source');
 await sink.query('GRANT UPDATE(event) ON pilot.events TO delivery');
 await assert.rejects(exportAuditArchive(send),/permissions/);
 await sink.query('REVOKE UPDATE(event) ON pilot.events FROM delivery');
 await sink.query("UPDATE pilot.binding SET school_id='wrong'");
 await assert.rejects(exportAuditArchive(send));
 await sink.query("UPDATE pilot.binding SET school_id='north'");
 const n=async()=>Number((await sink.query('SELECT count(*) AS n FROM pilot.events')).rows[0].n);
 const before=await n();
 // Fail after a full first page of INSERTs, without leaving a partial delivery.
 await pool.query(insert,[issuer,530]);
 await sink.query('ALTER TABLE pilot.events ADD CONSTRAINT limit_test CHECK (event_id<='+(before+515)+')');
 await assert.rejects(exportAuditArchive(send));
 assert.equal(await n(),before);
 await sink.query('ALTER TABLE pilot.events DROP CONSTRAINT limit_test');
 const recovered=await exportAuditArchive(send);
 assert.equal(await n(),before+530);
 assert.equal((await verifyAuditArchive(verify)).digest,recovered.digest);
 // An old teaching restore is missing events already committed to the archive.
 await sink.query("INSERT INTO pilot.events(event_id,iss,event) VALUES (9223372036854775807,$1,'{}')",[issuer]);
 await assert.rejects(exportAuditArchive(send),/ahead/);
 await assert.rejects(verifyAuditArchive(verify),/ahead/);
 await assert.rejects(cli('verify',verify),e=>e.code===1&&!e.stdout&&e.stderr.includes('audit-archive')&&!e.stderr.includes('postgresql:'));
 assert.deepEqual(JSON.parse(await readFile(file,'utf8')),info);
 await sink.query("UPDATE pilot.events SET event='{}' WHERE event_id=(SELECT min(event_id) FROM pilot.events)");
 await assert.rejects(exportAuditArchive(send),/differs/);
 await assert.rejects(verifyAuditArchive(verify),/differs/);
});
