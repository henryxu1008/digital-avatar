import test from 'node:test';
import assert from 'node:assert/strict';
import {chatChanges,chatRows,chatView,chatRoot,chatPrefixes,chatProjection,chatSearchText,sameChatRevision} from '../src/chat-records.ts';
import {chatQAReferenced,chatCourseReferenced,hiddenChatCount,verifiedAgentNote,withChatEvidence} from '../src/chat-references.ts';
import {updateMarketConversation} from '../src/market-conversations.ts';
import {coldChanged} from '../src/learning-records.ts';
import {StoreConflict} from '../src/history-storage.ts';

const scope=actor=>({actor,visitor:null,owners:new Set(actor?[actor]:[]),links:new Set()});
function apply(cells,changes,tag='seed'){
 for(const {key,value} of changes){
  if(!value)cells.delete(key);
  else cells.set(key,{value,key,tag});
 }
 return cells;
}
const time='2026-12-27T06:05:04.000Z';
const message=(id,text=id)=>({id,role:'user',text});
const personal={ledger:[],points:3,avatars:[],language:'zh',notes:[]};
const thread=(id,items=[message('m1')])=>({id,title:id,updatedAt:time,messages:items});
const market=(principalId,id)=>({principalId,id,agentKey:'service:a:p',updatedAt:time,messages:[{id:'visitor',role:'用户',text:principalId}]});
function mounted(store,cells,access){
 const prefixes=chatPrefixes(access);
 const part=new Map([...cells].filter(([k])=>prefixes.some(prefix=>k.startsWith(prefix))));
 assert(![...part.keys()].some(k=>k.startsWith('chat-body:')));
 return chatView(chatRoot(store),part,access);
}

test('one hundred thousand messages are streamed row by row, previews remain bounded, and incomplete backups fail closed',()=>{
 const messages=Array.from({length:100000},(_,i)=>message('p'+i));
 messages[0].documentText='private-attachment';
 messages.at(-1).text='文'.repeat(5000);
 const store={personal:{s:{...personal,generalChats:[thread('chat',messages)]}}};
 const source=chatRows(null,store,new Map());
 const first=source.next().value;
 assert.equal(first.key,'chat-body:["s","general","chat",0]');
 assert.strictEqual(first.value,messages[0]);
 const cells=apply(new Map(),[first]);apply(cells,source);
 const view=mounted(store,cells,scope('s'));
 const c=view.personal.s.generalChats[0];
 assert.equal(chatProjection(c).count,100000);
 assert.equal(c.messages.length,1);assert.equal(c.messages[0].text.length,120);
 assert(!JSON.stringify(view).includes('private-attachment'));
 assert.equal(chatView(chatRoot(store),cells,null).personal.s.generalChats[0].messages[0].documentText,'private-attachment');
 cells.delete(first.key);assert.throws(()=>chatView(chatRoot(store),cells,null),StoreConflict);
});

test('only the active account and visitor see their own threads, even with colliding IDs and quoted delimiters',()=>{
 const store={personal:{a:{...personal,generalChats:[thread('same')],favoriteConversations:['general:same']},'a",b':{...personal,generalChats:[thread('same')]},z:{...personal,generalChats:[],agentChats:{one:[]},courseChats:[],courseSummaryTasks:[]}},
  marketConversations:['a','a",b','visitor:a'].map(id=>market(id,'same')),
  serviceUsage:[{buyerId:'a',sessionId:'same',productName:'personal'},{buyerId:'visitor:a',sessionId:'same',productName:'visitor'}]};
 const cells=apply(new Map(),chatChanges(null,store,new Map()));
 assert.deepEqual(chatView(chatRoot(store),cells,null),store);
 assert(!chatRoot(store).marketConversations&&!chatRoot(store).personal.a.generalChats);
 const own=mounted(store,cells,scope('a'));
 assert.equal(own.marketConversations.length,1);
 assert.equal(own.marketConversations[0].historicalProductName,'personal');
 assert(!own.personal['a",b'].generalChats);
 const visitor=mounted(store,cells,{...scope(null),visitor:'a'});
 assert(!visitor.personal.a.generalChats&&!visitor.personal.a.favoriteConversations);
 assert.deepEqual(own.personal.a.favoriteConversations,['general:same']);
 const cleared={...own,personal:{...own.personal,a:{...own.personal.a,favoriteConversations:[]}}};
 assert(!coldChanged(own,cleared));
 assert.deepEqual(chatChanges(own,cleared,cells),[{key:'chat-favorites:["a","list"]',value:[]}]);
 assert.equal(visitor.marketConversations.length,1);
 assert.equal(visitor.marketConversations[0].historicalProductName,'visitor');
 assert.equal(visitor.marketConversations[0].principalId,'visitor:a');
 const both=mounted(store,cells,{...scope('a'),visitor:'a'});
 const renamed=updateMarketConversation({...both,visitorAccounts:[{id:'a'}]},{visitorId:'a'},'same',{title:'visitor rename'});
 assert.equal(renamed.marketConversations.find(c=>c.principalId==='a').title,undefined);
 assert.equal(renamed.marketConversations.find(c=>c.principalId==='visitor:a').title,'visitor rename');
 assert(!mounted(store,cells,scope(null)).marketConversations);
});

test('two optimistic appends, archive and deletion preserve the original unloaded messages without rewriting the root',()=>{
 const store={personal:{a:{...personal,generalChats:[thread('first',[message('m1'),message('m2')]),thread('second')]}}};
 const cells=apply(new Map(),chatRows(null,store,new Map()));
 let before=mounted(store,cells,scope('a'));
 function update(transform){
  const p=before.personal.a,next={...before,personal:{a:{...p,generalChats:transform(p.generalChats)}}};
  assert.equal(coldChanged(before,next),false);
  const changes=chatChanges(before,next,cells);
  apply(cells,changes);
  before=next;
  return changes;
 }
 for(const id of ['m3','m4']){
  const delta=update(([c,d])=>[{...c,messages:[...c.messages,message(id)]},d]);
  assert.deepEqual(delta.map(x=>x.key),['chat-body:["a","general","first",'+(Number(id[1])-1)+']','chat-general:["a","first"]']);
 }
 const renamed=update(([c,d])=>[{...c,title:'renamed',archivedAt:time},d]);
 assert.equal(renamed.length,1);assert.equal(chatSearchText(renamed[0].key,renamed[0].value),'renamed');
 const full=()=>chatView(chatRoot(before),cells,null).personal.a.generalChats;
 assert.deepEqual(full()[0].messages.map(m=>m.id),['m1','m2','m3','m4']);
 before=mounted(store,cells,scope('a'));
 assert.throws(()=>update(([c,d])=>[{...c,messages:[]},d]),StoreConflict);
 const removed=update(([,d])=>[d]);
 assert.equal(removed.length,5);assert.deepEqual(full().map(c=>c.id),['second']);
});

test('a model reply is tied to the original thread revision, independent of remounts or message count',()=>{
 const s={personal:{a:{...personal,generalChats:[thread('same')]}},marketConversations:[market('a','same')]};
 const cells=apply(new Map(),chatRows(null,s,new Map()));
 const load=()=>mounted(s,cells,scope('a'));
 for(const kind of ['general','market']){
  const get=()=>kind==='general'?load().personal.a.generalChats[0]:load().marketConversations[0];
  const original=get();
  assert(sameChatRevision(original,get()),'unrelated refresh');
  assert(!sameChatRevision(original,undefined),'deleted');
  const k='chat-'+kind+':["a","same"]';
  cells.set(k,{...cells.get(k),tag:'recreated'});
  assert(!sameChatRevision(original,get()),'recreated under the same ID and message count');
 }
});

test('cross-account evidence retains only authorized times, source versions and reference counts',()=>{
 const turn={courseId:11,time:73,q:'hidden-q',a:'hidden-a',sources:['book'],mode:'课堂答疑',
  qaRef:{id:'q1',question:'hidden-q',version:1},aiSources:[{kind:'qa',id:'q2'}],
  documentRef:{material:'book',assetId:'v1',label:'chapter',excerpt:'sensitive'}};
 const agent={q:'from-agent',a:'reply',qaRef:{id:'q3'}};
 const note={id:'agent-note',agentSnapshot:{...agent,agentId:'bot',index:0}};
 const store={personal:{s:{...personal,courseChats:[turn,{...turn,time:74,courseId:12}],
  agentChats:{bot:[agent]},learningNotes:[note],knowledgeBases:[{entries:[{sourceChatTime:73}]}],
  courseSummaryTasks:[{id:'one',courseId:11},{id:'two',courseId:13}]},t:personal}};
 const cells=apply(new Map(),chatRows(null,store,new Map()));
 assert.deepEqual(chatView(chatRoot(store),cells,null),store);
 const teacher=mounted(store,cells,{...scope('t'),owners:new Set(['t','s']),courses:new Set([11])});
 assert(!teacher.personal.s.courseChats&&!teacher.personal.s.agentChats&&!teacher.personal.s.courseSummaryTasks);
 assert.equal(hiddenChatCount(teacher),2);assert.equal(hiddenChatCount(teacher,11,'book'),1);
 for(const id of ['q1','q2','q3'])assert(chatQAReferenced(teacher,id));
 assert(chatCourseReferenced(teacher,13));
 const evidence=withChatEvidence(teacher,'s',true).personal.s.courseChats;
 assert.deepEqual(evidence.map(t=>t.time),[73]);
 assert(!JSON.stringify(evidence).match(/hidden|sensitive/));
 const stranger=mounted(store,cells,scope(null));
 assert(!withChatEvidence(stranger,'s',true).personal.s.courseChats);
 assert.deepEqual(withChatEvidence(stranger,'s').personal.s.courseChats.map(c=>c.time),[73]);
 assert(verifiedAgentNote(teacher,'s',note));assert(!verifiedAgentNote(teacher,'s',{...note}));
 const actor=mounted(store,cells,scope('s'));
 assert.equal(hiddenChatCount(actor),0);
 const p=actor.personal.s,next={...actor,personal:{...actor.personal,s:{...p,courseChats:[...p.courseChats,{...turn,time:75}],courseSummaryTasks:[{id:'three',courseId:11},...p.courseSummaryTasks]}}};
 const changes=chatChanges(actor,next,cells);
 assert.deepEqual(changes.map(x=>x.key),['chat-course:["s",2]','chat-source:["s",2]','chat-summary:["s",2]','chat-refs:["s"]']);
 assert.deepEqual(chatView(chatRoot(store),apply(cells,changes),null).personal.s,next.personal.s);
});
