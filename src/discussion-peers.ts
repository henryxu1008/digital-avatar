import {useEffect,useState} from 'react';
import {promisifyRequest} from 'idb-keyval';
import type {Classroom,Store,User} from './identity.ts';
import type {Cell} from './learning-database.ts';
import {StoreConflict,useTable} from './history-storage.ts';
import {historyContext} from './local-persistence.ts';
import {directoryState} from './directory-state.ts';
import {directoryEntry,directoryPage,dirKey} from './directory-index.ts';
import {normalizeStudentNumber} from './student-number.ts';

type Peer=Pick<User,'id'|'studentNumber'|'name'|'profilePhoto'>;
type Section={id:string;name:string};
type Page={people:Peer[];selected:Peer[];sections:Section[];names:Map<string,string>;after?:IDBValidKey};
type Search={term:string;section:string;selected:string[];only:boolean;after?:IDBValidKey};
const pageSize=50;

// Keep the invitation list out of the writable project projection. Only
// unbound student-owned discussions may invite across class boundaries.
async function read<T>(store:Store,id:string,visit:(table:IDBObjectStore,space:string)=>Promise<T>){
 const ctx=historyContext(store);
 if(!ctx||ctx.actor!==id||!store.users.some(u=>u.id===id&&u.role==='学生端'&&u.status==='启用'))throw new StoreConflict();
 ctx.check();
 const result=await useTable('readonly',async table=>{
  const head=await promisifyRequest<{sequence:number}>(table.get([ctx.space]));
  if(head?.sequence!==ctx.sequence)throw new StoreConflict();
  return visit(table,ctx.space);
 });
 ctx.check();
 return result;
}
function eligible(cell:Cell|undefined,actor:string){
 if(!cell)return;
 const user=directoryEntry(cell).row as User;
 if(user.id!==actor&&user.role==='学生端'&&user.status==='启用')return user;
}
async function selectedPeers(table:IDBObjectStore,space:string,actor:string,ids:string[]){
 if(ids.length>99)throw new StoreConflict();
 const rows=await Promise.all(ids.map(async id=>{
  const key=dirKey('users',id);
  const cell=await promisifyRequest<Cell|undefined>(table.get([space,key]));
  if(cell&&cell.key!==key)throw new StoreConflict();
  return eligible(cell,actor);
 }));
 return rows.filter((u):u is User=>!!u);
}
export async function checkDiscussionSelection(store:Store,user:User,ids:string[]){
 const rows=await read(store,user.id,(table,space)=>selectedPeers(table,space,user.id,ids));
 if(rows.length!==ids.length)throw new StoreConflict();
 const known=new Set(store.users.map(u=>u.id));
 return {...store,users:[...store.users,...rows.filter(u=>!known.has(u.id))]};
}
async function peerPage(store:Store,actor:string,search:Search,signal:AbortSignal){
 return read(store,actor,async(table,space)=>{
  const term=search.term.trim().toLowerCase();
  const selected=await selectedPeers(table,space,actor,search.selected);
  const classes=new Map<string,Section>(),names=new Map<string,string>();
  const people:Peer[]=[];
  const compact=({id,name,studentNumber,profilePhoto}:User)=>({id,name,studentNumber,profilePhoto});
  const finish=(after?:IDBValidKey):Page=>({
   people,selected:selected.map(compact),sections:[...classes.values()],names,after
  });
  async function sections(id:string){
   const found:Section[]=[];
   let after:IDBValidKey|undefined;
   do{
    signal.throwIfAborted();
    const page=await directoryPage(table,space,'classes',{by:'studentId',value:id,after,limit:50});
    for(const cell of page.cells){
     const {id,name}=directoryEntry(cell).row as Section;
     found.push({id,name});
    }
    after=page.after;
   }while(after);
   return found;
  }
  function label(id:string,rows:Section[]){
   names.set(id,rows.map(c=>c.name).join('、'));
   for(const c of rows)classes.set(c.id,c);
  }
  if(!search.only)await Promise.all(selected.map(async u=>label(u.id,await sections(u.id))));
  async function add(rows:User[]){
   const groups=await Promise.all(rows.map(u=>sections(u.id)));
   rows.forEach((u,i)=>{
    const group=groups[i];
    if(!search.only&&search.section&&!group.some(c=>c.id===search.section))return;
    if(term&&![u.name,u.id,u.studentNumber,...group.map(c=>c.name)].join(' ').toLowerCase().includes(term))return;
    label(u.id,group);
    people.push(compact(u));
   });
  }
  if(search.only){
   await add(selected);
   return finish();
  }
  if(search.section){
   // A class filter has an ordered roster already. Follow just its IDs,
   // leaving the remainder of the platform directory untouched.
   const key=dirKey('classes',search.section);
   const cell=await promisifyRequest<Cell|undefined>(table.get([space,key]));
   if(!cell||cell.key!==key)return finish();
   const section=directoryEntry(cell).row as Classroom;
   classes.set(section.id,{id:section.id,name:section.name});
   const ids=[...new Set(section.studentIds)];
   let start=typeof search.after==='number'?search.after:0;
   while(start<ids.length&&people.length<pageSize){
    signal.throwIfAborted();
    const batch=ids.slice(start,start+pageSize-people.length);
    await add(await selectedPeers(table,space,actor,batch));
    start+=batch.length;
   }
   return finish(start<ids.length?start:undefined);
  }
  // Exact account and student number hits avoid inspecting the rest of
  // the directory. Never use the phone part of the identifier index here.
  if(term&&!search.after){
   const exact=await directoryPage(table,space,'users',{by:'studentIdentifier',value:normalizeStudentNumber(term),limit:pageSize});
   const rows=exact.cells.map(cell=>eligible(cell,actor)).filter((u):u is User=>
    !!u&&[u.id,u.studentNumber].some(x=>x?.toLowerCase()===term));
   if(rows.length&&!exact.after){
    await add(rows);
    if(people.length)return finish();
   }
  }
  let after=search.after;
  do{
   signal.throwIfAborted();
   const page=await directoryPage(table,space,'users',{by:'role',value:'学生端',after,limit:pageSize-people.length});
   await add(page.cells.map(cell=>eligible(cell,actor)).filter((u):u is User=>!!u));
   after=page.after;
  }while(after&&people.length<pageSize);
  return finish(after);
 });
}

export function useDiscussionPeers(store:Store,user:User,courseId:number|undefined,search:Search){
 const active=!!directoryState(store)?.partial&&user.role==='学生端'&&courseId===undefined;
 const [status,setStatus]=useState<{page?:Page;failed?:boolean}>({});
 const {term,section,selected,only}=search;
 const [cursor,setCursor]=useState<{key:string;stack:IDBValidKey[]}>({key:'',stack:[]});
 const key=JSON.stringify([user.id,section,term,only]),stack=cursor.key===key?cursor.stack:[],after=stack.at(-1);
 useEffect(()=>{
  if(!active)return;
  setStatus({});
  const control=new AbortController();
  peerPage(store,user.id,{term,section,selected,only,after},control.signal).then(
   page=>{if(!control.signal.aborted)setStatus({page})},
   ()=>{if(!control.signal.aborted)setStatus({failed:true})});
  return ()=>control.abort();
 },[active,store,user.id,term,section,selected,only,after]);
 if(!active)return;
 const next=status.page?.after;
 return {...status,
  back:status.page&&stack.length?()=>setCursor({key,stack:stack.slice(0,-1)}):undefined,
  more:next?()=>setCursor({key,stack:[...stack,next]}):undefined};
}
