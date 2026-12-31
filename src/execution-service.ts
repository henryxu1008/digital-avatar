import {requestBody} from '../shared/request-limits.mjs';
// Proposed same-origin integration contract. Server authentication, isolation and execution are mandatory.
import {executionBackends,parseExecutionSnapshot,parseFilePage,record,token,file,type ExecutionFile,type ExecutionBackend,type ExecutionReceipt,type ExecutionSnapshot} from '../shared/execution-snapshot.ts';
export {executionBackends,parseExecutionSnapshot,type ExecutionFile,type ExecutionBackend,type ExecutionReceipt,type ExecutionSnapshot} from '../shared/execution-snapshot.ts';
const root='/api/learning-execution';
/** Optional per-page credential for a separately hosted execution service. */
export function executionTransport(token:string):typeof fetch{
 return (url,init={})=>{const headers=new Headers(init.headers);if(token.trim())headers.set('Authorization','Bearer '+token.trim());return fetch(url,{...init,headers})};
}
export async function loadFilePage(principalId:string,query:{before:number}|{id:string},transport:typeof fetch,signal?:AbortSignal){
 const params='before'in query?'before='+query.before:'id='+encodeURIComponent(query.id);
 const r=await request('/files?'+params,{signal},transport);
 return parseFilePage(await r.json(),principalId);
}
export function availableExecutionFiles(snapshot:ExecutionSnapshot|null){
 return snapshot?.ownedFiles?.filter(f=>f.available)??snapshot?.receipts.flatMap(t=>t.files)??[];
}
async function request(path:string,init:RequestInit={},transport:typeof fetch=fetch){
 const res=await transport(root+path,{...init,credentials:'same-origin',cache:'no-store',redirect:'error',headers:{Accept:'application/json',...init.headers}});
 if(!res.ok)throw Error(res.status===401||res.status===403?'执行服务未授权':res.status===404?'执行服务尚未接入':'执行服务暂不可用（'+res.status+'）');return res;
}
export async function loadExecutionSnapshot(principalId:string,transport:typeof fetch=fetch,signal?:AbortSignal){const r=await request('/snapshot',{signal},transport);return parseExecutionSnapshot(await r.json(),principalId)}
export async function submitExecution(principalId:string,input:{idempotencyKey:string;backend:ExecutionBackend;workspace:ExecutionReceipt['workspace'];sourceFileId?:string;sourceDigest?:string;script:string;parameters?:Record<string,unknown>;experimentRunId?:string},transport:typeof fetch=fetch){
 if(!token(input.idempotencyKey)||!executionBackends.includes(input.backend)||!['持久工作区','临时实例'].includes(input.workspace)||!input.script.trim()||input.script.length>20000)throw Error('请检查脚本及执行参数');
 if(input.parameters!==undefined&&(!record(input.parameters)||JSON.stringify(input.parameters).length>8000))throw Error('测试参数必须为不超过 8000 字符的 JSON 对象');
 if(input.experimentRunId!==undefined&&!token(input.experimentRunId))throw Error('实验标识无效');
 if(input.workspace==='持久工作区'&&(!token(input.sourceFileId)||!input.sourceDigest||!/^[a-f0-9]{64}$/.test(input.sourceDigest)))throw Error('请选择本人保存的文件版本');
 const r=await request('/tasks',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':input.idempotencyKey},body:requestBody(root+'/tasks',{backend:input.backend,workspace:input.workspace,script:input.script,...(input.workspace==='持久工作区'?{sourceFileId:input.sourceFileId,sourceDigest:input.sourceDigest}:{}),...(input.parameters!==undefined?{parameters:input.parameters}:{}),...(input.experimentRunId?{experimentRunId:input.experimentRunId}:{})})},transport);
 const result=parseExecutionSnapshot(await r.json(),principalId);if(result.submittedTaskId){const task=result.receipts.find(t=>t.id===result.submittedTaskId)!;if(task.backend!==input.backend||task.workspace!==input.workspace||input.workspace==='持久工作区'&&(task.sourceFileId!==input.sourceFileId||task.sourceDigest!==input.sourceDigest)||(input.experimentRunId!==undefined&&task.experimentRunId!==input.experimentRunId))throw Error('提交回执与请求不一致')}return result;
}
export async function cancelExecution(principalId:string,id:string,transport:typeof fetch=fetch){
 const snapshot=await loadExecutionSnapshot(principalId,transport),task=snapshot.receipts.find(t=>t.id===id);
 if(!snapshot.capabilities?.cancel||!task||!['待执行','执行中'].includes(task.status))throw Error('任务不可取消或已结束');
 const response=await request('/tasks/'+encodeURIComponent(id)+'/cancel',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'},transport);
 const result=parseExecutionSnapshot(await response.json(),principalId);
 if(!result.receipts.some(t=>t.id===id))throw Error('取消回执缺失');
 return result;
}
export async function loadVerifiedExecutionFile(principalId:string,id:string,transport:typeof fetch=fetch,preview=false){
 const snapshot=await loadExecutionSnapshot(principalId,transport);
 let entry:ExecutionFile|undefined=availableExecutionFiles(snapshot).find(f=>f.id===id);
 if(!entry&&snapshot.nextFileCursor)entry=(await loadFilePage(principalId,{id},transport)).ownedFiles.find(f=>f.id===id&&f.available);
 if(!entry)throw Error('产物不存在或已失去授权');
 return readExecutionBytes(entry,transport,preview);
}
export async function readExecutionBytes(entry:ExecutionFile,transport:typeof fetch,preview=false){
 if(!file(entry,entry.taskId))throw Error('产物元数据无效');
 const response=await request('/files/'+encodeURIComponent(entry.id),{headers:{Accept:'application/octet-stream',...(preview?{'X-Artifact-Mode':'preview'}:{})}},transport);
 const size=Number(response.headers.get('Content-Length'));if(size!==entry.size)throw Error('产物文件大小不一致');
 if(!response.body)throw Error('产物文件不可读取');const reader=response.body.getReader(),chunks:Uint8Array[]=[];let length=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;length+=value.byteLength;if(length>entry.size)throw Error('产物文件大小超出登记值');chunks.push(value)}}finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
 if(length!==entry.size)throw Error('产物文件不完整');const bytes=new Uint8Array(length);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length}
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(b=>b.toString(16).padStart(2,'0')).join('');if(hash!==entry.sha256)throw Error('产物校验失败');
 return {entry,bytes};
}
