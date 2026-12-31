export const executionBackends=['JavaScript','Python','Node.js','无头浏览器'] as const;
export type ExecutionBackend=typeof executionBackends[number];
export type ExecutionFile={id:string;taskId:string;name:string;mime:string;size:number;sha256:string;createdAt?:string};
export type ExecutionReceipt={id:string;backend:ExecutionBackend;workspace:'持久工作区'|'临时实例';sourceFileId?:string;sourceDigest?:string;status:'待执行'|'执行中'|'已完成'|'失败'|'已取消'|'已超时';experimentRunId?:string;createdAt:string;finishedAt?:string;error?:string;logs:string[];files:ExecutionFile[]};
export type OwnedFile=ExecutionFile&{expires:number;trashed:number|null;available:boolean};
export type FilePage={ownedFiles:OwnedFile[];nextFileCursor?:number};
export type ExecutionSnapshot={mode?:'history';principalId:string;backends:ExecutionBackend[];receipts:ExecutionReceipt[];capabilities?:{parameters?:boolean;cancel?:boolean;experimentLink?:boolean;storage?:boolean;workspaceInputs?:boolean};retention?:number;ownedFiles?:OwnedFile[];nextFileCursor?:number;requests?:Array<{actor:string;fileId:string;name:string;approved:number;reason:string}>;submittedTaskId?:string};
export const record=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
export const token=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x);
const date=(x:unknown):x is string=>typeof x==='string'&&Number.isFinite(Date.parse(x));
export const file=(x:unknown,taskId:string):x is ExecutionFile=>record(x)&&token(x.id)&&x.taskId===taskId&&typeof x.name==='string'&&x.name.length>0&&x.name.length<=180&&!/[\\/\x00-\x1f]/.test(x.name)&&typeof x.mime==='string'&&x.mime.length<=100&&typeof x.size==='number'&&Number.isSafeInteger(x.size)&&x.size>=0&&x.size<=25*1024*1024&&typeof x.sha256==='string'&&/^[a-f0-9]{64}$/.test(x.sha256);
const receipt=(x:unknown):x is ExecutionReceipt=>record(x)&&token(x.id)&&executionBackends.includes(x.backend as ExecutionBackend)&&['持久工作区','临时实例'].includes(String(x.workspace))&&['待执行','执行中','已完成','失败','已取消','已超时'].includes(String(x.status))&&(x.experimentRunId===undefined||token(x.experimentRunId))&&date(x.createdAt)&&(x.finishedAt===undefined||date(x.finishedAt))&&(x.error===undefined||typeof x.error==='string'&&x.error.length<=2000)&&Array.isArray(x.logs)&&x.logs.length<=500&&x.logs.every(l=>typeof l==='string'&&l.length<=4000)&&Array.isArray(x.files)&&x.files.length<=100&&x.files.every(f=>file(f,x.id as string))&&(x.status==='已完成'||x.files.length===0);
export function parseFilePage(value:unknown,principalId:string):FilePage{
 if(!record(value)||value.principalId!==principalId||!Array.isArray(value.ownedFiles)||value.ownedFiles.length>500||
  !value.ownedFiles.every(f=>record(f)&&token(f.taskId)&&f.owner===principalId&&date(f.createdAt)&&
   Number.isSafeInteger(f.expires)&&(f.trashed===null||Number.isSafeInteger(f.trashed))&&typeof f.available==='boolean'&&(!f.available||f.trashed===null)&&file(f,f.taskId))||
  (value.nextFileCursor!==undefined&&(!Number.isSafeInteger(value.nextFileCursor)||Number(value.nextFileCursor)<1)))throw Error('文件列表无效或身份不一致');
 return value as FilePage;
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
