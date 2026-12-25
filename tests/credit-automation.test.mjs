import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import http from 'node:http';
import {defaultCreditAutomation,planCreditAutomation,automationRuleIssues,withoutRetiredCreditSettings} from '../src/credit-automation-engine.ts';
import {createCreditAutomationService} from '../server/credit-automation.mjs';

const now=new Date('2026-12-15T02:00:00Z');
const snapshot={
 users:[
  {id:'T1',name:'教师一',role:'教师端',status:'启用'},
  {id:'T2',name:'教师二',role:'教师端',status:'启用'},
  {id:'S1',name:'学生一',role:'学生端',status:'启用',major:'经济',createdAt:'2026-12-15T00:00:00Z'},
  {id:'S2',name:'学生二',role:'学生端',status:'停用'}
 ],
 visitors:[{id:'V1',name:'访客',status:'启用',createdAt:'2026-12-10T00:00:00Z'}],
 classes:[{id:'C1',teacherId:'T1',teacherIds:['T1','T2'],studentIds:['S1','S2']},{id:'C2',teacherId:'T1',studentIds:['S1']}],
 courses:[{id:1,courseGroupId:'G1',name:'经济学',classId:'C1',teachingStatus:'进行中'},
  {id:2,courseGroupId:'G1',name:'经济学',classId:'C2',teachingStatus:'进行中'}]
};
function rule(){
 return {...defaultCreditAutomation(),enabled:true,effectiveDate:'2026-12-01',day:1,version:'v1',
  registration:{教师端:0,学生端:20,访客端:5},monthly:{教师端:10,学生端:10,访客端:10},
  teacherCourse:100,teacherClass:20,teacherStudent:4,studentCourse:30};
}
test('按课程去重、共同授课均分、仅计算启用账户并使用默认修读积分',()=>{
 const p=planCreditAutomation(snapshot,rule(),[],now);
 const total=id=>p.awards.filter(a=>a.accountId===id).reduce((n,a)=>n+a.amount,0);
 assert.equal(total('T1'),10+100+10+20+4);
 assert.equal(total('T2'),10+50+10+2);
 assert.equal(total('S1'),20+10+30);assert.equal(total('S2'),0);
 assert.equal(total('V1'),5+10);
 assert.equal(planCreditAutomation(snapshot,rule(),p.awards,now).awards.length,0);
});
test('旧版高级配置阻止执行，清理后须重新启用',()=>{
 const r=rule();r.monthlyBudget=1;
 const p=planCreditAutomation(snapshot,r,[],now);assert.match(p.issues[0],/旧版特殊规则/);assert.equal(p.awards.length,0);
 delete r.monthlyBudget;
 const first=planCreditAutomation(snapshot,r,[],now);
 const next=planCreditAutomation(snapshot,r,first.awards,new Date('2027-01-02T00:00:00Z'));
 assert.ok(next.awards.length);assert.ok(next.awards.every(a=>a.kind==='monthly'));
});
test('生效日、发放日、折算和无效规则',()=>{
 const r=rule();r.day=20;r.prorateNewAccounts=true;
 const p=planCreditAutomation(snapshot,r,[],now);
 assert.ok(p.awards.every(a=>a.kind!=='monthly'));
 r.day=1;const q=planCreditAutomation(snapshot,r,[],now);
 assert.equal(q.awards.find(a=>a.accountId==='S1'&&a.kind==='monthly').lines[0].amount,5.4839);
 r.day=29;assert.ok(automationRuleIssues(r).length);
});

test('旧课程和专业费率停用，清理后使用统一修读积分',()=>{
 const old={...rule(),courseRates:{G1:50},majorRates:{经济:40}};
 const blocked=planCreditAutomation(snapshot,old,[],now);
 assert.equal(blocked.awards.length,0);assert.ok(blocked.issues.length);
 const clean=withoutRetiredCreditSettings(old);
 assert.equal(clean.enabled,false);assert.deepEqual(clean.courseRates,{});assert.deepEqual(clean.majorRates,{});
 const plan=planCreditAutomation(snapshot,{...clean,enabled:true},[],now);
 assert.equal(plan.awards.find(a=>a.accountId==='S1'&&a.kind==='monthly').amount,40);
 assert.deepEqual(old.courseRates,{G1:50});
});
test('同班多课程的班级积分按课程均分，排序不会改变预算归属',()=>{
 const s=structuredClone(snapshot);s.courses.push({id:3,courseGroupId:'G2',name:'另一课程',classId:'C1'});
 const r=rule();r.teacherCourse=0;r.teacherStudent=0;r.teacherClass=1;r.monthly={教师端:0,学生端:0,访客端:0};
 const allocations=cs=>planCreditAutomation({...s,courses:cs},r,[],now).awards.find(a=>a.accountId==='T2'&&a.kind==='monthly').lines
  .filter(l=>l.amount>0).map(l=>[l.courseKey,l.amount]).sort();
 assert.deepEqual(allocations(s.courses),[['G1',0.25],['G2',0.25]]);
 assert.deepEqual(allocations([...s.courses].reverse()),allocations(s.courses));
});
test('历史调度停止并保留凭据，禁止重新发布',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'credit-auto-')),env={CREDIT_AUTOMATION_TOKEN:'x'.repeat(32),CREDIT_AUTOMATION_STATE:join(dir,'state.json')};
 const awards=planCreditAutomation(snapshot,rule(),[],now).awards;
 await writeFile(env.CREDIT_AUTOMATION_STATE,JSON.stringify({schema:1,revision:'old',rule:rule(),snapshot,awards,issues:[]}));
 let service=createCreditAutomationService({env,clock:()=>now});
 const server=http.createServer(async(req,res)=>{try{const out=await service.handle(req);res.writeHead(out.status,{'Content-Type':'application/json'});res.end(JSON.stringify(out.data))}catch{res.writeHead(500);res.end()}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const url='http://127.0.0.1:'+server.address().port;
 const call=(body,token=env.CREDIT_AUTOMATION_TOKEN)=>fetch(url,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
 try{
  assert.equal((await call(null,'bad')).status,401);
  const initial=await (await call()).json();assert.equal(initial.enabled,false);assert.equal(initial.awards.length,awards.length);
  const request={action:'publish',revision:initial.revision,rule:rule(),snapshot,awards:[]};
  assert.equal((await call(request)).status,410);
  service.stop();service=createCreditAutomationService({env,clock:()=>now});
  const restored=await (await call()).json();assert.equal(restored.awards.length,awards.length);
  assert.equal(new Set(restored.awards.map(a=>a.id)).size,restored.awards.length);
  assert.equal((await call({action:'pause',revision:'stale'})).status,409);
  const paused=await (await call({action:'pause',revision:restored.revision})).json();
  assert.equal(paused.enabled,false);
  assert.equal(paused.awards.length,restored.awards.length);
  assert.equal((await (await call()).json()).awards.length,paused.awards.length);
 }finally{service.stop();await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true})}
});
