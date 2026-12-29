import {pathToFileURL} from 'node:url';
import {Pool} from 'pg';
import {z} from 'zod';
import {schoolOperator} from './school-operator.ts';
import {operatorDatabase} from './operator-files.ts';

const permission=z.enum(['view','pause','resume']);
const ticket=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/);
const positive=z.string().regex(/^[1-9][0-9]{0,15}$/).transform(Number).pipe(z.int().positive());
const command=z.union([
 z.tuple([z.literal('grant'),ticket,z.string().regex(/^[a-z][a-z0-9_]{0,62}$/),permission,positive.pipe(z.int().max(480))]),
 z.tuple([z.literal('revoke'),ticket,z.uuid()]),
 z.tuple([z.literal('view'),ticket]),
 z.tuple([z.enum(['pause','resume']),ticket,positive,positive]),
 z.tuple([z.literal('result'),z.uuid()])
]);

// The approval identity and the recipient are different PostgreSQL logins.
// No CLI argument supplies an actor, application token or connection string.
export async function modelOperation(pool:Pool,iss:string,args:string[]){
 const [action,reference,target,right,minutes]=command.parse(args);
 if(action==='grant'||action==='revoke'){
  const {rows:[row]}=await pool.query('SELECT teaching.model_approval($1,$2,$3,$4,$5,$6) AS duty',
   action==='grant'?[iss,reference,target,right,minutes,null]:[iss,reference,null,null,null,target]);
  return {duty:row.duty};
 }
 if(action==='result'){
  const {rows:[row]}=await pool.query('SELECT teaching.model_result($1,$2) AS result',[iss,reference]);
  if(!row.result)throw Error('Model result unavailable');
  return row.result;
 }
 const {rows:[row]}=await pool.query('SELECT teaching.model_request($1,$2,$3,$4,$5) AS request',
  [iss,action,reference,target??null,right??null]);
 return {request:row.request};
}

async function main(){
 const env=process.env,args=process.argv.slice(2);
 const worker=args.length===1&&args[0]==='process';
 const connectionString=worker?env.TEACHING_DATABASE_URL:env.MODEL_OPS_DATABASE_URL;
 if(!connectionString||env.OPENAI_ADMIN_KEY||(worker?env.MODEL_OPS_DATABASE_URL:env.TEACHING_DATABASE_URL))
  throw Error('Separate operator connection required');
 const pool=new Pool({connectionString:operatorDatabase(connectionString).href,max:1,connectionTimeoutMillis:5000,statement_timeout:10000});
 try{
  const iss=await schoolOperator(pool,env,worker?'worker':['grant','revoke'].includes(args[0]!)?'approval':'duty');
  if(!worker)return console.log(JSON.stringify(await modelOperation(pool,iss,args)));
  const {processModelOrder}=await import('./model-worker.ts');
  let processed=0;
  while(processed<20&&await processModelOrder(pool,env))processed++;
  console.log(JSON.stringify({processed}));
 }finally{await pool.end()}
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 main().catch(()=>{
  console.error('模型运维未完成，请核对独立授权、参数、当前工单及服务状态。');
  process.exitCode=1;
 });
}
