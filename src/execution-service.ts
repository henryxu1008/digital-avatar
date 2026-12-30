import {requestBody} from '../shared/request-limits.mjs';
// Proposed same-origin integration contract. Server authentication, isolation and execution are mandatory.
export const executionBackends=['JavaScript','Python','Node.js','无头浏览器'] as const;
export type ExecutionBackend=typeof executionBackends[number];
export type ExecutionFile={id:string;taskId:string;name:string;mime:string;size:number;sha256:string;createdAt?:string};
export type ExecutionReceipt={id:string;backend:ExecutionBackend;workspace:'持久工作区'|'临时实例';sourceFileId?:string;sourceDigest?:string;status:'待执行'|'执行中'|'已完成'|'失败'|'已取消'|'已超时';experimentRunId?:string;createdAt:string;finishedAt?:string;error?:string;logs:string[];files:ExecutionFile[]};
type OwnedFile=ExecutionFile&{expires:number;trashed:number|null;available:boolean};
type FilePage={ownedFiles:OwnedFile[];nextFileCursor?:number};
export type ExecutionSnapshot={principalId:string;backends:ExecutionBackend[];receipts:ExecutionReceipt[];capabilities?:{parameters?:boolean;cancel?:boolean;experimentLink?:boolean;storage?:boolean;workspaceInputs?:boolean};retention?:number;ownedFiles?:OwnedFile[];nextFileCursor?:number;requests?:Array<{actor:string;fileId:string;name:string;approved:number;reason:string}>;submittedTaskId?:string};
const root='/api/learning-execution';
/** Optional per-page credential for a separately hosted execution service. */
export function executionTransport(token:string):typeof fetch{
 return (url,init={})=>{const headers=new Headers(init.headers);if(token.trim())headers.set('Authorization','Bearer '+token.trim());return fetch(url,{...init,headers})};
}
const record=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const token=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x);
const date=(x:unknown):x is string=>typeof x==='string'&&Number.isFinite(Date.parse(x));
const file=(x:unknown,taskId:string):x is ExecutionFile=>record(x)&&token(x.id)&&x.taskId===taskId&&typeof x.name==='string'&&x.name.length>0&&x.name.length<=180&&!/[\\/\x00-\x1f]/.test(x.name)&&typeof x.mime==='string'&&x.mime.length<=100&&typeof x.size==='number'&&Number.isSafeInteger(x.size)&&x.size>=0&&x.size<=25*1024*1024&&typeof x.sha256==='string'&&/^[a-f0-9]{64}$/.test(x.sha256);
const receipt=(x:unknown):x is ExecutionReceipt=>record(x)&&token(x.id)&&executionBackends.includes(x.backend as ExecutionBackend)&&['持久工作区','临时实例'].includes(String(x.workspace))&&['待执行','执行中','已完成','失败','已取消','已超时'].includes(String(x.status))&&(x.experimentRunId===undefined||token(x.experimentRunId))&&date(x.createdAt)&&(x.finishedAt===undefined||date(x.finishedAt))&&(x.error===undefined||typeof x.error==='string'&&x.error.length<=2000)&&Array.isArray(x.logs)&&x.logs.length<=500&&x.logs.every(l=>typeof l==='string'&&l.length<=4000)&&Array.isArray(x.files)&&x.files.length<=100&&x.files.every(f=>file(f,x.id as string))&&(x.status==='已完成'||x.files.length===0);
function parseFilePage(value:unknown,principalId:string):FilePage{
 if(!record(value)||value.principalId!==principalId||!Array.isArray(value.ownedFiles)||value.ownedFiles.length>500||
  !value.ownedFiles.every(f=>record(f)&&token(f.taskId)&&f.owner===principalId&&date(f.createdAt)&&
   Number.isSafeInteger(f.expires)&&(f.trashed===null||Number.isSafeInteger(f.trashed))&&typeof f.available==='boolean'&&(!f.available||f.trashed===null)&&file(f,f.taskId))||
  (value.nextFileCursor!==undefined&&(!Number.isSafeInteger(value.nextFileCursor)||Number(value.nextFileCursor)<1)))throw Error('文件列表无效或身份不一致');
 return value as FilePage;
}
export async function loadFilePage(principalId:string,query:{before:number}|{id:string},transport:typeof fetch,signal?:AbortSignal){
 const params='before'in query?'before='+query.before:'id='+encodeURIComponent(query.id);
 const r=await request('/files?'+params,{signal},transport);
 return parseFilePage(await r.json(),principalId);
}
export function availableExecutionFiles(snapshot:ExecutionSnapshot|null){
 return snapshot?.ownedFiles?.filter(f=>f.available)??snapshot?.receipts.flatMap(t=>t.files)??[];
}
export function parseExecutionSnapshot(value:unknown,principalId:string):ExecutionSnapshot{
 if(!record(value)||value.principalId!==principalId||!Array.isArray(value.backends)||!value.backends.every(b=>executionBackends.includes(b as ExecutionBackend))||!Array.isArray(value.receipts)||value.receipts.length>1000||!value.receipts.every(receipt))throw Error('执行服务回执无效或身份不一致');
 if(value.ownedFiles!==undefined)parseFilePage(value,principalId);
 const capabilities=value.capabilities;
 if(capabilities!==undefined&&(!record(capabilities)||['parameters','cancel','experimentLink','storage','workspaceInputs'].some(k=>capabilities[k]!==undefined&&typeof capabilities[k]!=='boolean')))throw Error('执行服务能力声明无效');
 const ids=new Set<string>(),files=new Set<string>();for(const r of value.receipts){if(ids.has(r.id))throw Error('任务回执重复');ids.add(r.id);for(const f of r.files){if(files.has(f.id))throw Error('产物登记重复');files.add(f.id)}}
 if(value.submittedTaskId!==undefined&&(!token(value.submittedTaskId)||!ids.has(value.submittedTaskId)))throw Error('提交任务标识无效');
 return value as ExecutionSnapshot;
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
 const response=await request('/tasks/'+encodeURIComponent(id)+'/cancel',{method:'POST'},transport);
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
