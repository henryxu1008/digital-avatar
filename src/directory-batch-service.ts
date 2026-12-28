import {promisifyRequest} from 'idb-keyval';
import {directoryEntry,dirKey} from './directory-index.ts';
import {useTable,StoreConflict} from './history-storage.ts';
import {activeUser,isFull,type Store,type User,type Org,type Audit} from './identity.ts';
import {catalogPageSize,patchFor,type Cell} from './learning-database.ts';
import {commitDirectory,currentProject,historyContext} from './local-persistence.ts';
import {randomId} from './random-id.ts';

export const userBatchLimit=500;
export type BatchMember={id:string;tag:string};
export type BatchAction='enable'|'disable'|'transfer';
export type UserBatch={
 space:string;actor:string;actorTag:string;revision:string;members:BatchMember[];
 action?:BatchAction;target?:BatchMember&{name:string}
};
function requireMatch(condition:unknown):asserts condition{
 if(!condition)throw new StoreConflict();
}
function context(store:Store){
 const ctx=historyContext(store);
 requireMatch(ctx?.actor);
 ctx.check();
 const actor=activeUser(store,ctx.actor);
 requireMatch(actor&&isFull(actor));
 return {space:ctx.space,actor:actor.id,check:ctx.check,key:[ctx.space,13,'user-batch',actor.id]};
}
type Context=ReturnType<typeof context>;
function read(table:IDBObjectStore,ctx:Context,key:string){
 return promisifyRequest<Cell|undefined>(table.get([ctx.space,key]));
}
async function currentAdmin(table:IDBObjectStore,ctx:Context){
 const key=dirKey('users',ctx.actor),actor=await read(table,ctx,key);
 requireMatch(actor?.key===key&&isFull(directoryEntry(actor).row as User));
 return actor;
}
function validateMembers(members:BatchMember[],actor:string){
 requireMatch(Array.isArray(members)&&members.length<=userBatchLimit&&
  members.every(m=>m&&typeof m.id==='string'&&m.id&&m.id!==actor&&typeof m.tag==='string'&&m.tag)&&
  new Set(members.map(m=>m.id)).size===members.length);
}
async function readDraft(table:IDBObjectStore,ctx:Context){
 const draft=await promisifyRequest<UserBatch|undefined>(table.get(ctx.key));
 if(draft){
  requireMatch(draft.space===ctx.space&&draft.actor===ctx.actor&&draft.revision&&draft.actorTag);
  validateMembers(draft.members,ctx.actor);
 }
 return draft;
}
export async function loadUserBatch(store:Store){
 const ctx=context(store);
 return useTable('readonly',async table=>{
  await currentAdmin(table,ctx);
  const draft=await readDraft(table,ctx);
  ctx.check();
  return draft;
 });
}

// One versioned work list per administrator and project generation. Store
// only user IDs and tags, plus the approved operation and destination.
// Local drafts stay outside portable project archives.
export async function saveUserBatch(store:Store,previous:UserBatch|undefined,members:BatchMember[],action?:BatchAction,orgId=''){
 const ctx=context(store);
 validateMembers(members,ctx.actor);
 const selected=members.map(({id,tag})=>({id,tag}));
 return useTable('readwrite',async table=>{
  const admin=await currentAdmin(table,ctx),saved=await readDraft(table,ctx);
  requireMatch(saved?.revision===previous?.revision);
  let draft:UserBatch|undefined;
  if(selected.length){
   requireMatch(!saved||saved.actorTag===admin.tag);
   draft={space:ctx.space,actor:ctx.actor,actorTag:admin.tag,revision:randomId(),members:selected,action};
   if(action==='transfer'){
    const key=dirKey('orgs',orgId.trim()),org=await read(table,ctx,key);
    requireMatch(org?.key===key);
    const row=directoryEntry(org).row as Org;
    requireMatch(row.status!=='停用');
    draft.target={id:row.id,tag:org.tag,name:row.name};
   }
  }
  ctx.check();
  if(draft)table.put(draft,ctx.key);else table.delete(ctx.key);
  await promisifyRequest(table.transaction);
  return draft;
 });
}

async function hasReceipt(table:IDBObjectStore,ctx:Context,revision:string){
 const key=dirKey('audits',revision),receipt=await read(table,ctx,key);
 if(!receipt)return false;
 const row=directoryEntry(receipt).row as Audit;
 requireMatch(receipt.key===key&&row.id===revision&&row.actorId===ctx.actor&&row.action.startsWith('批量管理用户 '));
 return true;
}
async function prepare(store:Store,submitted:UserBatch){
 const ctx=context(store);
 requireMatch(submitted.space===ctx.space&&submitted.actor===ctx.actor);
 return useTable('readonly',async table=>{
  const admin=await currentAdmin(table,ctx);
  if(await hasReceipt(table,ctx,submitted.revision)){
   ctx.check();
   return;
  }
  // Trust the saved selection, never a caller-supplied set of replacements.
  const draft=await readDraft(table,ctx);
  requireMatch(draft&&draft.revision===submitted.revision&&draft.actorTag===admin.tag&&draft.members.length);
  const {action,target}=draft;
  requireMatch(action==='enable'||action==='disable'||action==='transfer');
  const anchors:[string,string][]=[[admin.key,admin.tag]];
  if(action==='transfer'){
   requireMatch(target);
   const key=dirKey('orgs',target.id),org=await read(table,ctx,key);
   requireMatch(org?.key===key&&org.tag===target.tag&&directoryEntry(org).row.status!=='停用');
   anchors.push([key,target.tag]);
  }
  const cells=new Map<string,Cell>(),changes:{key:string;value:unknown}[]=[];
  for(let i=0;i<draft.members.length;i+=catalogPageSize){
   const selected=draft.members.slice(i,i+catalogPageSize);
   const rows=await Promise.all(selected.map(m=>read(table,ctx,dirKey('users',m.id))));
   for(const [j,member] of selected.entries()){
    const cell=rows[j];
    requireMatch(cell?.key===dirKey('users',member.id)&&cell.tag===member.tag);
    const {rank,row}=directoryEntry(cell),u=row as User;
    requireMatch(u.role==='教师端'||u.role==='学生端');
    const next:User=action==='transfer'?{...u,orgId:target!.id}:{...u,status:action==='enable'?'启用':'停用'};
    if(next.status===u.status&&next.orgId===u.orgId){
     anchors.push([cell.key,cell.tag]);
     continue;
    }
    cells.set(cell.key,cell);
    changes.push({key:cell.key,value:{rank,row:next}});
   }
  }
  ctx.check();
  const count=changes.length,now=Date.now();
  const operation=action==='transfer'?'转入组织 '+target!.id:action==='enable'?'启用':'停用';
  const row:Audit={id:draft.revision,time:new Date(now).toISOString(),actorId:ctx.actor,
   action:'批量管理用户 '+operation+' · '+count+'/'+draft.members.length+' · '+draft.members.map(m=>m.id).join('、')};
  changes.push({key:dirKey('audits',draft.revision),value:{rank:-now*1000,row}});
  const patch=patchFor(changes,cells);
  patch.anchors=anchors;
  patch.batchDraft={actor:ctx.actor,revision:draft.revision};
  return {patch,count};
 });
}

// The audit is the durable receipt even after later commits have replaced
// head.last. The same transaction retires the exact submitted draft revision.
export async function submitUserBatch(store:Store,draft:UserBatch){
 const turn=await prepare(store,draft);
 if(!turn)return {replayed:true as const};
 try{await commitDirectory(store,turn.patch)}
 catch(error){
  // Two tabs can prepare the same revision before either reaches the lock.
  // A conflict is success only when that exact receipt has appeared.
  if(!(error instanceof StoreConflict))throw error;
  const ctx=context(currentProject());
  requireMatch(ctx.space===draft.space&&ctx.actor===draft.actor);
  const committed=await useTable('readonly',async table=>{
   await currentAdmin(table,ctx);
   return hasReceipt(table,ctx,draft.revision);
  });
  ctx.check();
  if(!committed)throw error;
  return {replayed:true as const};
 }
 return {replayed:false as const,count:turn.count};
}
