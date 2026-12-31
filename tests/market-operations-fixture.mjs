import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {migrate} from '../server/teaching/db.ts';
import {fail} from '../server/teaching/context.ts';
import {initializePilotDatabase} from '../server/pilot-isolation.mjs';
import {web} from './deployment-fixture.mjs';
import {pilotRuntime} from './pilot-runtime.mjs';
import {teachingDatabase} from './teaching-postgres.mjs';

export const iss='operations-test',origin='https://school.example';
export const product={productId:'painting',version:1};
export const actor=(sub,role='学生端',...permissions)=>({iss,sub,role,permissions,courseIds:[]});
export const buyer=actor('student'),other=actor('other'),seller=actor('author','教师端'),
 operator=actor('moderator','管理端','products:operate'),watcher=actor('on-call','管理端','ops:read'),
 editor=actor('editor','管理端','products:operate');
export const services={
 async visible(c,a,id,version){
  const {rows:[p]}=await c.query(`SELECT id,version,owner_id AS "ownerId",'绘画课' AS name FROM teaching.market_products
   WHERE iss=$1 AND id=$2 AND version=$3 AND state='live' FOR SHARE`,[a.iss,id,version]);
  if(!p)fail(404,'商品已下架。');
  return p;
 },
 checkText(s){if(s.includes('disallowed'))fail(400,'禁止发布。')}
};
async function seed(pool){
 await migrate(pool);
 await initializePilotDatabase({...web,PILOT_ISOLATION:'true',PILOT_SCHOOL_ID:'campus',SKILL_SESSION_ISSUER:iss,
  PILOT_BINDING_KEY:randomUUID(),SKILL_SESSION_SECRET:randomUUID(),SKILL_CONFIG_ENCRYPTION_KEY:randomUUID()},pool);
 await pool.query(`INSERT INTO teaching.schools VALUES($1,'UTC',1,'test')`,[iss]);
 for(const a of [buyer,other,seller,operator,watcher,editor])
  await pool.query(`INSERT INTO teaching.accounts (iss,id,name,role,enabled) VALUES($1,$2,$2,$3,true)`,[iss,a.sub,a.role]);
 await pool.query(`INSERT INTO teaching.market_products(iss,id,owner_id,owner_role,revision,version,state)
  VALUES($1,'painting','author','教师端',1,1,'live')`,[iss]);
 await pool.query(`INSERT INTO teaching.market_versions VALUES($1,'painting',1,'绘画课','水彩','{}','test')`,[iss]);
}
export async function task(pool,state){
 const id=randomUUID(),room=randomUUID();
 await pool.query(`INSERT INTO teaching.conversations (iss,id,owner_id,owner_role,title,is_group,market)
   VALUES ($1,$2,'student','学生端','绘画',false,true)`,[iss,room]);
 await pool.query(`INSERT INTO teaching.conversation_members (iss,room_id,account_id,role) VALUES ($1,$2,'student','学生端')`,[iss,room]);
 await pool.query(`INSERT INTO teaching.conversation_tasks(id,iss,room_id,author_id,author_role,plan,message_seq,status)
   VALUES ($1,$2,$3,'student','学生端','{}',1,$4)`,[id,iss,room,state]);
 await pool.query(`INSERT INTO teaching.market_calls (iss,product_id,version,buyer_id,buyer_role,request_id,room_id,task_id,channel)
   VALUES ($1,'painting',1,'student','学生端',$2,$3,$4,'site')`,[iss,randomUUID(),room,id]);
 if(state==='completed')await pool.query(`INSERT INTO teaching.conversation_messages (iss,room_id,seq,role,author_id,body,task_id)
   VALUES($1,$2,2,'assistant','student','色彩与明暗，交付内容',$3)`,[iss,room,id]);
 return id;
}

export async function setup(t){
 const clients=[];
 t.after(()=>Promise.all(clients.map(client=>client.end())));
 const {pool,connectionString}=await teachingDatabase(t);
 await seed(pool);
 const runtime=await pilotRuntime(pool,connectionString);
 for(let i=0;i<2;i++)clients.push(new Pool({connectionString:runtime}));
 return {pool,web:clients[0],peer:clients[1]};
}
