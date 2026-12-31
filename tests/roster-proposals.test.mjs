import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {teachingDatabase,installTeachingRelease} from './teaching-postgres.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {migrate} from '../server/teaching/db.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {configureSchoolSync,applySchoolFeed} from '../server/teaching/school-directory.ts';
import {schoolGrants} from '../server/teaching/school-grants.mjs';
import {createTeachingApp} from '../server/teaching/api.ts';
import {saveRosterProposal,listRosterProposals} from '../server/teaching/roster-proposals.ts';

const origin='https://school.test',status=n=>e=>e.status===n;
function source(revision){
 const s=teachingSnapshot(revision);
 s.accounts.push({id:'A',name:'审核员',enabled:true,role:'管理端',oidcSubject:'sub-A',oidcPermissions:['courses:read','roster:review']});
 s.accounts.push({id:'S004',name:'候选二',enabled:true,role:'学生端'},{id:'S005',name:'校外班',enabled:true,role:'学生端'});
 s.classes[0].rosterCandidateIds=['S003','S004'];
 return s;
}
function feed(s){
 return {kind:'snapshot',issuedAt:new Date().toISOString(),iss:s.iss,revision:s.revision,accounts:s.accounts,classes:s.classes,
  courses:s.courses.map(({materials,questions,resources,faqs,...r})=>r)};
}
async function role(clients,pool,url,duty){
 const name='p1_'+duty,key=randomUUID();
 await pool.query('CREATE ROLE '+name+" LOGIN PASSWORD '"+key+"'");
 await pool.query(schoolGrants(duty,name).sql);
 const u=new URL(url);u.username=name;u.password=key;
 const p=new Pool({connectionString:u.href});clients.push(p);return p;
}
test('roster proposal, review and official observation are separate transactions and authorities',async t=>{
 const clients=[];t.after(()=>Promise.all(clients.map(c=>c.end())));
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 await pool.query("CREATE SCHEMA pilot; CREATE TABLE pilot.binding(school_id text,issuer text,origin text,project_id text,tag text)");
 const s=source(1),ids=await replaceRoster(pool,s);
 const web=await role(clients,pool,connectionString,'web');
 const directory=await role(clients,pool,connectionString,'directory');
 const iss=s.iss,courseId=ids.get('AI101-C01'),sc={courseId},cl={classId:'C01'};
 const teacher={iss,sub:'T002',role:'教师端',courseIds:[courseId]};
 const admin={iss,sub:'A',role:'管理端',permissions:['courses:read','roster:review'],courseIds:[]};
 const propose=(studentIds,expectedRevision=1)=>({kind:'propose',studentIds,expectedRevision});
 const submit=(actor,scope,key,i)=>saveRosterProposal(web,actor,scope,key,i);
 const roster=()=>pool.query("SELECT account_id FROM teaching.class_members WHERE iss=$1 AND class_id='C01' ORDER BY account_id",[iss]).then(r=>r.rows.map(p=>p.account_id));
 const seen=await roster();
 await assert.rejects(submit(teacher,sc,randomUUID(),propose(['S005'])),status(409));
 await assert.rejects(submit(teacher,{courseId:ids.get('AI101-C02')},randomUUID(),propose(['S003'])),status(404));
 await assert.rejects(submit(teacher,sc,randomUUID(),propose(['S001'])),status(409));
 assert.equal((await web.query("SELECT has_table_privilege(current_user,'teaching.class_members','INSERT,DELETE,UPDATE') AS can_edit,has_table_privilege(current_user,'teaching.roster_observations','INSERT') AS mark")).rows[0].can_edit,false);
 const key=randomUUID(),p=await submit(teacher,sc,key,propose(['S003']));
 assert.deepEqual(await submit(teacher,sc,key,propose(['S003'])),p);
 await assert.rejects(submit(teacher,sc,key,propose(['S004'])),status(409));
 await assert.rejects(submit(teacher,sc,randomUUID(),propose(['S003'])),status(409));
 const q=await submit(teacher,sc,randomUUID(),propose(['S004']));
 const review={kind:'review',id:p.id,expectedRevision:1,approve:true,reason:'教师请求已核对'};
 await assert.rejects(submit({...admin,permissions:['courses:read']},cl,randomUUID(),review),status(403));
 await assert.rejects(submit(admin,{classId:'C02'},randomUUID(),review),status(409));
 await assert.rejects(submit(admin,cl,randomUUID(),{...review,expectedRevision:2}),status(409));
 const app=createTeachingApp(web,()=>admin,origin),url=origin+'/api/teaching/v1/classes/C01/roster-proposals';
 const headers={origin,'x-teaching-actor':encodeURIComponent(JSON.stringify([iss,admin.sub,admin.role])),'idempotency-key':randomUUID(),'content-type':'application/json'};
 const badReason=await app.request(url,{method:'POST',headers,body:JSON.stringify({...review,reason:' '})});
 assert.equal(badReason.status,400);
 // A blocked teacher cannot read, submit or recover a prior receipt. Approval
 // cannot be used to act for that teacher, even through a trusted non-OIDC actor.
 const hold=async(target,active,ticket)=>pool.query(`INSERT INTO teaching.school_holds(iss,target,active,ticket) VALUES($1,$2,$3,$4)
 ON CONFLICT(iss,target) DO UPDATE SET active=excluded.active,previous_ticket=teaching.school_holds.ticket,ticket=excluded.ticket`,[iss,target,active,ticket]);
 await hold(teacher.sub,true,'R-P1-HOLD');
 await assert.rejects(listRosterProposals(web,teacher,sc),status(403));
 await assert.rejects(submit(teacher,sc,key,propose(['S003'])),status(403));
 await assert.rejects(submit(admin,cl,randomUUID(),review),status(409));
 await hold(teacher.sub,false,'R-P1-RESTORE');
 await hold('',true,'R-P1-SCHOOL-HOLD');
 await assert.rejects(listRosterProposals(web,admin,cl),status(403));
 await hold('',false,'R-P1-SCHOOL-RESTORE');
 const decisionKey=randomUUID();
 assert.deepEqual(await submit(admin,cl,decisionKey,review),{id:p.id,requestId:decisionKey});
 assert.deepEqual(await submit(admin,cl,decisionKey,review),{id:p.id,requestId:decisionKey});
 assert.deepEqual(await roster(),seen);
 assert.equal((await listRosterProposals(web,teacher,sc)).items.find(row=>row.id===p.id).status,'approved');
 // Rejecting a second proposal is terminal and cannot be overwritten by a repeated review.
 await submit(admin,cl,randomUUID(),{...review,id:q.id,approve:false,reason:'待学校重新核对'});
 await assert.rejects(submit(admin,cl,randomUUID(),{...review,id:q.id}),status(409));
 await configureSchoolSync(pool,iss,{ticket:'P1-TEST',maxAgeSeconds:600});
 const s2=source(2);await applySchoolFeed(directory,iss,feed(s2));
 assert.equal((await listRosterProposals(web,teacher,sc)).items.find(row=>row.id===p.id).status,'approved');
 const s3=source(3);s3.classes[0].studentIds.push('S003');delete s3.classes[0].rosterCandidateIds;
 await applySchoolFeed(directory,iss,feed(s3));
 assert.ok((await roster()).includes('S003'));
 const effective=()=>listRosterProposals(web,admin,cl).then(l=>l.items.find(r=>r.id===p.id).status);
 assert.equal(await effective(),'effective');
 assert.equal((await listRosterProposals(web,admin,cl)).items.find(r=>r.id===q.id).status,'rejected');
 const s4=source(4);s4.courses[0].linked=false;s4.courses[0].phase='已结束';await applySchoolFeed(directory,iss,feed(s4));
 await assert.rejects(listRosterProposals(web,teacher,sc),status(404));
 assert.equal(await effective(),'effective');
 const s5=source(5);await applySchoolFeed(directory,iss,feed(s5));
 assert.equal((await listRosterProposals(web,teacher,sc)).items.length,2);
 const n=await submit(teacher,sc,randomUUID(),propose(['S004'],5));
 const s6=source(6);delete s6.classes[0].rosterCandidateIds;
 await applySchoolFeed(directory,iss,feed(s6));
 assert.equal((await listRosterProposals(web,teacher,sc)).items.find(r=>r.id===n.id).status,'stale');
 // An unsolicited partial enrollment invalidates the original pending batch, so its
 // remaining candidates are not wedged. An approved batch waits for all members.
 const s6b=source(7);await applySchoolFeed(directory,iss,feed(s6b));
 const partial=await submit(teacher,sc,randomUUID(),propose(['S003','S004'],7));
 const partialFeed=source(8);partialFeed.classes[0].studentIds.push('S003');
 await applySchoolFeed(directory,iss,feed(partialFeed));
 assert.equal((await listRosterProposals(web,teacher,sc)).items.find(r=>r.id===partial.id).status,'stale');
 const remain=await submit(teacher,sc,randomUUID(),propose(['S004'],8));
 assert.ok(remain.id);
 const ended=source(9);ended.courses[0].phase='已结束';await applySchoolFeed(directory,iss,feed(ended));
 assert.equal((await listRosterProposals(web,teacher,sc)).items.some(r=>r.id===partial.id),true);
 assert.deepEqual(await submit(teacher,sc,key,propose(['S003'])),p); // Original receipt, not a new enrollment.
 await assert.rejects(submit(teacher,sc,randomUUID(),propose(['S003'],9)),status(409));
 const s7=source(10);s7.accounts.find(r=>r.id==='A').oidcPermissions=['courses:read'];
 await applySchoolFeed(directory,iss,feed(s7));
 await assert.rejects(listRosterProposals(web,admin,cl),status(403));
 assert.deepEqual((await web.query("SELECT has_table_privilege(current_user,'teaching.roster_reviews','UPDATE,DELETE') AS edit,has_table_privilege(current_user,'teaching.roster_observations','INSERT') AS mark")).rows[0],{edit:false,mark:false});
});
test('concurrent overlapping proposals and duplicate reviews have one durable outcome',async t=>{
 const {pool}=await teachingDatabase(t);await migrate(pool);
 const s=source(1),ids=await replaceRoster(pool,s);
 const courseId=ids.get('AI101-C01'),sc={courseId},cl={classId:'C01'};
 const teacher={iss:s.iss,sub:'T002',role:'教师端',courseIds:[courseId]};
 const admin={iss:s.iss,sub:'A',role:'管理端',permissions:['courses:read','roster:review'],courseIds:[]};
 const create=studentIds=>saveRosterProposal(pool,teacher,sc,randomUUID(),{kind:'propose',studentIds,expectedRevision:1});
 const overlap=await Promise.allSettled([create(['S003']),create(['S003','S004'])]);
 const successful=overlap.filter(r=>r.status==='fulfilled'),denied=overlap.filter(r=>r.status==='rejected');
 assert.equal(successful.length,1);assert.equal(denied.length,1);assert.equal(denied[0].reason.status,409);
 const id=successful[0].value.id,key=randomUUID(),cmd={kind:'review',id,expectedRevision:1,approve:true,reason:'按学校候选核对'};
 const decide=(requestId,body)=>saveRosterProposal(pool,admin,cl,requestId,body);
 const identical=await Promise.all([decide(key,cmd),decide(key,cmd)]);
 assert.deepEqual(identical[0],identical[1]);
 await assert.rejects(decide(randomUUID(),{...cmd,approve:false}),status(409));
 assert.deepEqual((await pool.query(`SELECT
 (SELECT count(*)::int FROM teaching.roster_proposals) AS proposals,
 (SELECT count(*)::int FROM teaching.roster_reviews) AS reviews,
 (SELECT count(*)::int FROM teaching.roster_proposal_receipts) AS receipts,
 (SELECT count(*)::int FROM teaching.class_members WHERE iss=$1 AND class_id='C01' AND account_id=ANY($2::text[])) AS enrolled`,
 [s.iss,['S003','S004']])).rows[0],{proposals:1,reviews:1,receipts:2,enrolled:0});
});
test('old schema refuses a declared candidate list, but accepts legacy roster shape',async t=>{
 const {pool}=await teachingDatabase(t);await installTeachingRelease(t,pool,69);
 const s=source(1);s.accounts.find(r=>r.id==='A').oidcPermissions=['courses:read'];
 await assert.rejects(replaceRoster(pool,s),status(409));
 delete s.classes[0].rosterCandidateIds;
 assert.equal((await replaceRoster(pool,s)).size,2);
});
