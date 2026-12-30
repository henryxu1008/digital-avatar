import test from 'node:test';
import assert from 'node:assert/strict';
import {teachingDatabase} from './teaching-postgres.mjs';
import {teachingTestWallet} from './teaching-model-fixture.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {migrate} from '../server/teaching/db.ts';
import {me} from '../server/teaching/read.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {createSchoolSession,endSchoolSession} from '../server/teaching/school-sessions.ts';
import {reconcileWallet} from '../server/wallet-reconciliation.mjs';
import {createWalletAutomation} from '../server/wallet-automation.mjs';
import {automationId,automationFingerprint} from '../server/automation-handover.mjs';
import {awardScript} from '../server/wallet-scripts.mjs';
import {walletClient} from '../server/wallet-transactions.mjs';
import {defaultCreditAutomation} from '../src/credit-automation-engine.ts';

function roster(revision=1){
 const data=teachingSnapshot(revision);
 for(const user of data.accounts)user.oidcSubject=user.id;
 data.accounts.push({id:'A001',role:'管理端',name:'审核员',enabled:true,oidcSubject:'Operator',oidcPermissions:['credits:manage']});
 // Section teachers are authoritative even where the class has more teachers.
 data.courses[0].teacherIds=['T001'];
 return data;
}

test('P4 confirmed historical automatic grants survive browser close, duplicate starts, restart after commit, a later day and permission withdrawal',async t=>{
 const {pool,connectionString}=await teachingDatabase(t),db=await teachingTestWallet(t);
 await migrate(pool);
 const iss=roster().iss;
 await replaceRoster(pool,roster());
 const env={SKILL_SESSION_ISSUER:iss,SCHOOL_OIDC_ISSUER:iss,TEACHING_DATABASE_URL:connectionString};
 const session=await createSchoolSession(pool,iss,'Operator',3600),actor=session.actor;
 const profile=await me(pool,actor);
 assert.ok(profile.creditManager);
 assert.ok(!profile.knowledgeManager);
 assert.deepEqual(profile.courses,[]);
 let now=new Date('2026-12-10T02:00:00Z'),lost=false;
 const redis=async command=>{
  const result=await db(command);
  if(command[0]==='EVAL'&&lost){lost=false;throw Error('reply lost after grant')}
  return result;
 };
 const make=()=>createWalletAutomation({env,redis:walletClient({issuer:iss,pool,redis}),teachingPool:()=>pool,clock:()=>now});
 const service=make(),call=(action,data={})=>service.handle(actor,{actorId:actor.sub,action,...data});
 const rule={...defaultCreditAutomation(),enabled:true,includeExistingRegistration:true,day:11,
  effectiveDate:'2026-12-01',registration:{教师端:0,学生端:2,访客端:0},
  monthly:{教师端:1,学生端:1,访客端:0},teacherCourse:20,studentCourse:5};
 const draft={revision:'',rule};
 const id=automationId('auto:registration:once:学生端:S001');
 const entry={id,actor:'A_old',accountId:'S001',units:20000,kind:'grant',note:'自动积分',time:now.toISOString()};
 const key='account:grant:A_old:'+id;
 await db(['EVAL',awardScript,3,key,'wallet:units:S001','account:ledger:S001',
  automationFingerprint(entry.actor,entry.accountId,entry.units),entry.units,JSON.stringify(entry)]);
 await assert.rejects(call('automation-preview',draft),{status:409});
 const audit=await reconcileWallet({pool,redis,env,record:true});
 assert.deepEqual(audit.issues,[]);
 const preview=await call('automation-preview',draft);
 assert.equal(preview.count,2);
 assert.equal(preview.prior,1);
 assert.equal(preview.total,4);
 await assert.rejects(call('automation-save',{...draft,digest:'stale'}),{status:409});
 await assert.rejects(service.handle({...actor,permissions:['knowledge:manage']},{actorId:actor.sub,action:'automation-status'}),{status:403});
 const submit=()=>call('automation-save',{...draft,digest:preview.digest});
 const responses=await Promise.allSettled([submit(),submit()]);
 assert.equal(responses.filter(r=>r.status==='fulfilled').length,1);
 assert.equal(responses.find(r=>r.status==='rejected').reason.status,409);
 const current=await call('automation-status');
 assert.ok(current.revision&&current.rule.enabled);
 assert.equal(await db(['GET','wallet:units:S002']),null);
 await endSchoolSession(pool,iss,session.sessionId);
 await assert.rejects(call('automation-status'),{status:401});
 lost=true;
 await service.recover();
 assert.equal(await db(['GET','wallet:units:S002']),'20000');
 assert.equal((await pool.query('SELECT * FROM teaching.wallet_automation_awards')).rowCount,0);
 await Promise.all([make().recover(),make().recover()]);
 await make().recover();
 const balance=id=>db(['GET','wallet:units:'+id]);
 for(const student of ['S001','S002','S003']){
  assert.equal(await balance(student),'20000');
  assert.equal(await db(['LLEN','account:ledger:'+student]),1);
 }
 assert.equal((await pool.query('SELECT * FROM teaching.wallet_automation_awards')).rowCount,2);
 const additional=roster(2);
 additional.accounts.push({id:'S000',role:'学生端',name:'转岗人员',enabled:true,oidcSubject:'S000'});
 await replaceRoster(pool,additional);
 await make().recover();
 assert.equal(await balance('S000'),'20000');
 now=new Date('2026-12-12T02:00:00Z');
 lost=true;
 await make().recover();
 assert.equal(await balance('S000'),'30000');
 additional.revision++;
 additional.accounts.at(-1).role='教师端';
 await replaceRoster(pool,additional);
 await walletClient({issuer:iss,pool,redis}).recover();
 await make().recover();
 assert.equal(await balance('S000'),'30000');
 assert.equal(await balance('S001'),'80000');
 assert.equal(await balance('T001'),'210000');
 assert.equal(await balance('T002'),'10000');
 const update=roster(4);
 update.accounts.push({id:'S004',role:'学生端',name:'新学生',enabled:true,oidcSubject:'S004'});
 await replaceRoster(pool,update);
 await make().recover();
 assert.equal(await balance('S004'),'30000');
 const revoked=roster(5);
 revoked.accounts.at(-1).oidcPermissions=['knowledge:manage'];
 await replaceRoster(pool,revoked);
 now=new Date('2027-01-12T02:00:00Z');
 await make().recover();
 assert.equal(await balance('S001'),'80000');
 assert.ok((await pool.query('SELECT last_issue FROM teaching.wallet_automation')).rows[0].last_issue);
 assert.deepEqual((await reconcileWallet({pool,redis,env})).issues,[]);
});
