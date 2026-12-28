import type {CourseChat,Store} from './identity.ts';
import type {Access} from './account-records.ts';
import type {Cell} from './learning-database.ts';
import type {Change} from './learning-records.ts';
import type {GeneralChat} from './general-conversation.ts';
import type {MarketConversation} from './market-conversations.ts';
import {StoreConflict} from './history-storage.ts';
import {attachChatReferences,buildChatReferences,courseEvidence,withoutChatReferences,type ChatReferences} from './chat-references.ts';

export {withoutChatReferences};
type Kind='general'|'market';
type Chat=GeneralChat|MarketConversation;
type Message=Chat['messages'][number];
type Header={chat:Chat;count:number;order:number;productName?:string;replyId?:string};
type Projection={owner:string;kind:Kind;tag:string;count:number;preview:number;replyId?:string};
const projection=Symbol('chat directory');
export const chatProjection=(chat:Chat)=>(chat as Chat&{[projection]?:Projection})[projection];
// Keep the revision that supplied the model's context. Comparing with the
// freshly mounted store by object identity would reject unrelated updates.
export function sameChatRevision(before?:Chat,after?:Chat){
 if(before===after)return true;
 if(!before||!after||before.id!==after.id)return false;
 const a=chatProjection(before),b=chatProjection(after);
 if(!a||!b||a.owner!==b.owner||a.kind!==b.kind||a.tag!==b.tag||a.count!==b.count)return false;
 // While an optimistic edit is queued it can still carry the old tag.
 return before.archivedAt===after.archivedAt&&before.title===after.title&&before.messages.length===after.messages.length&&
  before.messages.every((m,i)=>m.id===after.messages[i].id);
}
const key=(kind:string,...ids:(string|number)[])=>'chat-'+kind+':'+JSON.stringify(ids);
export const chatBodyKey=(owner:string,kind:Kind,id:string,index:number)=>key('body',owner,kind,id,index);
const ownerPrefix=(kind:string,id:string)=>key(kind,id).slice(0,-1)+',';
const conflict=():never=>{throw new StoreConflict()};

export function chatRoot(store:Store):Store{
 const {marketConversations,personal,...root}=withoutChatReferences(store);
 return {...root,personal:Object.fromEntries(Object.entries(personal).map(([id,p])=>{
  const {courseChats,agentChats,courseSummaryTasks,generalChats,favoriteConversations,...profile}=p;
  return [id,profile];
 }))};
}
export function chatPrefixes(scope:Access){
 const out=['chat-refs:',ownerPrefix('empty','')];
 if(scope.actor){
  for(const kind of ['general','market','agent','course','summary','empty','favorites'])out.push(ownerPrefix(kind,scope.actor));
  if(scope.courses?.size)for(const owner of scope.owners)if(owner!==scope.actor)out.push(ownerPrefix('source',owner));
 }
 if(scope.visitor)out.push(ownerPrefix('market','visitor:'+scope.visitor));
 return out;
}

export function chatSearchText(k:string,value:unknown):string{
 if(k.startsWith('chat-body:'))return (value as Message|undefined)?.text??'';
 if(!k.startsWith('chat-market:')&&!k.startsWith('chat-general:'))return '';
 const h=value as Header|undefined;
 return [h?.chat.title,h?.productName].filter(Boolean).join(' ');
}

// Body rows are append-only. A rename, archive or another optimistic turn
// never reads or rewrites the existing body. The parent CAS serializes all
// changes to this thread, including deletion of unmounted message rows.
function* threads(before:Chat[]|undefined,after:Chat[]|undefined,owner:string|undefined,
 cells:Map<string,Cell>,store:Store,seed:boolean):Generator<Change>{
 if(before===after)return;
 const kind:Kind=owner===undefined?'market':'general';
 const principal=(c:Chat)=>owner??(c as MarketConversation).principalId;
 const directory=(c:Chat)=>key(kind,principal(c),c.id);
 const old=new Map((before??[]).map(c=>[directory(c),c]));
 const empty=key('empty',owner??'',kind);
 if(after?.length===0&&!cells.has(empty))yield {key:empty,value:true};
 if(after===undefined&&cells.has(empty))yield {key:empty};
 const seen=new Set<string>(),products=new Map<string,string>(),memoryRefs=new Map<string,Set<string>>();
 if(kind==='market'){
  for(const u of store.serviceUsage??[]){
   const id=key('market',u.buyerId,u.sessionId);
   if(!products.has(id))products.set(id,u.productName);
  }
 }
 const rank=seed?0:Date.now()*1000;
 for(const [i,c] of (after??[]).entries()){
  const k=directory(c),id=principal(c),prev=old.get(k);
  if(!c.id||!id||seen.has(k))conflict();
  seen.add(k);
  if(c===prev)continue;
  const header=cells.get(k)?.value as Header|undefined;
  if(!seed&&!!header!==!!prev)conflict();
  const existing=prev?.messages??[],start=header?.count??0;
  if(!Array.isArray(c.messages)||existing.length>start)conflict();
  if(c.messages!==existing&&!existing.every((m,n)=>m===c.messages[n]))conflict();
  let replyId=header?.replyId;
  for(let n=existing.length;n<c.messages.length;n++){
   const message=c.messages[n];
   if(!message.id||typeof message.text!=='string')conflict();
   if(message.role==='assistant'||message.role==='分身')replyId=message.id;
   yield {key:chatBodyKey(id,kind,c.id,start+n-existing.length),value:message};
  }
  // Only small display fields and explicitly referenced personal memory
  // questions are required before the selected conversation is opened.
  const preview:Message[]=[];
  if(kind==='market'&&store.personal[id]?.memories?.length){
   if(!memoryRefs.has(id))memoryRefs.set(id,new Set(store.personal[id].memories!.flatMap(m=>m.sourceRefs||[m.sourceRef??''])));
   const refs=memoryRefs.get(id)!;
   for(const m of c.messages)if(m.role==='用户'&&refs.has('market:'+c.id+':'+m.id))preview.push({id:m.id,role:m.role,text:m.text});
  }
  let last=c.messages.at(-1);
  for(let n=c.messages.length-1;n>=0;n--){
   const m=c.messages[n];
   if(m.role==='user'||m.role==='用户'){last=m;break}
  }
  if(last&&preview.at(-1)?.id!==last.id)preview.push({id:last.id,role:last.role,text:last.text.slice(0,120)});
  const {[projection]:_,historicalProductName,...meta}=c as Chat&{[projection]?:Projection;historicalProductName?:string};
  const chat={...meta,messages:preview} as Chat;
  const count=start+c.messages.length-existing.length;
  const value:Header={chat,count,order:header&&(count===start||i!==0)?header.order:rank-i,replyId,
   productName:products.get(k)??header?.productName??historicalProductName};
  yield {key:k,value};
 }
 for(const [k,c] of old)if(!seen.has(k)){
  const header=cells.get(k)?.value as Header|undefined;
  if(!header)throw new StoreConflict();
  yield {key:k};
  for(let n=0;n<header.count;n++)yield {key:chatBodyKey(principal(c),kind,c.id,n)};
 }
}

// Course questions and agent sessions have no durable ID in older
// snapshots. Use their stable ordinal (newest-first summaries use reverse
// ordinals) so appending a turn does not renumber any existing entries.
function* series<T>(kind:string,owner:string,before:T[]|undefined,after:T[]|undefined,agent?:string,evidence?:(value:T)=>CourseChat):Generator<Change>{
 if(before===after)return;
 const parts=agent===undefined?[owner]:[owner,agent];
 function at(rows:T[]|undefined,i:number){return kind==='summary'?rows?.[rows.length-i-1]:rows?.[i]}
 for(let i=0;i<Math.max(before?.length??0,after?.length??0);i++){
  const prev=at(before,i),value=at(after,i);
  if(prev===value)continue;
  yield {key:key(kind,...parts,i),value};
  if(evidence)yield {key:key('source',owner,i),value:value&&evidence(value)};
 }
}
export function* chatRows(before:Store|null,next:Store,cells:Map<string,Cell>):Generator<Change>{
 const previous=before?.personal??{};
 for(const owner of new Set([...Object.keys(previous),...Object.keys(next.personal)])){
  const old=previous[owner],p=next.personal[owner];
  if(old===p)continue;
  yield* threads(old?.generalChats,p?.generalChats,owner,cells,next,!before);
  if(old?.favoriteConversations!==p?.favoriteConversations)yield {key:key('favorites',owner,'list'),value:p?.favoriteConversations};
  const changed=old?.courseChats!==p?.courseChats||old?.agentChats!==p?.agentChats||old?.courseSummaryTasks!==p?.courseSummaryTasks;
  if(!changed&&old?.learningNotes===p?.learningNotes&&old?.knowledgeBases===p?.knowledgeBases)continue;
  if(changed){
   yield* series('course',owner,old?.courseChats,p?.courseChats,undefined,courseEvidence);
   yield* series('summary',owner,old?.courseSummaryTasks,p?.courseSummaryTasks);
   const agents=new Set([...Object.keys(old?.agentChats??{}),...Object.keys(p?.agentChats??{})]);
   for(const id of agents)yield* series('agent',owner,old?.agentChats?.[id],p?.agentChats?.[id],id);
  }
  if(!changed&&!p?.courseChats&&!p?.agentChats&&!p?.courseSummaryTasks)continue;
  const k=key('refs',owner);
  const value=p&&(p.courseChats||p.agentChats||p.courseSummaryTasks)?
   {index:buildChatReferences(p),course:p.courseChats?.length,summary:p.courseSummaryTasks?.length,
    agents:p.agentChats&&Object.entries(p.agentChats).map(([id,rows])=>[id,rows.length])}:undefined;
  if(JSON.stringify(value)!==JSON.stringify(cells.get(k)?.value))yield {key:k,value};
 }
 yield* threads(before?.marketConversations,next.marketConversations,undefined,cells,next,!before);
}
export function chatChanges(before:Store|null,next:Store,cells:Map<string,Cell>):Change[]{
 return Array.from(chatRows(before,next,cells));
}

type References={index:ChatReferences;course?:number;summary?:number;agents?:[string,number][]};
export function chatView(view:Store,cells:Map<string,Cell>,scope:Access|null):Store{
 const root=chatRoot(view);
 const indexes=new Map<string,ChatReferences>(),evidence=new Map<string,CourseChat[]>();
 const threads:{owner:string;kind:Kind;header:Header}[]=[];
 const read=(k:string)=>cells.get(k)?.value??conflict();
 function series<T>(kind:string,owner:string,count:number,agent?:string){
  if(!Number.isSafeInteger(count)||count<0||count>cells.size)conflict();
  const parts=agent===undefined?[owner]:[owner,agent],out:T[]=[];
  for(let i=0;i<count;i++)out.push(read(key(kind,...parts,i)) as T);
  return kind==='summary'?out.reverse():out;
 }
 for(const [k,cell] of cells){
  if(!k.startsWith('chat-')||k.startsWith('chat-body:'))continue;
  const prefix=k.slice(5,k.indexOf(':'));
  if(!['general','market','refs','empty','source','favorites'].includes(prefix))continue;
  const [owner,id]=JSON.parse(k.slice(k.indexOf(':')+1));
  if(prefix==='source'){
   const turn=cell.value as CourseChat;
   if(scope&&owner!==scope.actor&&scope.owners.has(owner)&&scope.courses?.has(turn.courseId)){
    if(!evidence.has(owner))evidence.set(owner,[]);
    evidence.get(owner)!.push(turn);
   }
   continue;
  }
  if(prefix==='empty'&&id==='market'){
   root.marketConversations=[];
   continue;
  }
  if(prefix==='market'){
   if(scope&&owner!==scope.actor&&(!scope.visitor||owner!=='visitor:'+scope.visitor))continue;
   threads.push({owner,kind:prefix,header:cell.value as Header});
   continue;
  }
  // A former student's course, question and material references still
  // protect history after their profile leaves the mounted directory.
  if(prefix==='refs'&&scope&&owner!==scope.actor){
   indexes.set(owner,(cell.value as References).index);continue;
  }
  const p=root.personal[owner];
  if(!p)continue;
  if(prefix==='refs'){
   const refs=cell.value as References;
   if(refs.course!==undefined)p.courseChats=series('course',owner,refs.course);
   if(refs.summary!==undefined)p.courseSummaryTasks=series('summary',owner,refs.summary);
   if(refs.agents)p.agentChats=Object.fromEntries(refs.agents.map(([id,n])=>[id,series('agent',owner,n,id)]));
  }else if(!scope||owner===scope.actor){
   if(prefix==='general')threads.push({owner,kind:prefix,header:cell.value as Header});
   else if(prefix==='empty'&&id==='general')p.generalChats=[];
   else if(prefix==='favorites')p.favoriteConversations=cell.value as string[];
  }
 }
 threads.sort((a,b)=>b.header.order-a.header.order);
 for(const {owner,kind,header} of threads){
  const {chat,count,productName,replyId}=header;
  const parent=cells.get(key(kind,owner,chat.id));
  if(!Number.isSafeInteger(count)||count<0||count<chat.messages.length||
   (kind==='market'&&(chat as MarketConversation).principalId!==owner)||
   !parent?.tag||parent.value!==header)throw new StoreConflict();
  let row:Chat;
  if(scope){
   const info:Projection={owner,kind,tag:parent.tag,count,preview:chat.messages.length,replyId};
   row=Object.assign({...chat},productName?{historicalProductName:productName}:{},{[projection]:info});
  }else{
   if(count>cells.size)conflict();
   const messages:Message[]=[];
   for(let i=0;i<count;i++)messages.push(read(chatBodyKey(owner,kind,chat.id,i)) as Message);
   row={...chat,messages} as Chat;
  }
  if(kind==='market')(root.marketConversations??=[]).push(row as MarketConversation);
  else (root.personal[owner].generalChats??=[]).push(row as GeneralChat);
 }
 return scope?attachChatReferences(root,indexes,evidence):root;
}
