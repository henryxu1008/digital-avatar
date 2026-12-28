import {promisifyRequest} from 'idb-keyval';
import type {Store,Org,User} from './identity.ts';
import type {AllocationRole} from './credit-allocation.ts';
import {randomId} from './random-id.ts';
import {StoreConflict} from './history-storage.ts';
import type {Cell} from './learning-database.ts';
import {historyContext} from './local-persistence.ts';
import {directoryEntry,dirKey} from './directory-index.ts';
import {organizationPathItems} from './organization-tree.ts';
import {batches} from './index-pages.ts';
import {pointKey,pointsRange} from './points-projection.ts';
import {getAccount,scanPoints,withPoints,type PointsRead} from './points-query.ts';
import {guestTotals,guestLabel,guestRead,guestScan} from './visitor-store.ts';
import {draftRows,readDraft,saveDraft,type DraftRow,type RosterDraft} from './roster-draft.ts';

const pageName='额度与兑换码';
type Filter={role:AllocationRole;cls:string;org:string;query:string;page:number;draft?:RosterDraft;onlySelected:boolean};
type Person=DraftRow&{orgId:string;number:string};
export type Edit='include'|'exclude'|'removeInvalid'|'refresh'|{id:string;checked:boolean}|{ids:string[]};
function actor(store:Store){
 const id=historyContext(store)?.actor;
 if(!id)throw new StoreConflict();
 return id;
}
const visitor=({id,name}:DraftRow):Person=>({id,name,orgId:'',number:id});
export async function eligible(ctx:PointsRead,role:AllocationRole,ids:string[]){
 return Promise.all(ids.map(async id=>{
  if(role==='访客端'){
   const row=await guestLabel(ctx.table,ctx.space,id);
   return row?.status==='启用'?visitor(row):undefined;
  }
  const row=await getAccount(ctx,id);
  return row?.enabled&&row.role===role?row:undefined;
 }));
}
async function lookup(ctx:PointsRead,lane:'orgs'|'users',id:string){
 const cell=await promisifyRequest<Cell|undefined>(ctx.table.get([ctx.space,dirKey(lane,id)]));
 return cell&&directoryEntry(cell).row;
}
function source(ctx:PointsRead,store:Store,{role,cls,org,query}:Filter){
 const {space,table}=ctx;
 const prefix=pointKey(space,'active',role);
 const orgs=new Map<string,Org[]>();
 async function path(id:string){
  if(!id)return [];
  if(orgs.has(id))return orgs.get(id)!;
  const nodes:Org[]=[],seen=new Set<string>();
  let cursor=id;
  while(cursor&&!seen.has(cursor)){
   seen.add(cursor);
   const entry=await lookup(ctx,'orgs',cursor) as Org|undefined;
   if(!entry)break;
   nodes.push(entry);cursor=entry.id==='O00'?'':entry.parentId||'O00';
  }
  const result=organizationPathItems({...store,orgs:nodes},id);
  if(orgs.size<64)orgs.set(id,result);
  return result;
 }
 const term=query.trim().toLowerCase();
 async function matches(row:Person){
  if(cls){
   // A class can itself be a large roster. Walk reverse links, never clone it.
   const by=role==='教师端'?'teacherId':'studentId';
   let found=false;
   await batches(table,pointsRange([space,9,'classes',by,row.id]),ctx.check,(_,keys)=>{
    if(keys.some(k=>k[6]===cls)){found=true;return false}
   });
   if(!found)return false;
  }
  if(!org&&!term)return true;
  const parents=await path(row.orgId);
  return (!org||parents.some(p=>p.id===org))&&(!term||[row.name,row.id,row.number,...parents.map(p=>p.name)].join(' ').toLowerCase().includes(term));
 }
 const filtered=!!(org||cls||term);
 async function scan(offset:number,visit:(rows:Person[])=>Promise<void|false>){
  async function accept(rows:Person[]){
   ctx.check();
   if(!filtered)return visit(rows);
   const allowed=await Promise.all(rows.map(matches));
   return visit(rows.filter((_,i)=>allowed[i]));
  }
  if(role==='访客端')return guestScan(table,space,offset,true,rows=>accept(rows.map(visitor)));
  return scanPoints<string>(ctx,prefix,offset,async ids=>{
   const rows=await eligible(ctx,role,ids);
   return accept(rows.map(r=>{if(!r)throw new StoreConflict();return r}));
  });
 }
 const count=async()=>role==='访客端'?(await guestTotals(table,space)).active:promisifyRequest(table.count(pointsRange(prefix)));
 return {path,scan,count,filtered};
}
export async function draftPage(ctx:PointsRead,d: RosterDraft,offset:number,size:number){
 let page:DraftRow[]=[];
 await scanPoints<DraftRow>(ctx,draftRows(ctx.space,d),offset,rows=>{page=rows;return false},size);
 return page;
}
export function recipientPage(store:Store,filter:Filter,signal:AbortSignal){
 return withPoints(store,pageName,async ctx=>{
  const {draft,role,onlySelected}=filter;
  const {space,table}=ctx;
  const meta=draft&&await readDraft(table,space,actor(store),role,draft);
  const {path,scan,count,filtered}=source(ctx,store,filter);
  const page=Math.max(0,filter.page),size=10;
  let total=0,inFilter=0,missing=0;
  const results:Person[]=[],checked=new Set<string>();
  const fast=!meta||meta.sequence===ctx.sequence;
  const selected=draft&&draftRows(space,draft);
  function collect(row:Person){
   if(total<(page+1)*size){
    if(total%size===0)results.length=0;
    results.push(row);
   }
   total++;
  }
  if(meta&&!fast)await scanPoints<DraftRow>(ctx,selected!,0,async rows=>{
   const current=await eligible(ctx,role,rows.map(r=>r.id));
   for(const person of current)if(!person)missing++;else if(onlySelected)collect(person);
  });
  if(onlySelected){
   if(meta&&fast){
    total=meta.count;
    const start=Math.min(page,Math.max(0,Math.ceil(total/size)-1))*size;
    const rows=await draftPage(ctx,meta,start,size);
    for(const row of await eligible(ctx,role,rows.map(r=>r.id)))if(row)results.push(row);
   }
  }else if(!filtered){
   total=await count();
   inFilter=(draft?.count??0)-missing;
   const start=Math.min(page,Math.max(0,Math.ceil(total/size)-1))*size;
   await scan(start,async rows=>{results.push(...rows.slice(0,size));return false});
  }else{
   await scan(0,async rows=>{
    for(const row of rows)collect(row);
    if(selected)for(const key of await Promise.all(rows.map(row=>promisifyRequest(table.getKey([...selected,row.id])))))if(key)inFilter++;
   });
  }
  if(selected)await Promise.all(results.map(async row=>{
   if(onlySelected||await promisifyRequest(table.getKey([...selected,row.id])))checked.add(row.id);
  }));
  const guests=role==='访客端'?(await guestRead(table,space,store,results.map(r=>r.id))).view.visitorAccounts:undefined;
  const rows=await Promise.all(results.map(async row=>({
   ...row,profilePhoto:guests?guests.find(g=>g.id===row.id)?.profilePhoto:(await lookup(ctx,'users',row.id) as User|undefined)?.profilePhoto,path:await path(row.orgId)
  })));
  return {rows,total,inFilter,checked,missing};
 },signal);
}
// Store a selection by owner, never in a React Set or the localStorage journal.
// Edits compare the prior revision and commit atomically, including deselection.
export function editSelection(store:Store,filter:Filter,edit:Edit,signal?:AbortSignal){
 return withPoints(store,pageName,async ctx=>{
  const {table,space,sequence}=ctx;
  const {draft,role}=filter;
  const user=actor(store),tx=table.transaction;
  const done=promisifyRequest(tx);
  void done.catch(()=>{});
  try{
   const prev=draft&&await readDraft(table,space,user,role,draft);
   const id=prev?.id??randomId(),p=draftRows(space,{actor:user,id});
   const write=({id,name}:DraftRow,add:boolean)=>{
    if(add)table.put({id,name},[...p,id]);
    else table.delete([...p,id]);
   };
   if(prev&&prev.sequence!==sequence)await scanPoints<DraftRow>(ctx,p,0,async rows=>{
    const current=await eligible(ctx,role,rows.map(r=>r.id));
    current.forEach((row,i)=>{
     if(!row&&edit!=='removeInvalid')throw new Error('部分账户已停用或不存在，请重新核对范围。');
     if(!row||rows[i].name!==row.name)write(row??rows[i],!!row);
    });
   });
   if(edit==='include'||edit==='exclude'){
    await source(ctx,store,filter).scan(0,async rows=>{
     for(const row of rows)write(row,edit==='include');
    });
   }else if(typeof edit==='object'){
    const ids='ids' in edit?edit.ids:[edit.id];
    for(let i=0;i<ids.length;i+=64){
     ctx.check();
     for(const row of await eligible(ctx,role,ids.slice(i,i+64))){
      if(!row)throw new Error('部分账户已停用或不存在，请重新核对范围。');
      write(row,'ids' in edit||edit.checked);
     }
    }
   }
   const count=await promisifyRequest(table.count(pointsRange(p)));
   if(typeof edit==='object'&&'ids' in edit&&count!==edit.ids.length)throw new Error('请选择不重复的账户。');
   const result={id,actor:user,revision:prev&&edit==='refresh'?prev.revision:randomId(),count};
   await saveDraft(table,space,{...result,role,sequence,time:Date.now()},prev);
   ctx.check();
   await done;
   return count?result:undefined;
  }catch(e){
   try{tx.abort()}catch{/* already finished */}
   await done.catch(()=>{});
   throw e;
  }
 },signal,'readwrite');
}
