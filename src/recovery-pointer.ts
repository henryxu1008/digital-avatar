// A tab pointer is a UI hint, never permission or a reason to dispatch.
// No prompts, answers, attachments, provider credentials or billing data here.
const ttl=24*60*60*1000;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export function recoveryScope(...parts:(string|number|undefined|null)[]){return 'digital-avatar:receipt-v1:'+JSON.stringify(parts)}
export function readPointer(scope:string|undefined,now=Date.now()):string|undefined{
 if(!scope)return;
 try{
  const raw=sessionStorage.getItem(scope);if(!raw)return;
  const x=JSON.parse(raw);
  if(x&&typeof x.id==='string'&&uuid.test(x.id)&&Number.isFinite(x.time)&&x.time<=now&&now-x.time<ttl)return x.id;
  sessionStorage.removeItem(scope);
 }catch{/* unavailable or corrupt tab storage does not authorize any action */}
}
export function rememberPointer(scope:string|undefined,id:string){
 if(!scope||!uuid.test(id))return;
 try{sessionStorage.setItem(scope,JSON.stringify({id,time:Date.now()}))}catch{/* authoritative receipt persists independently */}
}
export function forgetPointer(scope:string|undefined,id:string){
 try{if(scope&&id&&readPointer(scope)===id)sessionStorage.removeItem(scope)}catch{}
}

// An explicit stop stops this tab from automatically reattaching. Closing
// or reloading the page is not a stop; neither path cancels the server job.
export function dismissPointer(scope:string|undefined){
 const id=readPointer(scope);if(id)forgetPointer(scope,id);
}
