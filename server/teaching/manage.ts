import {readFile} from 'node:fs/promises';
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
  console.log('Teaching schema is up to date.');
 }else if(command==='roster'&&path){
  const data=JSON.parse(await readFile(path,'utf8'));
  if(!process.env.SKILL_SESSION_ISSUER||data.iss!==process.env.SKILL_SESSION_ISSUER)
   throw Error('Roster issuer does not match configured school');
  const courses=await replaceRoster(pool,data);
  console.log(JSON.stringify({revision:data.revision,courseIds:Object.fromEntries(courses)}));
 }else throw Error('Expected migrate or roster <path>');
}finally{await pool.end()}
