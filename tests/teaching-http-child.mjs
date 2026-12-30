import {createProductionServer} from '../server/production.mjs';
import {setTimeout as delay} from 'node:timers/promises';
import {createHash} from 'node:crypto';
import {createSkillGateway} from '../server/skill-gateway.mjs';

// Separate application process. Tests can crash it without restarting the DB.
process.once('message',({env,port})=>{
 // Only this test child can inject an offline model. No production flag.
 let gateway;
 if(env.P3_TEST_MODEL==='true'){
  gateway=createSkillGateway({env});
  gateway.conversation={
   models:async()=>[{modelId:91,revision:1,model:'offline-fixture',inputRate:'1',outputRate:'2'}],
   async invoke(actor,request,{begin,delta,verify}){
    const digest=createHash('sha256').update(request.input).digest('hex');
    await begin(digest);
    await delta('第一段');
    await delay(1200);
    await delta('第二段');
    await delay(600);
    await delta('已完成');
    await verify();
    return {digest,text:JSON.stringify({answer:'第一段第二段已完成',citations:JSON.parse(request.input).sources.map(s=>s.id)}),points:0.01};
   },
   async lookup(){},async ack(){}
  };
 }
 const server=createProductionServer({env,gateway,dist:process.env.TEACHING_TEST_DIST});
 server.listen(port,'127.0.0.1',()=>process.send(server.address().port));
});
