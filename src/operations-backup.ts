import {audit,activeUser,isFull} from './identity.ts';
import type {Store,User} from './identity.ts';
import {persistEditorStore} from './local-persistence.ts';

export const planKey=(u:User)=>'digital-avatar-ops-plan:'+u.id;
type Kind='手动'|'自动'|'恢复前';
export type Snapshot={id:string;owner:string;time:number;kind:Kind;payload:string;digest:string};
function scope(store:Store){
 return {courses:store.courses.map(({id,classId,assistantName,assistantIntro,assistantTitle,welcome,courseIntro})=>({id,classId,assistantName,assistantIntro,assistantTitle,welcome,courseIntro})),
  tickets:store.supportTickets||[]};
}
function requireFull(store:Store,user:User){
 const actor=activeUser(store,user.id);
 if(!actor||!isFull(actor))throw Error('仅完整管理员可管理本机快照');
}
async function checksum(payload:string){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(payload));
 return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
}
function snapshots(owner:string,add?:Snapshot):Promise<Snapshot[]>{
 return new Promise((resolve,reject)=>{
  const req=indexedDB.open('digital-avatar-ops',1);
  req.onupgradeneeded=()=>req.result.createObjectStore('backups',{keyPath:'id'}).createIndex('owner','owner');
  req.onerror=()=>reject(Error('无法打开浏览器快照库'));
  req.onsuccess=()=>{
   const db=req.result,tx=db.transaction('backups',add?'readwrite':'readonly');
   const table=tx.objectStore('backups'),query=table.index('owner').getAll(owner);
   let items:Snapshot[]=[];
   query.onsuccess=()=>{
    items=query.result.sort((a,b)=>b.time-a.time);
    if(!add||add.kind==='自动'&&items.some(x=>x.kind==='自动'&&new Date(x.time).toDateString()===new Date(add.time).toDateString()))return;
    table.add(add);items.unshift(add);
    for(const old of items.splice(7))table.delete(old.id);
   };
   tx.onabort=()=>{db.close();reject(Error('快照存储失败，请检查剩余空间'))};
   tx.oncomplete=()=>{db.close();resolve(items)};
  };
 });
}
export async function listSnapshots(store:Store,user:User){
 requireFull(store,user);return snapshots(user.id);
}
export async function capture(store:Store,user:User,kind:Kind){
 requireFull(store,user);
 const payload=JSON.stringify(scope(store));
 return snapshots(user.id,{id:crypto.randomUUID(),owner:user.id,time:Date.now(),kind,payload,digest:await checksum(payload)});
}
export async function preview(store:Store,user:User,snap:Snapshot){
 requireFull(store,user);
 if(snap.owner!==user.id||await checksum(snap.payload)!==snap.digest)throw Error('快照完整性校验失败');
 const data:ReturnType<typeof scope>=JSON.parse(snap.payload);
 const courses=store.courses.map(c=>{
  const saved=data.courses.find(x=>x.id===c.id&&x.classId===c.classId);
  if(!saved)return c;
  const {assistantName,assistantIntro,assistantTitle,welcome,courseIntro}=saved;
  return {...c,assistantName,assistantIntro,assistantTitle,welcome,courseIntro};
 });
 if(data.tickets.some(t=>!store.users.some(u=>u.id===t.ownerId)))throw Error('快照含已移除的工单申请人，无法恢复');
 return {next:{...store,courses,supportTickets:data.tickets},count:courses.filter((c,i)=>c!==store.courses[i]).length};
}
export async function restore(store:Store,user:User,snap:Snapshot,phrase:string){
 if(phrase!=='确认恢复')throw Error('确认文字不匹配');
 const {next}=await preview(store,user,snap);
 await capture(store,user,'恢复前');
 const saved=audit(next,user,'本机快照恢复 '+snap.id);
 persistEditorStore(saved,store);
 return saved;
}
