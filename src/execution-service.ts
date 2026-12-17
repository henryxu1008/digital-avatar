// Proposed same-origin integration contract. Server authentication, isolation and execution are mandatory.
export const executionBackends=['JavaScript','Python','Node.js','无头浏览器'] as const;
export type ExecutionBackend=typeof executionBackends[number];
export type ExecutionFile={id:string;taskId:string;name:string;mime:string;size:number;sha256:string};
export type ExecutionReceipt={id:string;backend:ExecutionBackend;workspace:'持久工作区'|'临时实例';status:'待执行'|'执行中'|'已完成'|'失败';createdAt:string;finishedAt?:string;error?:string;logs:string[];files:ExecutionFile[]};
export type ExecutionSnapshot={principalId:string;backends:ExecutionBackend[];receipts:ExecutionReceipt[]};
const root='/api/learning-execution';
const record=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const token=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x);
const date=(x:unknown):x is string=>typeof x==='string'&&Number.isFinite(Date.parse(x));
const file=(x:unknown,taskId:string):x is ExecutionFile=>record(x)&&token(x.id)&&x.taskId===taskId&&typeof x.name==='string'&&x.name.length>0&&x.name.length<=180&&!/[\\/\x00-\x1f]/.test(x.name)&&typeof x.mime==='string'&&x.mime.length<=100&&typeof x.size==='number'&&Number.isSafeInteger(x.size)&&x.size>=0&&x.size<=25*1024*1024&&typeof x.sha256==='string'&&/^[a-f0-9]{64}$/.test(x.sha256);
const receipt=(x:unknown):x is ExecutionReceipt=>record(x)&&token(x.id)&&executionBackends.includes(x.backend as ExecutionBackend)&&['持久工作区','临时实例'].includes(String(x.workspace))&&['待执行','执行中','已完成','失败'].includes(String(x.status))&&date(x.createdAt)&&(x.finishedAt===undefined||date(x.finishedAt))&&(x.error===undefined||typeof x.error==='string'&&x.error.length<=2000)&&Array.isArray(x.logs)&&x.logs.length<=500&&x.logs.every(l=>typeof l==='string'&&l.length<=4000)&&Array.isArray(x.files)&&x.files.length<=100&&x.files.every(f=>file(f,x.id as string))&&(x.status==='已完成'||x.files.length===0);
export function parseExecutionSnapshot(value:unknown,principalId:string):ExecutionSnapshot{
 if(!record(value)||value.principalId!==principalId||!Array.isArray(value.backends)||!value.backends.every(b=>executionBackends.includes(b as ExecutionBackend))||!Array.isArray(value.receipts)||value.receipts.length>1000||!value.receipts.every(receipt))throw Error('执行服务回执无效或身份不一致');
 const ids=new Set<string>(),files=new Set<string>();for(const r of value.receipts){if(ids.has(r.id))throw Error('任务回执重复');ids.add(r.id);for(const f of r.files){if(files.has(f.id))throw Error('产物登记重复');files.add(f.id)}}
 return value as ExecutionSnapshot;
}
async function request(path:string,init:RequestInit={},transport:typeof fetch=fetch){
 const res=await transport(root+path,{...init,credentials:'same-origin',cache:'no-store',redirect:'error',headers:{Accept:'application/json',...init.headers}});
 if(!res.ok)throw Error(res.status===401||res.status===403?'执行服务未授权':res.status===404?'执行服务尚未接入':'执行服务暂不可用（'+res.status+'）');return res;
}
export async function loadExecutionSnapshot(principalId:string,transport:typeof fetch=fetch,signal?:AbortSignal){const r=await request('/snapshot',{signal},transport);return parseExecutionSnapshot(await r.json(),principalId)}
export async function submitExecution(principalId:string,input:{idempotencyKey:string;backend:ExecutionBackend;workspace:ExecutionReceipt['workspace'];script:string},transport:typeof fetch=fetch){
 if(!token(input.idempotencyKey)||!executionBackends.includes(input.backend)||!['持久工作区','临时实例'].includes(input.workspace)||!input.script.trim()||input.script.length>20000)throw Error('请检查脚本及执行参数');
 const r=await request('/tasks',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':input.idempotencyKey},body:JSON.stringify({backend:input.backend,workspace:input.workspace,script:input.script})},transport);
 const result=parseExecutionSnapshot(await r.json(),principalId);return result;
}
export async function loadVerifiedExecutionFile(principalId:string,id:string,transport:typeof fetch=fetch){
 const snapshot=await loadExecutionSnapshot(principalId,transport),entry=snapshot.receipts.flatMap(t=>t.files).find(f=>f.id===id);if(!entry)throw Error('产物不存在或已失去授权');
 const response=await request('/files/'+encodeURIComponent(entry.id),{headers:{Accept:'application/octet-stream'}},transport);
 const size=Number(response.headers.get('Content-Length'));if(size!==entry.size)throw Error('产物文件大小不一致');
 if(!response.body)throw Error('产物文件不可读取');const reader=response.body.getReader(),chunks:Uint8Array[]=[];let length=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;length+=value.byteLength;if(length>entry.size)throw Error('产物文件大小超出登记值');chunks.push(value)}}finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
 if(length!==entry.size)throw Error('产物文件不完整');const bytes=new Uint8Array(length);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length}
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(b=>b.toString(16).padStart(2,'0')).join('');if(hash!==entry.sha256)throw Error('产物校验失败');
 return {entry,bytes};
}
