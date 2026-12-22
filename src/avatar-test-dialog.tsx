import {useEffect,useRef,useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Avatar,Store,User} from './identity';
import {STORE_KEY,loadStore} from './identity';
import {defaultSoul,testAvatar} from './personal-avatar';
import {AvatarVoiceReadButton} from './avatar-voice-read';
import {skillsFor} from './student-skills';
import {isInstructionSkill,grsaiSkillInstruction} from './grsai-skill-text';
import {avatarTestQuote,avatarTestEstimate,settleAvatarTest} from './avatar-test-billing';
import {isLocalConnection,requestModelConnection} from './model-connection';
import {contentBlocked} from './content-safety';
import {persistEditorStore} from './local-persistence';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {ArrowUp,Coins,Cpu,MessageSquareText,ShieldAlert,Sparkles,X} from 'lucide-react';
import './avatar-test-dialog.css';

type Message={role:'user'|'assistant';content:string;cost?:number};
export function AvatarTestDialog({store,user,avatar,setStore,onClose}:{store:Store;user:User;avatar:Avatar;setStore:Dispatch<SetStateAction<Store>>;onClose:()=>void}){
 const [messages,setMessages]=useState<Message[]>([]),[input,setInput]=useState(''),[key,setKey]=useState(''),[error,setError]=useState(''),[sending,setSending]=useState(false);
 const [skillId,setSkillId]=useState('');
 const availableSkills=skillsFor(store,user).filter(k=>k.enabled&&k.avatarIds.includes(avatar.id)&&isInstructionSkill(k));
 const latest=useRef(store);latest.current=store;
 const abort=useRef<AbortController|null>(null),log=useRef<HTMLDivElement>(null),composer=useRef<HTMLTextAreaElement>(null);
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
  const skill=skillsFor(latest.current,user).find(k=>k.id===skillId&&k.enabled&&k.avatarIds.includes(avatar.id)&&isInstructionSkill(k));
  if(skillId&&!skill){setError('所选技能已停用或解除关联，请重新选择。');return}
  const system=[a.identity||defaultSoul.identity,a.values||defaultSoul.values,a.style||defaultSoul.style,a.boundaries||defaultSoul.boundaries,
   skill?grsaiSkillInstruction(skill,text):'',...test.hits.map(h=>h.title+'：'+h.content),...test.memories.map(m=>m.title+'：'+m.content)].join('\n');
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
   <header className="avatar-test-header">
    <div className="avatar-test-identity"><div className="avatar-test-face">{avatar.image?<img src={avatar.image} alt=""/>:<span>{avatar.name.trim().slice(0,1)||'AI'}</span>}</div><div className="avatar-test-title"><small>分身工作室 <span> / </span> 对话测试</small><h2>{avatar.name}</h2></div></div>
    <button className="avatar-test-close" aria-label="关闭对话测试" onClick={close}><X size={19}/></button>
   </header>
   <div className="avatar-test-meter"><span className="avatar-test-model"><Cpu size={15}/><span>{quote.model?.name||'模型待配置'}</span></span><span className="avatar-test-balance"><Coins size={15}/> 可用积分 <b>{quote.balance?.toFixed(4)??'—'}</b></span></div>
   {quote.error&&<div role="status" className="avatar-test-notice"><ShieldAlert size={17}/><span>{quote.error}</span></div>}
   {(availableSkills.length>0||skillId)&&<label className="avatar-test-skill">本轮测试技能<select aria-label="本轮测试技能" value={skillId} disabled={sending} onChange={e=>{setSkillId(e.target.value);setError('')}}><option value="">不指定技能</option>{skillId&&!availableSkills.some(k=>k.id===skillId)&&<option value={skillId} disabled>已失效，请重新选择</option>}{availableSkills.map(k=><option key={k.id} value={k.id}>{k.name}</option>)}</select><small>仅对后续发送的消息使用所选技能。</small></label>}
   {quote.connection&&!isLocalConnection(quote.connection)&&<label className="avatar-test-key">模型访问密钥<input type="password" autoComplete="off" value={key} onChange={e=>setKey(e.target.value)} placeholder="仅在本次弹窗内使用"/></label>}
   <div className="avatar-test-log" ref={log} role="log" aria-label="测试聊天记录">
    {!messages.length&&<div className="avatar-test-empty"><div className="avatar-test-emblem" aria-hidden="true"><MessageSquareText size={30} strokeWidth={1.6}/><Sparkles className="avatar-test-spark" size={15}/></div><b>开始测试对话</b><p>输入问题，体验当前分身的回答与表达风格。</p>
     <div className="avatar-test-starters" aria-label="快捷提问">{['介绍你的主要能力','举一个相关案例'].map(q=><button key={q} type="button" onClick={()=>{setInput(q);composer.current?.focus()}}>{q}</button>)}</div>
    </div>}
    {messages.map((m,i)=><div key={i} className={'avatar-test-message '+m.role}><small className="avatar-test-speaker">{m.role==='user'?'我':avatar.name}</small><div>{m.content}</div>{m.cost!==undefined&&<small>本轮扣除 {m.cost.toFixed(4)} 积分</small>}{m.role==='assistant'&&<AvatarVoiceReadButton avatarId={avatar.id} text={m.content}/>}</div>)}
    {sending&&<p className="avatar-test-wait" role="status">正在等待回复…</p>}
   </div>
   <form className="avatar-test-compose" onSubmit={e=>{e.preventDefault();void send()}}>
    {error&&<p className="avatar-test-error" role="alert">{error}</p>}
    <div className="avatar-test-input-box"><textarea ref={composer} aria-label="测试消息" data-dialog-initial-focus value={input} maxLength={2000} placeholder="输入你的问题…" onChange={e=>setInput(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send()}}}/>
     <div className="avatar-test-compose-tools"><small>按实际 Token 用量计费 <span>·</span> Shift + Enter 换行</small><button className="primary avatar-test-send" disabled={sending||!input.trim()||!quote.model}><ArrowUp size={16}/>{sending?'发送中…':'发送'}</button></div>
    </div>
   </form>
  </div>
 </div>;
}
