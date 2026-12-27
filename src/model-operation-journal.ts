type PendingModelOperation={id:string;label:string;startedAt:number};
const storageKey='digital-avatar:pending-model-operations:v1';
const active=new Map<string,PendingModelOperation>();
function save(){try{sessionStorage.setItem(storageKey,JSON.stringify([...active.values()]))}catch{/* The in-memory unload guard still works when storage is unavailable. */}}
export function beginModelOperation(label:string){
 const operation={id:crypto.randomUUID(),label,startedAt:Date.now()};active.set(operation.id,operation);save();
 return ()=>{if(!active.delete(operation.id))return;save()};
}
export function hasActiveModelOperations(){return active.size>0}
export function takeInterruptedModelOperations(){
 try{const value=JSON.parse(sessionStorage.getItem(storageKey)||'[]');sessionStorage.removeItem(storageKey);return Array.isArray(value)?value.filter(item=>item&&typeof item.label==='string'&&Number.isFinite(item.startedAt)) as PendingModelOperation[]:[]}catch{return []}
}
