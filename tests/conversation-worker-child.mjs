// The parent owns a disposable Redis container. Kill this node process at
// actual job boundaries, without cleanup or a chance to edit the task row.
import {Pool} from 'pg';
import {env} from './managed-skill-fixture.mjs';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {runNextConversation} from '../server/teaching/conversation-tasks.ts';

process.once('message',async ({connectionString,checkpoint})=>{
 const pool=new Pool({connectionString});
 let seq=0;
 const pending=new Map();
 process.on('message',({seq,value})=>{
  pending.get(seq)?.(value);pending.delete(seq);
 });
 const rpc=(command)=>new Promise(resolve=>{
  pending.set(++seq,resolve);
  process.send({seq,command});
 });
 const stop=phase=>{if(phase===checkpoint)process.exit(86)};
 const redis=async cmd=>{
  const value=await rpc(cmd);
  if(cmd[0]==='EVAL'&&cmd[1].includes('-- skill-settle'))stop('debited');
  return value;
 };
 const gateway=createSkillGateway({env:{...env,TEACHING_DATABASE_URL:connectionString},teachingPool:()=>pool,redis,
  fetcher:async(url,options)=>{
   await rpc(['fixture-model',options.body]);
   stop('accepted');
   const frame=data=>'data: '+JSON.stringify({id:'chatcmpl-test',model:'gpt-5.4-mini-2026-03-17',...data})+'\n\n';
   const sources=JSON.parse(JSON.parse(options.body).messages.at(-1).content).sources;
   const text=JSON.stringify({answer:'模型响应开始，第二段已接收。',insufficient:false,basis:sources.length?'materials':'general',
    citations:sources.length?['D1']:[]});
   const parts=[text.slice(0,17),text.slice(17)].map(content=>frame({choices:[{index:0,delta:{content},finish_reason:null}]}));
   return new Response([...parts,frame({choices:[{index:0,delta:{},finish_reason:'stop'}]}),
    frame({choices:[],usage:{prompt_tokens:1000,completion_tokens:500,total_tokens:1500}}),'data: [DONE]\n\n'].join(''),
    {headers:{'Content-Type':'text/event-stream'}});
  }});
 const api=gateway.conversation;
 const config={issuer:env.SKILL_SESSION_ISSUER,allowed:async()=>true,enabled:true,gateway:{...api,
  async invoke(...args){
   stop('before');
   const paid=await api.invoke(...args);
   stop('before-save');
   return paid;
  }}};
 const processed=await runNextConversation(pool,config);
 await gateway.close();
 await pool.end();
 process.exit(processed?0:2);
});
