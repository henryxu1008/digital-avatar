import {marketEnabled} from './service-market-route.ts';
import {useProductPage} from './product-pages';
import {useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Store} from './identity';
import type {DiscoverAgent} from './agent-directory';
import {MarketConversation} from './market-workspace';
import {VisitorSessionList,VisitorConversationEmpty} from './visitor-session-list';
import {ProductFeedbackForm} from './product-feedback-ui';
import {marketEntries,marketSessions,startMarketConversation,updateMarketConversation} from './market-conversations';

export function StaffMarketWorkspace({store,setStore,platform,userId,entryKey,sessionId,onOpen,onBrowse}:{store:Store;setStore:Dispatch<SetStateAction<Store>>;platform:DiscoverAgent[];userId:string;entryKey:string;sessionId:string;onOpen:(key:string,id:string)=>void;onBrowse:()=>void}){
 const [query,setQuery]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 useProductPage(store,marketEnabled?undefined:{kind:'service',keys:[entryKey]});
 const principal={userId},entries=marketEntries(store,platform),sessions=marketSessions(store,principal);
 const entry=entries.find(e=>e.key===entryKey);
 const selected=sessionId?sessions.find(c=>c.id===sessionId&&c.agentKey===entryKey):sessions.find(c=>c.agentKey===entryKey&&!c.archivedAt);
 const canLeave=()=>{if(busy){setNotice('请等待当前回复完成，或先停止等待。');return false}setNotice('');return true};
 const open=(key:string,id:string)=>{if(canLeave())onOpen(key,id)};
 const create=()=>{
  if(!canLeave()||!entry)return;
  const existing=sessions.find(c=>c.agentKey===entryKey&&!c.archivedAt&&!c.messages.length);
  if(existing){onOpen(entryKey,existing.id);return}
  const result=startMarketConversation(store,principal,platform,entryKey);
  if(!result.id){setNotice('该服务暂不可开启会话。');return}
  if(!marketEnabled)setStore(result.store);onOpen(entryKey,result.id);
 };
 return <div className="visitor-conversation-workspace staff-market-workspace">
  <div className="visitor-conversation-heading"><h1>我的会话</h1><p>继续已有对话，或从资源广场开启新会话。</p></div>
  <div className="market-session-layout">
   <VisitorSessionList store={store} sessions={sessions} entries={entries} query={query} onQuery={setQuery} selectedId={selected?.id} canNew={!!entry} onNew={create}
    onSelect={c=>open(c.agentKey,c.id)} onUpdate={(id,change)=>{if(canLeave()){if(marketEnabled)setNotice('正式会话暂不支持该操作。');else setStore(s=>updateMarketConversation(s,principal,id,change))}}}
    feedback={!marketEnabled&&entry?.products[0]?<ProductFeedbackForm key={JSON.stringify([userId,entry.ownerId,entry.products[0].id])} store={store} setStore={setStore} principal={principal} ownerId={entry.ownerId||'platform'} productId={entry.products[0].id}/>:undefined}/>
   {entry||selected?<MarketConversation key={sessionId||entryKey} store={store} setStore={setStore} platform={platform} principal={principal} entryKey={entryKey} sessionId={selected?.id} feedbackInSidebar catalogPresentation onBusyChange={setBusy}/>:<VisitorConversationEmpty unavailable={!!entryKey} hasHistory={sessions.some(c=>!c.archivedAt)} onBrowse={onBrowse}/>}
  </div>
  {notice&&<p role="status">{notice}</p>}
 </div>;
}
