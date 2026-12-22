import type {Store,User} from './identity';
import type {ExperimentAttachment} from './experiments';
import {experimentRunsFor} from './experiments';

export const experimentAttachmentAccept='.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.csv,.png,.jpg,.jpeg,.webp,.zip';
const extensions=new Set(experimentAttachmentAccept.split(','));
export function experimentFileIssue(files:File[],retained:ExperimentAttachment[]=[]):string|undefined{
 if(files.length+retained.length>5)return '最多上传 5 个附件。';
 if(files.some(f=>!extensions.has('.'+f.name.split('.').pop()?.toLowerCase())||f.size<=0||f.size>5*1024*1024))return '请选择支持的非空文档、图片或 ZIP 文件，单个不超过 5 MB。';
 if(files.reduce((n,f)=>n+f.size,0)+retained.reduce((n,f)=>n+f.size,0)>20*1024*1024)return '附件总大小不能超过 20 MB。';
}
function database():Promise<IDBDatabase>{return new Promise((resolve,reject)=>{
 const request=indexedDB.open('digital-avatar-experiment-attachments-v1',1);
 request.onupgradeneeded=()=>request.result.createObjectStore('files');
 request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
})}
type Stored={runId:string;studentId:string;file:Blob};
async function transact<T>(mode:IDBTransactionMode,action:(s:IDBObjectStore)=>IDBRequest<T>):Promise<T>{
 const db=await database();try{return await new Promise<T>((resolve,reject)=>{
  const tx=db.transaction('files',mode),req=action(tx.objectStore('files'));
  tx.oncomplete=()=>resolve(req.result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);req.onerror=()=>reject(req.error);
 })}finally{db.close()}
}
export async function saveExperimentFiles(s:Store,u:User,runId:string,files:File[]):Promise<ExperimentAttachment[]>{
 const run=experimentRunsFor(s,u).find(r=>r.id===runId&&r.studentId===u.id&&['进行中','需补充'].includes(r.status));
 if(!run||experimentFileIssue(files))throw Error('附件或实验权限无效。');
 const saved:ExperimentAttachment[]=[];
 for(const file of files){
  const item={id:crypto.randomUUID(),name:file.name,size:file.size,type:file.type||'application/octet-stream'};
  await transact('readwrite',db=>db.put({runId,studentId:run.studentId,file} satisfies Stored,item.id));saved.push(item);
 }
 return saved;
}
export async function downloadExperimentFile(s:Store,u:User,runId:string,item:ExperimentAttachment){
 const run=experimentRunsFor(s,u).find(r=>r.id===runId);
 if(!run||![...(run.attachments||[]),...(run.submissions||[]).flatMap(x=>x.attachments||[])].some(a=>a.id===item.id))throw Error('无权访问该附件。');
 const record=await transact<Stored|undefined>('readonly',db=>db.get(item.id));
 if(!record||record.runId!==run.id||record.studentId!==run.studentId)throw Error('本浏览器中未找到该附件。');
 const url=URL.createObjectURL(record.file),a=document.createElement('a');a.href=url;a.download=item.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
