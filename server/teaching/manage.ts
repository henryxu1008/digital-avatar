import {open,readFile} from 'node:fs/promises';
import {resolve,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {Pool} from 'pg';
import {verifyTeachingRelease} from './db.ts';
import {databaseCheckpoint,verifyCheckpoint,upgradeTeachingStore} from './recovery.ts';
import {replaceRoster} from './roster.ts';
import {operatorDatabase} from './operator-files.ts';

const [command,path]=process.argv.slice(2);
const connectionString=process.env.TEACHING_DATABASE_URL;
if(!connectionString)throw Error('TEACHING_DATABASE_URL is required');
const operator=command?.startsWith('school-');
if(operator){
 try{operatorDatabase(connectionString)}catch{throw Error('Invalid school operator database configuration')}
}
const pool=new Pool({connectionString,connectionTimeoutMillis:5000,
 ...(operator?{statement_timeout:30000,lock_timeout:5000}:{})});
if(operator)pool.on('error',()=>{
 console.error(JSON.stringify({component:'school-operator',event:'database-unavailable'}));
 process.exitCode=1;
});
async function operateSchool(){
 const {schoolOperator}=await import('./school-operator.ts');
 const issuer=await schoolOperator(pool,process.env,command==='school-stop-dispatch'?'budget':command==='school-control'?'emergency':
  command==='school-sync-policy'?'policy':command.startsWith('school-sync')?'directory':'audit');
 const file=['school-control','school-sync-policy'].includes(command);
 const query=['school-audit','school-holds'].includes(command);
 if(process.argv.length!==(path?4:3)||file&&!path||!file&&!query&&path)throw Error('Incorrect arguments');
 const input=path?JSON.parse((await readFile(path,'utf8')).replace(/^\uFEFF/,'')):undefined;
 if(command==='school-stop-dispatch'){
  const {setLimit}=await import('./ai-limits.ts');
  await setLimit(pool,issuer,{scope:'school',subject:'*',dailyCalls:0,dailyNanoUSD:0,concurrency:0});
  return {dispatchStopped:true};
 }
 if(command==='school-control'||query){
  const {controlSchool,readSchoolAudit,readSchoolHolds}=await import('./school-controls.ts');
  if(command==='school-control')return controlSchool(pool,issuer,input);
  if(command==='school-audit')return readSchoolAudit(pool,issuer,input);
  return readSchoolHolds(pool,issuer,input);
 }
 const {configureSchoolSync,schoolSyncStatus}=await import('./school-directory.ts');
 if(command==='school-sync-policy')return configureSchoolSync(pool,issuer,input);
 const {runSchoolFeed,schoolFeedStatus}=await import('./school-feed.ts');
 if(command==='school-sync')return runSchoolFeed(pool,process.env);
 if(command==='school-sync-status')return {policy:await schoolSyncStatus(pool,issuer),feed:await schoolFeedStatus(pool,issuer)};
 throw Error('Unknown school command');
}

async function databaseName(db:Pool):Promise<string>{
 return (await db.query('SELECT current_database() AS name')).rows[0].name;
}
async function record(file:string,build:()=>Promise<unknown>){
 // Reserve a new output before allowing a migration. A failed run leaves
 // an unusable file, never an old report that could be mistaken for success.
 const handle=await open(file,'wx',0o600);
 try{await handle.writeFile(JSON.stringify(await build())+'\n')}finally{await handle.close()}
}
async function recovery(){
 const extra=process.argv[4];
 if(!path||process.argv.length!==(['upgrade','rollback-check'].includes(command)?5:4))
  throw Error('Expected checkpoint <output>, verify <file>, upgrade <file> <output> or rollback-check <pair> <old migration directory>');
 if(command==='checkpoint'){
  const database=await databaseName(pool);
  const state=await databaseCheckpoint(pool);
  await record(path,async()=>({database,state}));
  console.log('Checkpoint recorded. Tables:',state.tables.length,'Sequences:',state.sequences.length);
  return;
 }
 const input=JSON.parse(await readFile(path,'utf8'));
 if(typeof input?.database!=='string'||!input.database||input.state?.format!==1)throw Error('Invalid teaching checkpoint');
 if(command==='verify'){
  await verifyCheckpoint(pool,input.state);
  console.log('Teaching checkpoint verified.');
  return;
 }
 const database=await databaseName(pool);
 if(command==='upgrade'){
  if(database===input.database)throw Error('Upgrade requires a separately named restored database');
  await verifyCheckpoint(pool,input.state);
  await record(extra,async()=>{
   await upgradeTeachingStore(pool,process.env);
   const state=await databaseCheckpoint(pool);
   return {database,state,previous:{database:input.database,state:input.state}};
  });
  console.log('Restored database upgraded. Keep the original and this paired checkpoint.');
  return;
 }
 const previous=process.env.TEACHING_ROLLBACK_DATABASE_URL;
 if(!previous||!input.previous?.state||database!==input.database)
  throw Error('Rollback check requires the upgraded database, its paired checkpoint and TEACHING_ROLLBACK_DATABASE_URL');
 const old=new Pool({connectionString:previous,connectionTimeoutMillis:5000});
 try{
  if(await databaseName(old)===database)throw Error('Rollback requires a separate database');
  await verifyTeachingRelease(old,pathToFileURL(resolve(extra)+sep));
  await verifyCheckpoint(old,input.previous.state);
  await verifyCheckpoint(pool,input.state);
  console.log('Rollback migration manifest and both PostgreSQL checkpoints match. No routing changes made. Verify other stores before cutover.');
 }finally{await old.end()}
}
try{
 if(command==='roster'||command==='ai-limit'||command==='signout'){
  const {verifyPilotDatabase}=await import('../pilot-isolation.mjs');
  await verifyPilotDatabase(process.env,pool);
 }
 if(operator){
  try{
   console.log(JSON.stringify(await operateSchool()));
  }catch{
   console.error(JSON.stringify({component:'school-operator',event:'failed'}));
   process.exitCode=1;
  }
 }else if(command==='migrate'){
  await upgradeTeachingStore(pool,process.env);
  console.log('Teaching schema is up to date.');
 }else if(['checkpoint','verify','upgrade','rollback-check'].includes(command)){
  await recovery();
 }else if(command==='studio-report'){
  const {values}=parseArgs({args:process.argv.slice(3),options:{
   days:{type:'string'},course:{type:'string'},'by-batch':{type:'boolean'},batch:{type:'string'}
  }});
  const {studioReport,studioCalls}=await import('./studio-report.ts');
  const issuer=process.env.SKILL_SESSION_ISSUER||'';
  if(values.batch!==undefined&&Object.keys(values).length>1)throw Error('Use --batch on its own');
  const report=values.batch!==undefined?await studioCalls(pool,issuer,values.batch):await studioReport(pool,issuer,{
   days:Number(values.days??7),courseId:values.course===undefined?undefined:Number(values.course),byBatch:values['by-batch']
  });
  console.log(JSON.stringify(report,null,2));
 }else if(command==='ai-report'||command==='ai-limit'){
  const issuer=process.env.SKILL_SESSION_ISSUER;
  if(!issuer?.trim())throw Error('SKILL_SESSION_ISSUER is required');
  // Never print a JSON fragment, account subject or PostgreSQL error detail.
  if(command==='ai-limit'){
   if(!path||process.argv.length!==4)throw Error('Expected ai-limit <rule.json>');
   try{
    const {setLimit}=await import('./ai-limits.ts');
    const rule=JSON.parse((await readFile(path,'utf8')).replace(/^\uFEFF/,''));
    await setLimit(pool,issuer,rule);
    console.log(JSON.stringify({updated:true}));
   }catch{throw Error('AI limit update failed. Check the rule file and database configuration.')}
  }else{
   try{
    const {values,tokens}=parseArgs({args:process.argv.slice(3),tokens:true,options:{
     days:{type:'string'},exceptions:{type:'boolean'},budgets:{type:'boolean'},
     'open-work':{type:'boolean'},after:{type:'string'},
     statement:{type:'string'},project:{type:'string'},'utc-day':{type:'string'},
     'openai-api':{type:'boolean'},'openai-export':{type:'string'}
    }});
    if(tokens.length!==Object.keys(values).length)throw Error('Duplicate option');
    if(values['open-work']||values.after!==undefined){
     if(!values['open-work']||Object.keys(values).some(k=>!['open-work','after'].includes(k)))throw Error('Invalid open work options');
     const {aiOpenWork}=await import('./studio-report.ts');
     console.log(JSON.stringify(await aiOpenWork(pool,issuer,values.after),null,2));
    }else if(values['openai-api']||values['openai-export']!==undefined){
     if(!values.project||!values['utc-day']||Object.keys(values).length!==3||
        !(values['openai-api']||values['openai-export']))throw Error('Incomplete provider scope');
     const {reconcileOpenAI}=await import('./openai-report.ts');
     const result=await reconcileOpenAI(pool,process.env,values.project,values['utc-day'],values['openai-export']);
     console.log(JSON.stringify(result,null,2));
     if(!result.totalsMatch)process.exitCode=2;
    }else if(values.statement!==undefined||values.project!==undefined||values['utc-day']!==undefined){
     if(!values.statement||!values.project||!values['utc-day']||Object.keys(values).length!==3)
      throw Error('Incomplete statement scope');
     const {compareOpenAIStatement}=await import('./ai-statement.ts');
     const statement=JSON.parse((await readFile(values.statement,'utf8')).replace(/^\uFEFF/,''));
     const result=await compareOpenAIStatement(pool,issuer,values.project,values['utc-day'],statement);
     console.log(JSON.stringify(result,null,2));
     if(!result.totalsMatch)process.exitCode=2;
    }else if(values.budgets){
     if(Object.keys(values).length!==1)throw Error('Use --budgets on its own');
     const {aiBudgets}=await import('./ai-limits.ts');
     console.log(JSON.stringify(await aiBudgets(pool,issuer),null,2));
    }else{
     const {aiReport}=await import('./studio-report.ts');
     console.log(JSON.stringify(await aiReport(pool,issuer,{
      days:Number(values.days??7),exceptions:values.exceptions
     }),null,2));
    }
   }catch{throw Error('AI report failed. Check database configuration and use [--days 1..365] [--exceptions], --open-work [--after <uuid>], --budgets or (--statement <file> | --openai-export <dir> | --openai-api) --project <id> --utc-day YYYY-MM-DD.')}
  }
 }else if(command==='signout'){
  const issuer=process.env.SKILL_SESSION_ISSUER;
  if(!issuer||process.env.PILOT_ISOLATION!=='true'||!process.env.SCHOOL_OIDC_ISSUER||
     !path||process.argv.length!==4||!/^[-\w.:]{1,128}$/.test(path))throw Error('Expected signout <school-account-id> on the bound OIDC site');
  try{
   const {revokeSchoolSessions}=await import('./school-sessions.ts');
   console.log(JSON.stringify({revoked:await revokeSchoolSessions(pool,issuer,path)}));
  }catch{throw Error('School signout failed. Check the active release and account.')}
 }else if(command==='roster'&&path){
  const data=JSON.parse(await readFile(path,'utf8'));
  if(!process.env.SKILL_SESSION_ISSUER||data.iss!==process.env.SKILL_SESSION_ISSUER)
   throw Error('Roster issuer does not match configured school');
  const courses=await replaceRoster(pool,data);
  console.log(JSON.stringify({revision:data.revision,courseIds:Object.fromEntries(courses)}));
 }else throw Error('Expected migrate, checkpoint, verify, upgrade, rollback-check, studio-report, ai-report, ai-limit, signout or roster');
}finally{await pool.end()}
