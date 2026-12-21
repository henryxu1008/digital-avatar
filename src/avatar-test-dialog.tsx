import {useEffect,useRef,useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Avatar,Store,User} from './identity';
import {STORE_KEY,loadStore} from './identity';
import {defaultSoul,testAvatar} from './personal-avatar';
import {avatarTestQuote,avatarTestEstimate,settleAvatarTest} from './avatar-test-billing';
import {isLocalConnection,requestModelConnection} from './model-connection';
import {contentBlocked} from './content-safety';
import {persistEditorStore} from './local-persistence';
import {useDialogKeyboard} from './use-dialog-keyboard';
import './avatar-test-dialog.css';

type Message={role:'user'|'assistant';content:string;cost?:number};
export function AvatarTestDialog({store,user,avatar,setStore,onClose}:{store:Store;user:User;avatar:Avatar;setStore:Dispatch<SetStateAction<Store>>;onClose:()=>void}){
 const [messages,setMessages]=useState<Message[]>([]),[input,setInput]=useState(''),[key,setKey]=useState(''),[error,setError]=useState(''),[sending,setSending]=useState(false);
 const latest=useRef(store);latest.current=store;
 const abort=useRef<AbortController|null>(null),log=useRef<HTMLDivElement>(null);
 const quote=avatarTestQuote(store,user,avatar.id);
 const close=()=>{if(sending&&!window.confirm('正在等待模型回复，确定关闭测试？'))return;abort.current?.abort();onClose()};
 const dialog=useDialogKeyboard(true,close);
 useEffect(()=>()=>abort.current?.abort(),[]);
 useEffect(()=>{if(log.current)log.current.scrollTop=log.current.scrollHeight},[messages,sending]);
 async function send(){
  const text=input.trim(),q=avatarTestQuote(latest.current,user,avatar.id);
  if(!text||abort.current)return;
  if(!q.model||!q.connection||!q.rates||q.balance===undefined||!q.signature){setError(q.error||'模型不可用');return}
  if(!isLocalConnection(q.connection)&&!key.trim()){setError('请输入模型访问密钥。');return}
  if(contentBlocked(latest.current,text,'对话输入')){setError('消息未通过内容安全规则。');return}
  const test=testAvatar(latest.current,user,avatar.id,text),a=latest.current.personal[user.id]?.avatars.find(x=>x.id===avatar.id);
  if(!test||!a){setError('分身权限已变更。');return}
  const system=[a.identity||defaultSoul.identity,a.values||defaultSoul.values,a.style||defaultSoul.style,a.boundaries||defaultSoul.boundaries,
   ...test.hits.map(h=>h.title+'：'+h.content),...test.memories.map(m=>m.title+'：'+m.content)].join('\n');
  if(q.balance<avatarTestEstimate(q.rates,[system,...messages.map(m=>m.content),text].join('\n'))){setError('可用积分不足以覆盖预估费用。');return}
  const controller=new AbortController();abort.current=controller;setSending(true);setError('');
  const authorization={id:crypto.randomUUID(),signature:q.signature};
  try{
   const result=await requestModelConnection(q.connection,q.model.name,key.trim(),[{role:'system',content:system},...messages.map(({role,content})=>({role,content})),{role:'user',content:text}],controller.signal,true);
   if(controller.signal.aborted)return;
   let current=latest.current;
   const raw=localStorage.getItem(STORE_KEY);
   if(raw&&raw!==JSON.stringify(current))current=loadStore();
   const next=settleAvatarTest(current,user,avatar.id,authorization,result);
   if(next===current){setError('回复未结算，可能是余额、模型配置或安全规则发生变化。');return}
   try{persistEditorStore(next,current)}catch{setError('积分流水保存失败，请检查存储空间。');return}
   latest.current=next;setStore(next);
   const cost=current.personal[user.id].points-next.personal[user.id].points;
   setMessages(old=>[...old,{role:'user',content:text},{role:'assistant',content:result.text,cost}]);setInput('');
  }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:'模型调用失败，本次未扣积分。')}
  finally{abort.current=null;setSending(false)}
 }
 return <div className="avatar-test-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)close()}}>
  <div className="avatar-test-dialog" ref={dialog} role="dialog" aria-modal="true" aria-label="分身对话测试">
   <header className="avatar-test-header"><div><small>分身工作室 · 对话测试</small><h2>{avatar.name}</h2></div><button aria-label="关闭对话测试" onClick={close}>×</button></header>
   <div className="avatar-test-meter"><span>{quote.model?.name||'模型未配置'}</span><span>可用积分 {quote.balance?.toFixed(4)??'—'}</span></div>
   {quote.error&&<p role="status" className="avatar-test-error">{quote.error}</p>}
   {quote.connection&&!isLocalConnection(quote.connection)&&<label className="avatar-test-key">模型访问密钥<input type="password" autoComplete="off" value={key} onChange={e=>setKey(e.target.value)} placeholder="仅在本次弹窗内使用"/></label>}
   <div className="avatar-test-log" ref={log} role="log" aria-label="测试聊天记录">
    {!messages.length&&<div className="avatar-test-empty"><b>开始测试对话</b><p>输入问题，体验当前分身的回复。每轮按模型 Token 用量扣除积分。</p></div>}
    {messages.map((m,i)=><div key={i} className={'avatar-test-message '+m.role}><div>{m.content}</div>{m.cost!==undefined&&<small>扣除 {m.cost.toFixed(4)} 积分</small>}</div>)}
    {sending&&<p role="status">正在等待回复…</p>}
   </div>
   <form className="avatar-test-compose" onSubmit={e=>{e.preventDefault();void send()}}>
    {error&&<p className="avatar-test-error" role="alert">{error}</p>}
    <textarea aria-label="测试消息" data-dialog-initial-focus value={input} maxLength={2000} placeholder="输入消息，Shift + Enter 换行" onChange={e=>setInput(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send()}}}/>
    <div><small>按实际 Token 用量计费</small><button className="primary" disabled={sending||!input.trim()||!quote.model}>{sending?'发送中…':'发送'}</button></div>
   </form>
  </div>
 </div>;
}
