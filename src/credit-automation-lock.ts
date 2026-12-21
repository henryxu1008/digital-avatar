// IndexedDB read/write transactions serialize across tabs on HTTP origins,
// where the Web Locks API may be unavailable. The callback must be synchronous.
export async function withCreditAutomationLock(action:()=>void):Promise<void>{
 if(navigator.locks){
  await navigator.locks.request('digital-avatar-credit-automation',{ifAvailable:true},lock=>{if(lock)action()});
  return;
 }
 if(!globalThis.indexedDB)throw new Error('当前浏览器不支持安全的本地调度锁。');
 const db=await new Promise<IDBDatabase>((resolve,reject)=>{
  const request=indexedDB.open('digital-avatar-credit-automation-lock',1);
  request.onupgradeneeded=()=>{request.result.createObjectStore('locks')};
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(request.error);
  request.onblocked=()=>reject(new Error('本地调度锁被占用。'));
 });
 try{
  await new Promise<void>((resolve,reject)=>{
   const tx=db.transaction('locks','readwrite');
   const request=tx.objectStore('locks').get('scheduler');
   request.onsuccess=()=>{try{action()}catch{tx.abort()}};
   tx.oncomplete=()=>resolve();
   tx.onerror=()=>reject(tx.error||new Error('本地调度锁不可用。'));
   tx.onabort=()=>reject(tx.error||new Error('本地调度已中止。'));
  });
 }finally{db.close()}
}
