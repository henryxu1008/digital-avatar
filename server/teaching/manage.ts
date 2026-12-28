import {readFile} from 'node:fs/promises';
import {parseArgs} from 'node:util';
import {Pool} from 'pg';
import {migrate} from './db.ts';
import {replaceRoster} from './roster.ts';

const [command,path]=process.argv.slice(2);
const connectionString=process.env.TEACHING_DATABASE_URL;
if(!connectionString)throw Error('TEACHING_DATABASE_URL is required');
const pool=new Pool({connectionString,connectionTimeoutMillis:5000});
try{
 if(command==='migrate'){
  await migrate(pool);
  if(process.env.STUDIO_BATCH_ENABLED==='true'){
   const {migrateStudio}=await import('./studio-batch.ts');
   await migrateStudio(pool);
  }
  console.log('Teaching schema is up to date.');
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
 }else if(command==='roster'&&path){
  const data=JSON.parse(await readFile(path,'utf8'));
  if(!process.env.SKILL_SESSION_ISSUER||data.iss!==process.env.SKILL_SESSION_ISSUER)
   throw Error('Roster issuer does not match configured school');
  const courses=await replaceRoster(pool,data);
  console.log(JSON.stringify({revision:data.revision,courseIds:Object.fromEntries(courses)}));
 }else throw Error('Expected migrate, studio-report or roster <path>');
}finally{await pool.end()}
