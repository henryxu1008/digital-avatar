import type {Me} from '../shared/teaching-api.ts';
import {canonicalJson} from '../shared/canonical-json.ts';
import {schoolSandboxTransport} from './school-sandbox-transport.ts';
import {reserveOperation,fingerprintOf} from './operation-receipt.ts';
import {cancelExecution,loadExecutionSnapshot,submitExecution} from './execution-service.ts';
import type {ExecutionBackend,ExecutionReceipt} from './execution-service';

export async function runRemoteSkillScript(principalId:string,token:string,backend:ExecutionBackend,script:string,input:string,signal:AbortSignal,school?:Me):Promise<ExecutionReceipt>{
 if(!school&&(!token.trim()||token.length>512))throw Error('请输入执行服务令牌');
 let parameters:Record<string,unknown>;
 try{const p=JSON.parse(input);if(!p||typeof p!=='object'||Array.isArray(p)||input.length>8000)throw Error();parameters=p}catch{throw Error('测试输入必须为 JSON 对象')}
 if(signal.aborted)throw Error('已停止试运行');
 const transport:typeof fetch=school?schoolSandboxTransport(school):(url,init={})=>{const headers=new Headers(init.headers);headers.set('Authorization','Bearer '+token.trim());return fetch(url,{...init,headers,signal:AbortSignal.timeout(10000)})};
 const started=Date.now();
 const available=await loadExecutionSnapshot(principalId,transport);
 if(!available.backends.includes(backend))throw Error('执行服务尚未开放此环境');
 if(signal.aborted)throw Error('已停止试运行');
 const digest=await fingerprintOf(school?canonicalJson({issuer:school.school,role:school.role,principalId,backend,script,parameters}):{principalId,backend,script,parameters});
 const intent=await reserveOperation('skill-preview/v1/'+digest,started);
 signal.throwIfAborted();
 const submitted=await submitExecution(principalId,{idempotencyKey:intent.id,backend,workspace:'临时实例',script,parameters},transport);
 const id=submitted.submittedTaskId;if(!id)throw Error('执行服务未返回任务编号');
 const stop=async()=>{try{await cancelExecution(principalId,id,transport)}catch{/* Service enforces its own deadline. */}};
 try{
  const deadline=Date.now()+120000;
  while(Date.now()<deadline){
   if(signal.aborted)throw Error('已停止试运行');
   const snapshot=await loadExecutionSnapshot(principalId,transport),task=snapshot.receipts.find(r=>r.id===id);
   if(!task)throw Error('执行回执已失效');
   if(!['待执行','执行中'].includes(task.status))await intent.confirm();
   if(task.status==='已完成')return task;
   if(!['待执行','执行中'].includes(task.status))throw Error(task.error||task.status);
   await new Promise(resolve=>setTimeout(resolve,700));
  }
  throw Error('等待执行回执超时');
 }catch(e){if(signal.aborted)await stop();throw e}
}
