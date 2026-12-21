import {createHash,randomUUID,timingSafeEqual} from 'node:crypto';
import {readFile,writeFile,rename,mkdir} from 'node:fs/promises';
import {dirname,isAbsolute,resolve} from 'node:path';

const digest=s=>createHash('sha256').update(s).digest();
const roles=['教师端','学生端','访客端'];
const safePoints=n=>Number.isFinite(n)&&n>=0&&Number.isSafeInteger(Math.round(n*10000))&&Math.round(n*10000)/10000===n;
function validSnapshot(s){
 if(!s||!['users','visitors','classes','courses'].every(k=>Array.isArray(s[k])&&s[k].length<=100000))return false;
 const id=x=>typeof x==='string'&&x.length>0&&x.length<=200;
 const unique=a=>new Set(a.map(x=>x.id)).size===a.length;
 return s.users.every(u=>u&&id(u.id)&&typeof u.name==='string'&&u.name.length<=200&&roles.slice(0,2).includes(u.role)&&['启用','停用'].includes(u.status)&&
   (u.major===undefined||typeof u.major==='string'&&u.major.length<=200)&&(u.createdAt===undefined||typeof u.createdAt==='string'))&&unique(s.users)&&
  s.visitors.every(u=>u&&id(u.id)&&typeof u.name==='string'&&u.name.length<=200&&(u.status===undefined||['启用','停用'].includes(u.status))&&(u.createdAt===undefined||typeof u.createdAt==='string'))&&unique(s.visitors)&&
  s.classes.every(c=>c&&id(c.id)&&typeof c.teacherId==='string'&&(!c.teacherIds||Array.isArray(c.teacherIds)&&c.teacherIds.every(id))&&Array.isArray(c.studentIds)&&c.studentIds.every(id))&&unique(s.classes)&&
  s.courses.every(c=>c&&Number.isSafeInteger(c.id)&&typeof c.name==='string'&&c.name.length<=200&&id(c.classId)&&
   (c.courseGroupId===undefined||id(c.courseGroupId))&&(c.teachingStatus===undefined||['未开始','进行中','已结束'].includes(c.teachingStatus))&&
   ['teachingStartDate','teachingEndDate'].every(k=>c[k]===undefined||typeof c[k]==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(c[k])))&&unique(s.courses);
}
function validAwards(a){
 return Array.isArray(a)&&a.length<=500000&&a.every(x=>x&&typeof x.id==='string'&&x.id.startsWith('auto:')&&x.id.length<=1000&&
  typeof x.accountId==='string'&&roles.includes(x.role)&&['registration','monthly','special'].includes(x.kind)&&Number.isSafeInteger(Math.round(x.amount*10000))&&x.amount>0&&Math.round(x.amount*10000)/10000===x.amount&&
  Number.isFinite(Date.parse(x.createdAt))&&typeof x.ruleVersion==='string'&&typeof x.period==='string'&&Array.isArray(x.lines)&&
  x.lines.every(l=>l&&typeof l.label==='string'&&l.label.length<=500&&safePoints(l.amount)&&(l.courseKey===undefined||typeof l.courseKey==='string'))&&
  x.lines.reduce((n,l)=>n+Math.round(l.amount*10000),0)===Math.round(x.amount*10000))&&
  new Set(a.map(x=>x.id)).size===a.length;
}

// A single-process scheduler. Persisted receipts are the deduplication source across restarts.
export function createCreditAutomationService({env=process.env,clock=()=>new Date()}={}){
 const token=env.CREDIT_AUTOMATION_TOKEN,file=env.CREDIT_AUTOMATION_STATE;
 if(!token&&!file)return null;
 if(!token||token.length<32||!file||!isAbsolute(file))throw Error('自动发放需要至少 32 字符的管理令牌和绝对状态文件路径');
 const target=resolve(file),expected=digest(token);
 let state,engine,queue=Promise.resolve(),timer,runtimeError;
 const serial=fn=>{const result=queue.then(fn);queue=result.catch(()=>{});return result};
 async function load(){
  if(state)return;
  engine=await import('../src/credit-automation-engine.ts');
  try{const loaded=JSON.parse(await readFile(target,'utf8'));if(loaded.schema!==1||!validAwards(loaded.awards)||loaded.snapshot&&!validSnapshot(loaded.snapshot)||loaded.rule&&engine.automationRuleIssues(loaded.rule).length)throw Error('自动发放状态文件无效');state=loaded}
  catch(e){if(e.code!=='ENOENT')throw e;state={schema:1,revision:'',awards:[],issues:[]}}
 }
 async function persist(next){
  await mkdir(dirname(target),{recursive:true});
  const tmp=target+'.'+randomUUID()+'.tmp';
  await writeFile(tmp,JSON.stringify(next),{mode:0o600});await rename(tmp,target);state=next;
 }
 async function tick(){
  await load();if(!state.rule?.enabled||!state.snapshot)return;
  const now=clock(),plan=engine.planCreditAutomation(state.snapshot,state.rule,state.awards,now);
  const issues=plan.issues;
  if(issues.length){if(JSON.stringify(issues)!==JSON.stringify(state.issues))await persist({...state,issues,lastChecked:now.toISOString()});return}
  if(plan.awards.length||state.issues?.length)await persist({...state,awards:[...plan.awards,...state.awards],issues:[],lastRun:now.toISOString()});
 }
 function status(){return {configured:true,revision:state.revision,enabled:!!state.rule?.enabled,updatedAt:state.updatedAt,lastRun:state.lastRun,issues:[...(state.issues||[]),...(runtimeError?['调度执行失败，请检查服务日志和状态文件权限。']:[])],awards:state.awards}}
 async function handle(req){
  const supplied=req.headers.authorization||'',match=/^Bearer (.+)$/.exec(supplied);
  if(!match||!timingSafeEqual(digest(match[1]),expected))return {status:401,data:{error:'需要有效的自动发放管理令牌'}};
  if(!['GET','POST'].includes(req.method))return {status:405,data:{error:'请求方式无效'}};
  let body;
  if(req.method==='POST'){
   let size=0;const chunks=[];
   for await(const chunk of req){size+=chunk.length;if(size>8*1024*1024)return {status:413,data:{error:'配置数据过大'}};chunks.push(chunk)}
   try{body=JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{return {status:400,data:{error:'JSON 无效'}}}
  }
  return serial(async()=>{
   await load();
   if(req.method==='GET')return {status:200,data:status()};
   if(!['publish','pause'].includes(body?.action))return {status:400,data:{error:'未知操作'}};
   if(body.revision!==state.revision)return {status:409,data:{error:'服务端配置已更新，请重新读取状态'}};
   if(body.action==='pause'){
    if(state.rule?.enabled)await persist({...state,rule:{...state.rule,enabled:false},revision:randomUUID(),issues:[],updatedAt:clock().toISOString()});
    return {status:200,data:status()};
   }
   if(!validSnapshot(body.snapshot)||!validAwards(body.awards))return {status:400,data:{error:'账户、课程或发放记录格式无效'}};
   let issues;try{issues=engine.automationRuleIssues(body.rule)}catch{return {status:400,data:{error:'规则格式无效'}}}
   if(issues.length)return {status:400,data:{error:issues.join(' ')}};
   const known=new Map(state.awards.map(a=>[a.id,a]));
   if(body.awards.some(a=>known.has(a.id)&&known.get(a.id).amount!==a.amount))return {status:409,data:{error:'本地与服务端同编号金额不同，请核对账本'}};
   for(const a of body.awards)if(!known.has(a.id))known.set(a.id,a);
   await persist({...state,revision:randomUUID(),snapshot:body.snapshot,rule:body.rule,awards:[...known.values()],issues:[],updatedAt:clock().toISOString()});
   await tick();return {status:200,data:status()};
  });
 }
 function scheduledCheck(){
  void serial(async()=>{try{await tick();runtimeError=false}catch(e){if(!runtimeError)console.error('自动积分调度失败，请检查状态文件和服务配置。');runtimeError=true}}).catch(()=>{});
 }
 function start(){if(timer)return;scheduledCheck();timer=setInterval(scheduledCheck,60000);timer.unref()}
 function stop(){if(timer)clearInterval(timer);timer=undefined}
 return {handle,start,stop,tick:()=>serial(tick)};
}
