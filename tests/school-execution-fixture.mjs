import {randomUUID,randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {createSkillExecutionHandler} from '../server/skill-execution-service.mjs';

// Keep the actual execution API, token/owner checks, SQLite receipts and
// idempotency store. Only the container runner is replaced in these UI tests.
export async function schoolExecution(t){
 const relay=randomBytes(32).toString('hex');
 let runs=0,online=true;
 const tokens={A001:randomUUID(),S001:randomUUID(),S002:randomUUID()};
 const handler=createSkillExecutionHandler({tokens,admins:['A001'],runner(input,done){
  runs++;
  if(input.script==='# wait for school cancel')return ()=>done({status:'已取消'});
  done({status:'已完成',logs:['fixture completed'],outputs:[{name:'evidence.txt',bytes:Buffer.from('school sandbox artifact')}]});
 }});
 const server=createServer((req,res)=>online?handler(req,res,req.headers['x-execution-school-relay']===relay?{owner:req.headers['x-execution-owner'],role:req.headers['x-execution-role']}:undefined):(res.writeHead(503),res.end()));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));handler.close()});
 return {tokens,availability:value=>{online=value},configuration:{origin,tokens,relay},runs:()=>runs};
}
