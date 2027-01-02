import {schoolExecutionChannel} from '../server/school-execution-channel.mjs';
import {createProductionServer} from '../server/production.mjs';
import {setTimeout as delay} from 'node:timers/promises';
import {createHash} from 'node:crypto';
import {createSkillGateway} from '../server/skill-gateway.mjs';

// Separate application process. Tests can crash it without restarting the DB.
process.once('message',({env,port,execution})=>{
 // Only this test child can inject an offline model. No production flag.
 let gateway;
 if(env.P3_TEST_MODEL==='true'){
  gateway=createSkillGateway({env});
  gateway.conversation={
   models:async()=>[{modelId:91,revision:1,model:'offline-fixture',inputRate:'1',outputRate:'2'}],
   async invoke(actor,request,{begin,delta,verify}){
    const digest=createHash('sha256').update(request.input).digest('hex');
    await begin(digest);
    if(request.personalStudio){
     if(env.PERSONAL_TEST_LOST_RESULT==='1')throw Error('Simulated unknown after dispatch');
     const {readPersonalOutput}=await import('../shared/personal-studio-format.mjs');
     const s=request.personalStudio;
     // Only this disposable HTTP fixture uses a deterministic local provider.
     if(!['知识卡片与学习笔记','记忆闪卡'].includes(s.kind))throw Error('Unexpected fixture kind');
     const raw=s.kind==='记忆闪卡'?Array.from({length:s.count},(_,i)=>'【卡片'+(i+1)+'】\n问题：本题的知识点'+(i+1)+'是什么？\n答案：个人学习说明'+(i+1)+'\n资料编号：D1').join('\n'):JSON.stringify({cards:Array.from({length:4},(_,i)=>({heading:'知识点'+(i+1),text:'个人学习说明'+(i+1),source:'D1',evidence:s.content.slice(0,10)}))});
     const output=readPersonalOutput(s,raw);if(!output)throw Error('Invalid fixture');
     await verify();return {digest,text:JSON.stringify({answer:JSON.stringify(output),citations:[]}),points:0.01};
    }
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
 const schoolSandboxChannel=execution&&schoolExecutionChannel({endpoint:execution.origin,origin:execution.origin,issuer:env.SKILL_SESSION_ISSUER,
  site:'disposable-test',relay:execution.relay,verified:async()=>true,bindings:JSON.stringify(Object.entries(execution.tokens).map(([subject,token])=>({
   subject,token,issuer:env.SKILL_SESSION_ISSUER,role:subject==='A001'?'管理端':'学生端'
  })))});
 const server=createProductionServer({env,gateway,schoolSandboxChannel,dist:process.env.TEACHING_TEST_DIST});
 server.listen(port,'127.0.0.1',()=>process.send(server.address().port));
});
