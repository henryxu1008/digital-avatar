import {createHash,randomUUID} from 'node:crypto';
import {automationAwardId,automationRuleIssues,defaultCreditAutomation,planCreditAutomation} from '../src/credit-automation-engine.ts';
import {inTransaction,lockRoster,lockSchool} from './teaching/db.ts';
import {syncMode} from './teaching/school-sessions.ts';
import {creditAdmin} from './teaching/context.ts';
import {awardScript} from './wallet-scripts.mjs';
import {automationFingerprint,automationId,checkAutomationHandover} from './automation-handover.mjs';
import {redisClient} from './redis-client.mjs';

const operator='wallet-automation';
const fail=(status,message)=>{throw Object.assign(Error(message),{status})};
const roles=['教师端','学生端'];
const units=amount=>Math.round(amount*10000);
const period=a=>a.kind==='registration'?'once':a.period;
const checksum=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function parseRule(input){
 const issues=automationRuleIssues(input);
 if(issues.length)fail(400,issues.join(' '));
 if(input.registration.访客端||input.monthly.访客端)fail(400,'当前学校目录没有可信访客名单。');
 const rule=defaultCreditAutomation();
 for(const key of ['enabled','effectiveDate','day','includeExistingRegistration','prorateNewAccounts',
  'teacherCourse','teacherClass','teacherStudent','studentCourse'])rule[key]=input[key];
 for(const role of roles)for(const key of ['registration','monthly'])rule[key][role]=input[key][role];
 return rule;
}

// Do not transfer browser directory snapshots, client-side receipts or
// bearer tokens into the worker. Read the roster under its import lock.
async function directory(client,iss,oidc){
 const users=await client.query(`SELECT a.id,a.role,a.name,'启用' AS status,a.registered_at AS "createdAt"
  FROM teaching.accounts a
  WHERE a.iss=$1 AND a.enabled AND a.role IN ('教师端','学生端')
   AND (NOT $2::boolean OR EXISTS (SELECT 1 FROM teaching.school_identities i
    WHERE i.iss=a.iss AND i.account_id=a.id AND i.active))
   AND NOT EXISTS (SELECT 1 FROM teaching.school_holds h WHERE h.iss=a.iss AND h.active AND h.target=a.id)
  ORDER BY a.id`,[iss,oidc]);
 const classes=await client.query(`SELECT c.id,'' AS "teacherId",
  array(SELECT m.account_id FROM teaching.class_members m WHERE m.iss=c.iss AND m.class_id=c.id) AS "studentIds"
  FROM teaching.classes c WHERE c.iss=$1`,[iss]);
 const courses=await client.query(`SELECT c.course_id AS id,c.class_id AS "classId",c.name,
  c.group_id AS "courseGroupId",
  array(SELECT t.teacher_id FROM teaching.course_teachers t WHERE t.iss=c.iss AND t.course_id=c.course_id) AS "teacherIds"
  FROM teaching.courses c WHERE c.iss=$1 AND c.linked AND c.phase='进行中' ORDER BY c.course_id`,[iss]);
 return {users:users.rows,classes:classes.rows,courses:courses.rows,visitors:[]};
}

async function authorized(client,iss,actor,oidc){
 const result=await client.query(`SELECT 1 WHERE NOT EXISTS (
   SELECT 1 FROM teaching.school_holds h WHERE h.iss=$1 AND h.active AND h.target IN ('',$2))
  AND NOT EXISTS (SELECT 1 FROM teaching.school_sync_policy p WHERE p.iss=$1 AND ${syncMode()}<>'current')
  AND (NOT $3::boolean OR EXISTS (
   SELECT 1 FROM teaching.school_identities i JOIN teaching.accounts a ON i.iss=a.iss AND i.account_id=a.id
   WHERE i.iss=$1 AND a.id=$2 AND a.enabled AND a.role='管理端' AND i.active AND 'credits:manage'=ANY(i.permissions)))`,
 [iss,actor,oidc]);
 return !!result.rowCount;
}

async function plan(client,iss,oidc,rule,audit,now,check){
 const {rows}=await client.query(`SELECT actor,business_id,account_id,delta_units
  FROM teaching.wallet_shadow_entries
  WHERE iss=$1 AND run_id=$2 AND source='account' AND kind='grant' AND business_id LIKE 'auto:%'
  UNION SELECT $3,business_id,account_id,delta_units FROM teaching.wallet_automation_awards WHERE iss=$1`,
 [iss,audit,operator]);
 if(check&&!await checkAutomationHandover(check,rows))fail(409,'自动发放历史凭据与核账结果不一致，请冻结旧调度后重新核账。');
 const seen=new Map(rows.map(row=>[row.business_id,row.account_id]));
 // A crash after the wallet commit can leave a grant without its scheduler
 // record. If the account has since changed roles, the old browser would
 // generate a different ID. Never dispatch its replacement before resolving
 // the original. An unchanged ID can safely use the wallet's proof lookup.
 const {rows:pending}=await client.query(`SELECT DISTINCT i.business_id FROM teaching.wallet_intents i
  LEFT JOIN teaching.wallet_confirmations c USING (iss,attempt)
  WHERE i.iss=$1 AND i.kind='grant' AND i.business_id LIKE 'auto:%' AND c.applied IS DISTINCT FROM false
  AND NOT EXISTS (SELECT 1 FROM teaching.wallet_automation_awards a WHERE a.iss=i.iss AND a.business_id=i.business_id)`,[iss]);
 const unresolved=new Set(pending.map(row=>row.business_id));
 const result=planCreditAutomation(await directory(client,iss,oidc),rule,[],now);
 if(result.issues.length)fail(400,result.issues.join(' '));
 const awards=result.awards.filter(a=>!roles.some(role=>{
  const id=automationId(automationAwardId(a.kind,period(a),role,a.accountId));
  if(role!==a.role&&unresolved.has(id))return true;
  const account=seen.get(id);
  if(account&&account!==a.accountId)fail(409,'发放凭据与收款账户不匹配。');
  return !!account;
 }));
 return {awards,period:result.period,prior:rows.length};
}

export function createWalletAutomation({env=process.env,redis,teachingPool,clock=()=>new Date()}={}){
 const iss=env.SKILL_SESSION_ISSUER,oidc=!!env.SCHOOL_OIDC_ISSUER;
 const db=()=>redis??=redisClient(env);
 const state=async client=>(await client.query('SELECT * FROM teaching.wallet_automation WHERE iss=$1',[iss])).rows[0];
 const latest=async client=>(await client.query(`SELECT run_id,ok,block_all,blocked_accounts
  FROM teaching.wallet_audits WHERE iss=$1 ORDER BY created_at DESC LIMIT 1`,[iss])).rows[0];
 const status=row=>({revision:row?.revision??'',rule:row?.rule??defaultCreditAutomation(),updatedAt:row?.updated_at,
  lastCheck:row?.last_check,issue:row?.last_issue});
 async function handle(actor,body){
  if(!iss||!teachingPool||!env.TEACHING_DATABASE_URL)fail(503,'后台发放需要连接教学数据库。');
  if(actor.iss!==iss||body.actorId!==actor.sub||!creditAdmin(actor)&&
    (oidc||actor.role!=='管理端'||!actor.permissions?.includes('*')))fail(403,'无积分规则管理权限。');
  return inTransaction(await teachingPool(),async client=>{
   if(body.action!=='automation-status')
    await client.query("SELECT pg_advisory_xact_lock(hashtext('wallet-automation'),hashtext($1))",[iss]);
   if(oidc)await lockSchool(client,actor);
   else if(!await lockRoster(client,iss))fail(409,'请先导入学校目录。');
   const saved=await state(client);
   if(body.action==='automation-status')return status(saved);
   if(!['automation-preview','automation-save'].includes(body.action))fail(400,'发放操作无效。');
   if(body.revision!==(saved?.revision??''))fail(409,'规则已更新，请重新核对。');
   const rule=parseRule(body.rule);
   if(!rule.enabled&&!saved)fail(409,'暂无需停用的规则。');
   let run=saved?.run_id;
   if(rule.enabled){
    const audit=await latest(client);
    if(!audit?.ok)fail(409,'请先冻结旧调度并完成全量核账。');
    if(!await authorized(client,iss,actor.sub,oidc))fail(403,'当前授权已暂停。');
    run=audit.run_id;
    const {awards,period,prior}=await plan(client,iss,oidc,rule,run,clock(),db());
    const digest=checksum([iss,actor.sub,body.revision,rule,run,period,awards.map(a=>[a.id,units(a.amount)])]);
    if(body.action==='automation-preview'){
     const summary={period,prior,digest,count:awards.length,total:awards.reduce((sum,a)=>sum+units(a.amount),0)/10000};
     if(!body.details)return summary;
     const query=String(body.details.query??'').slice(0,200).toLowerCase(),role=body.details.role;
     const filtered=awards.filter(a=>(!role||a.role===role)&&(!query||[a.accountId,...a.lines.map(l=>l.label)].join(' ').toLowerCase().includes(query)));
     const page=Math.max(0,Math.min(Math.ceil(filtered.length/10)-1,Number(body.details.page)||0));
     return {...summary,accounts:new Set(awards.map(a=>a.accountId)).size,matched:filtered.length,
      awards:filtered.slice(page*10,page*10+10)};
    }
    if(body.digest!==digest)fail(409,'预览或发放范围已变化，请重新核对。');
   }else if(body.action!=='automation-save')fail(400,'请先启用待核对规则。');
   rule.version=randomUUID();
   const {rows}=await client.query(`INSERT INTO teaching.wallet_automation AS s (iss,revision,actor,rule,run_id)
    VALUES($1,$2,$3,$4,$5) ON CONFLICT(iss) DO UPDATE SET revision=excluded.revision,
    actor=excluded.actor,rule=excluded.rule,run_id=excluded.run_id,updated_at=clock_timestamp(),last_issue=NULL
    RETURNING *`,[iss,rule.version,actor.sub,rule,run]);
   return status(rows[0]);
  });
 }

 async function apply(client,row,award){
  const id=automationId(award.id),accountId=award.accountId,amount=units(award.amount);
  const entry={id,actor:operator,accountId,units:amount,kind:'grant',note:'自动积分',time:award.createdAt};
  const result=await db()(['EVAL',awardScript,3,'account:grant:'+operator+':'+id,'wallet:units:'+accountId,
   'account:ledger:'+accountId,automationFingerprint(operator,accountId,amount),amount,JSON.stringify(entry)]);
  if(![1,2].includes(Number(result)))return false;
  await client.query(`INSERT INTO teaching.wallet_automation_awards
   (iss,business_id,account_id,kind,period,delta_units,revision,actor,detail) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
  [iss,id,accountId,award.kind,period(award),amount,row.revision,row.actor,award]);
  return true;
 }

 async function recover(){
  if(!iss||!teachingPool||!env.TEACHING_DATABASE_URL)return;
  return inTransaction(await teachingPool(),async client=>{
   const lock=await client.query("SELECT pg_try_advisory_xact_lock(hashtext('wallet-automation'),hashtext($1)) AS held",[iss]);
   if(!lock.rows[0].held)return;
   const row=await state(client);
   if(!row?.rule.enabled||!await lockRoster(client,iss))return;
   const save=async issue=>{await client.query(`UPDATE teaching.wallet_automation SET last_check=clock_timestamp(),last_issue=$2 WHERE iss=$1`,[iss,issue])};
   if(!await authorized(client,iss,row.actor,oidc))return save('当前授权已暂停。');
   const audit=await latest(client);
   if(!audit||audit.block_all)return save('请先冻结旧调度并完成全量核账。');
   const scope=new Set(audit.blocked_accounts);
   const {awards}=await plan(client,iss,oidc,row.rule,row.run_id,clock());
   // Bound each turn. A lost response causes the original grant and its
   // fingerprint to be checked on the next tick, never a replacement ID.
   let issue=null,remaining=128;
   const until=Date.now()+15000;
   for(const award of awards){
    if(scope.has(award.accountId)){issue='部分账户需核账。';continue}
    if(!remaining--||Date.now()>until)break;
    try{if(!await apply(client,row,award))issue='部分账户需核账。'}
    catch{issue='发放结果待核对，后台将按原编号重试。';break}
   }
   return save(issue);
  });
 }
 return {handle,recover};
}
