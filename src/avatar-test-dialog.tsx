import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Avatar,Store,User} from './identity';
import {STORE_KEY,loadStore} from './identity';
import {defaultSoul,testAvatar} from './personal-avatar';
import {useReplyReadAloud} from './reply-read-aloud';
import {VoiceNotice} from './voice-notice';
import {ComposerTools} from './composer-tools';
import {PendingAttachment} from './chat-attachments';
import {readCourseAttachment} from './course-chat-attachment';
import {runtimeValues} from './runtime-settings';
import {skillsFor} from './student-skills';
import {isInstructionSkill,grsaiSkillInstruction} from './grsai-skill-text';
import {avatarTestQuote,avatarTestEstimate,settleAvatarTest} from './avatar-test-billing';
import {courseAIAvailable,courseAIGateway} from './course-ai-gateway';
import {studentModelReady} from './student-ai-client';
import type {GrsaiResult} from './grsai-client';
import type {TrainingProduct} from './training-commerce';
import {serviceReviewTestQuote,serviceReviewTestMessages,settleServiceReviewTest} from './service-review-test';
import {contentBlocked} from './content-safety';
import {persistEditorStore} from './local-persistence';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {ModelTestResponse} from './model-test-response';
import {ArrowUp,Coins,MessageSquareText,ShieldAlert,Sparkles,Volume2,VolumeX,X} from 'lucide-react';
import './avatar-test-dialog.css';

type Message={role:'user'|'assistant';content:string;cost?:number;attachment?:string;prompt?:string;seconds?:number};
type Pending={question:string;file:File|null;failed:boolean};
export function AvatarTestDialog({store,user,avatar,setStore,onClose,review,conversationMode=false}:{store:Store;user:User;avatar:Avatar;setStore:Dispatch<SetStateAction<Store>>;onClose:()=>void;review?:{owner:User;product:TrainingProduct};conversationMode?:boolean}){
 const [messages,setMessages]=useState<Message[]>([]),[input,setInput]=useState(''),[error,setError]=useState(''),[sending,setSending]=useState(false);
 const [file,setFile]=useState<File|null>(null),[listening,setListening]=useState(false);
 const [pending,setPending]=useState<Pending|null>(null);
 const [phase,setPhase]=useState(''),[elapsed,setElapsed]=useState(0);
 const availableCache=useRef<{expires:number;promise:ReturnType<typeof courseAIAvailable>}|null>(null);
 const getAvailable=useCallback(()=>{
  const cached=availableCache.current;
  if(cached&&cached.expires>Date.now())return cached.promise;
  const promise=courseAIAvailable();
  availableCache.current={expires:Date.now()+15000,promise};
  void promise.catch(()=>{if(availableCache.current?.promise===promise)availableCache.current=null});
  return promise;
 },[]);
 const replies=useMemo(()=>messages.map((m,i)=>({id:'test-'+i,role:m.role,text:m.content})),[messages]);
 const reader=useReplyReadAloud(replies,review?{reviewVoice:{ownerId:review.owner.id,avatarId:avatar.id}}:{avatarId:avatar.id});
 const latest=useRef(store);latest.current=store;
 const abort=useRef<AbortController|null>(null),log=useRef<HTMLDivElement>(null),composer=useRef<HTMLTextAreaElement>(null);
 const recoveryKey=review?'digital-avatar:pending-service-review-test:'+user.id:'digital-avatar:pending-avatar-test:'+user.id;
 const recoveryStarted=useRef(false);
 const reviewRecoveryStarted=useRef(false);
 const quote=review?{...serviceReviewTestQuote(store,user,review.owner,review.product),balance:undefined,error:undefined}:avatarTestQuote(store,user,avatar.id);
 const close=()=>{if(sending&&!window.confirm('正在等待模型回复，确定关闭测试？'))return;if(recoveryKey)sessionStorage.removeItem(recoveryKey);abort.current?.abort();onClose()};
 const dialog=useDialogKeyboard(true,close);
 useEffect(()=>()=>abort.current?.abort(),[]);
 useEffect(()=>{void getAvailable().catch(()=>{})},[getAvailable]);
 useEffect(()=>{
  if(review||recoveryStarted.current)return;
  let saved:{version?:number;userId?:string;avatarId?:number;question?:string;prompt?:string;attachment?:string;authorization?:{id:string;signature:string};context?:string;messages?:Message[];params?:{modelId:number;revision:number;id:string;context:string;messages:{role:'user'|'assistant';content:string}[]};startedAt?:number}|null=null;
  try{saved=JSON.parse(sessionStorage.getItem(recoveryKey)||'null')}catch{sessionStorage.removeItem(recoveryKey)}
  if(!saved)return;
  if(saved.version!==1||saved.userId!==user.id||saved.avatarId!==avatar.id||!saved.question||!saved.prompt||!saved.authorization||!saved.params?.id||Date.now()-(saved.startedAt||0)>24*60*60*1000){sessionStorage.removeItem(recoveryKey);return}
  recoveryStarted.current=true;setMessages(saved.messages||[]);setInput('');setFile(null);setPending({question:saved.question,file:null,failed:false});setSending(true);setError('');setPhase('正在接回上次未完成的回复');
  const interrupted=saved,controller=new AbortController();abort.current=controller;
  void (async()=>{
   try{
    const result=await courseAIGateway<GrsaiResult>('avatar-test-chat',interrupted.params!,controller.signal);
    if(controller.signal.aborted)return;
    const current=latest.current,q=avatarTestQuote(current,user,avatar.id,interrupted.question!);
    if(!q.signature||q.signature!==interrupted.authorization!.signature)throw Error('分身配置或模型已变化，恢复的回复未保存。');
    let base=current;const raw=localStorage.getItem(STORE_KEY);if(raw&&raw!==JSON.stringify(current))base=loadStore();
    const marker='分身对话测试 · '+interrupted.authorization!.id,alreadySettled=base.personal[user.id].ledger.some(l=>l.reason.startsWith(marker));
    const next=alreadySettled?base:settleAvatarTest(base,user,avatar.id,interrupted.authorization!,result,interrupted.question!);
    if(next===base&&!alreadySettled)throw Error('回复已取回，但余额或授权状态已变化，未能写入会话。请核对积分流水。');
    if(!alreadySettled)persistEditorStore(next,base);latest.current=next;setStore(next);
    const cost=alreadySettled?Math.abs(base.personal[user.id].ledger.find(l=>l.reason.startsWith(marker))?.amount||0):base.personal[user.id].points-next.personal[user.id].points;
    setMessages([...(interrupted.messages||[]),{role:'user',content:interrupted.question!,...(interrupted.attachment?{attachment:interrupted.attachment}:{}),...(interrupted.attachment?{prompt:interrupted.prompt}:{})},{role:'assistant',content:result.text,cost,seconds:(result.requestMs||0)/1000}]);
    setPending(null);sessionStorage.removeItem(recoveryKey);
   }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?'刷新恢复失败：'+e.message:'刷新恢复失败，请检查网络后重试。')}
   finally{abort.current=null;setSending(false)}
  })();
 },[review,recoveryKey,user.id,avatar.id,setStore]);
 useEffect(()=>{
  if(!review||reviewRecoveryStarted.current)return;
  let saved:{version?:number;userId?:string;ownerId?:string;productId?:string;productVersion?:string;avatarId?:number;question?:string;prompt?:string;attachment?:string;signature?:string;id?:string;context?:string;messages?:Message[];params?:{modelId:number;revision:number;id:string;context:string;messages:{role:'user'|'assistant';content:string}[]};startedAt?:number}|null=null;
  try{saved=JSON.parse(sessionStorage.getItem(recoveryKey)||'null')}catch{sessionStorage.removeItem(recoveryKey)}
  if(!saved)return;
  if(saved.version!==1||saved.userId!==user.id||saved.ownerId!==review.owner.id||saved.productId!==review.product.id||saved.productVersion!==review.product.updatedAt||saved.avatarId!==avatar.id||!saved.question||!saved.prompt||!saved.signature||!saved.id||!saved.params?.id||Date.now()-(saved.startedAt||0)>24*60*60*1000){sessionStorage.removeItem(recoveryKey);return}
  const currentQuote=serviceReviewTestQuote(latest.current,user,review.owner,review.product,saved.question);
  if(!currentQuote||currentQuote.signature!==saved.signature){sessionStorage.removeItem(recoveryKey);setError('审核对象或模型配置已变化，未恢复旧回复。');return}
  reviewRecoveryStarted.current=true;setMessages(saved.messages||[]);setInput('');setFile(null);setPending({question:saved.question,file:null,failed:false});setSending(true);setError('');setPhase('正在接回上次未完成的回复');
  const interrupted=saved,controller=new AbortController();abort.current=controller;
  void (async()=>{
   try{
    const result=await courseAIGateway<GrsaiResult>('review-ai-chat',interrupted.params!,controller.signal);
    if(controller.signal.aborted)return;
    let base=latest.current;const raw=localStorage.getItem(STORE_KEY);if(raw&&raw!==JSON.stringify(base))base=loadStore();
    const alreadySettled=base.tokenUsage?.some(x=>x.id===interrupted.id);
    const next=alreadySettled?base:settleServiceReviewTest(base,user,review.owner,review.product,interrupted.question!,interrupted.signature!,interrupted.id!,result);
    if(next===base&&!alreadySettled)throw Error('回复已取回，但服务版本或安全规则已变化，无法保存审核用量。');
    if(!alreadySettled)persistEditorStore(next,base);latest.current=next;setStore(next);
    const points=next.tokenUsage?.find(x=>x.id===interrupted.id)?.points;
    setMessages([...(interrupted.messages||[]),{role:'user',content:interrupted.question!,...(interrupted.attachment?{attachment:interrupted.attachment,prompt:interrupted.prompt}:{})},{role:'assistant',content:result.text,cost:points,seconds:(result.requestMs||0)/1000}]);
    setPending(null);sessionStorage.removeItem(recoveryKey);
   }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?'刷新恢复失败：'+e.message:'刷新恢复失败，请检查网络后重试。')}
   finally{abort.current=null;setSending(false)}
  })();
 },[review,recoveryKey,user.id,avatar.id,setStore]);
 useEffect(()=>{
  if(!sending)return;
  const start=performance.now();setElapsed(0);
  const timer=window.setInterval(()=>setElapsed(Math.floor((performance.now()-start)/1000)),1000);
  return()=>window.clearInterval(timer);
 },[sending]);
 useEffect(()=>{if(log.current)log.current.scrollTop=log.current.scrollHeight},[messages,sending,pending]);
 async function send(){
  if(review){await sendReview();return}
  const text=input.trim(),question=text||'请总结附件内容',q=avatarTestQuote(latest.current,user,avatar.id,question);
  if((!text&&!file)||abort.current||listening)return;
  if(!q.model||!q.connection||!q.rates||q.balance===undefined||!q.signature){setError(q.error||'模型不可用');return}
  if(contentBlocked(latest.current,question,'对话输入')){setError('消息未通过内容安全规则。');return}
  const test=testAvatar(latest.current,user,avatar.id,question),a=latest.current.personal[user.id]?.avatars.find(x=>x.id===avatar.id);
  if(!test||!a){setError('分身权限已变更。');return}
  const skills=skillsFor(latest.current,user).filter(k=>k.enabled&&k.avatarIds.includes(avatar.id)&&isInstructionSkill(k));
  const instructions=skills.map(k=>grsaiSkillInstruction(k,text)).filter(Boolean);
  const system=[a.identity||defaultSoul.identity,a.values||defaultSoul.values,a.style||defaultSoul.style,a.boundaries||defaultSoul.boundaries,
   '已挂载技能（根据用户问题自动应用相关技能）：',...instructions,...test.hits.map(h=>h.title+'：'+h.content),...test.memories.map(m=>m.title+'：'+m.content)].filter(Boolean).join('\n');
  if(system.length>12000){setError('分身配置与参考资料超出测试上下文长度，请精简后重试。');return}
  if(q.balance<avatarTestEstimate(q.rates,[system,...messages.map(m=>m.content),question].join('\n'))){setError('可用积分不足以覆盖预估费用。');return}
  const controller=new AbortController();abort.current=controller;setSending(true);setError('');
  setPending({question,file,failed:false});setInput('');setFile(null);setPhase('正在准备请求');
  const started=performance.now();
  let completed=false;
  const authorization={id:crypto.randomUUID(),signature:q.signature};
  try{
   const availablePromise=getAvailable();
   // Parsing an attachment and checking the platform catalog can run together.
   void availablePromise.catch(()=>{});
   let prompt=question;
   if(file){
    const sections=await readCourseAttachment(file);
    const body=sections.map(s=>s.label+'\n'+s.text).join('\n\n').trim().slice(0,12000);
    if(!sections.some(s=>s.text.trim()))throw Error('附件没有可提取的正文，请使用包含文字的文档。');
    if(contentBlocked(latest.current,body,'对话输入'))throw Error('附件正文未通过内容安全规则。');
    prompt=question+'\n\n附件：'+file.name+'\n'+body;
    if(q.balance<avatarTestEstimate(q.rates,[system,...messages.map(m=>m.content),prompt].join('\n')))throw Error('可用积分不足以覆盖附件的预估费用。');
   }
   const available=await availablePromise;
   if(controller.signal.aborted)return;
   const managed=available.configs.find(c=>studentModelReady(q.model!,c));
   if(!managed){setError('当前匹配的模型尚未同步到管理端网关，请联系管理员。');return}
   const history=messages.slice(-24).map(({role,content,prompt})=>({role,content:prompt||content}));
   while(history.length>=2&&history.reduce((n,m)=>n+m.content.length,0)+prompt.length>60000)history.splice(0,2);
   const requestMessages=[...history,{role:'user' as const,content:prompt}],params={modelId:q.model.id,revision:managed.revision,id:authorization.id,context:system,messages:requestMessages};
   if(recoveryKey)try{sessionStorage.setItem(recoveryKey,JSON.stringify({version:1,userId:user.id,avatarId:avatar.id,question,prompt,attachment:file?.name,authorization,context:system,messages,params,startedAt:Date.now()}))}catch{setError('浏览器无法暂存本轮恢复信息；若刷新页面，正在生成的回复可能无法自动接回。')}
   setPhase('模型正在生成回复');
   const result=await courseAIGateway<GrsaiResult>('avatar-test-chat',params,controller.signal);
   if(controller.signal.aborted)return;
   setPhase('正在结算积分');
   let current=latest.current;
   const raw=localStorage.getItem(STORE_KEY);
   if(raw&&raw!==JSON.stringify(current))current=loadStore();
   const next=settleAvatarTest(current,user,avatar.id,authorization,result,question);
   if(next===current){setError('回复未结算，可能是余额、模型配置或安全规则发生变化。');return}
   try{persistEditorStore(next,current)}catch{setError('积分流水保存失败，请检查存储空间。');return}
   latest.current=next;setStore(next);
   const cost=current.personal[user.id].points-next.personal[user.id].points;
   setMessages(old=>[...old,{role:'user',content:question,attachment:file?.name,prompt:file?prompt:undefined},{role:'assistant',content:result.text,cost,seconds:(result.requestMs??(performance.now()-started))/1000}]);
   completed=true;setPending(null);if(recoveryKey)sessionStorage.removeItem(recoveryKey);
  }catch(e){availableCache.current=null;if(!controller.signal.aborted)setError(e instanceof Error?e.message:'模型调用失败，本次未扣积分。')}
  finally{abort.current=null;setSending(false);if(!completed)setPending(old=>old?{...old,failed:true}:old)}
 }
 async function sendReview(){
  if(!review)return;
  const question=input.trim()||'请总结附件内容',q=serviceReviewTestQuote(latest.current,user,review.owner,review.product,question);
  if((!input.trim()&&!file)||abort.current||listening)return;
  if(!q){setError('当前服务版本或平台模型不可用，请重新打开测试。');return}
  if(contentBlocked(latest.current,question,'对话输入')){setError('消息未通过内容安全规则。');return}
  const controller=new AbortController();abort.current=controller;setSending(true);setError('');
  setPending({question,file,failed:false});setInput('');setFile(null);setPhase('正在准备请求');
  const started=performance.now(),id=crypto.randomUUID();let completed=false;
  try{
   let prompt=question;
   if(file){const sections=await readCourseAttachment(file),body=sections.map(s=>s.label+'\n'+s.text).join('\n\n').trim().slice(0,12000);
    if(!body)throw Error('附件没有可提取的正文。');
    if(contentBlocked(latest.current,body,'对话输入'))throw Error('附件正文未通过内容安全规则。');
    prompt+='\n\n附件：'+file.name+'\n'+body;
   }
   const available=await getAvailable(),managed=available.configs.find(c=>studentModelReady(q.model,c));
   if(!managed)throw Error('当前模型尚未同步到管理端网关，请联系管理员。');
   const history={id:'review',principalId:user.id,agentKey:q.entry.key,updatedAt:'',messages:messages.map(m=>({id:crypto.randomUUID(),role:m.role==='user'?'用户' as const:'分身' as const,text:m.prompt||m.content}))};
   const request=serviceReviewTestMessages(latest.current,q.entry,user,prompt,history,q.model.id);
   const context=request[0].content;
   if(context.length>24000)throw Error('服务配置超出测试上下文长度。');
   const params={modelId:q.model.id,revision:managed.revision,id,context,messages:request.slice(1)};
   try{sessionStorage.setItem(recoveryKey,JSON.stringify({version:1,userId:user.id,ownerId:review.owner.id,productId:review.product.id,productVersion:review.product.updatedAt,avatarId:avatar.id,question,prompt,attachment:file?.name,signature:q.signature,id,context,messages,params,startedAt:Date.now()}))}catch{setError('浏览器无法暂存本轮恢复信息；若刷新页面，正在生成的回复可能无法自动接回。')}
   setPhase('模型正在生成回复');
   const result=await courseAIGateway<GrsaiResult>('review-ai-chat',params,controller.signal);
   if(controller.signal.aborted)return;
   setPhase('正在记录平台用量');
   let current=latest.current;const raw=localStorage.getItem(STORE_KEY);if(raw&&raw!==JSON.stringify(current))current=loadStore();
   const next=settleServiceReviewTest(current,user,review.owner,review.product,question,q.signature,id,result);
   if(next===current)throw Error('测试版本或模型配置已变更，无法保存回复。');
   persistEditorStore(next,current);latest.current=next;setStore(next);
   const points=next.tokenUsage?.find(x=>x.id===id)?.points;
   setMessages(old=>[...old,{role:'user',content:question,attachment:file?.name,prompt:file?prompt:undefined},{role:'assistant',content:result.text,cost:points,seconds:(result.requestMs??performance.now()-started)/1000}]);
   completed=true;setPending(null);sessionStorage.removeItem(recoveryKey);
  }catch(e){availableCache.current=null;if(!controller.signal.aborted)setError(e instanceof Error?e.message:'测试失败，请稍后重试。')}
  finally{abort.current=null;setSending(false);if(!completed)setPending(old=>old?{...old,failed:true}:old)}
 }
 return <div className="avatar-test-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)close()}}>
  <div className="avatar-test-dialog" ref={dialog} role="dialog" aria-modal="true" aria-label={conversationMode?'个人分身对话':'分身对话测试'}>
   <header className="avatar-test-header">
    <div className="avatar-test-identity"><div className="avatar-test-face">{avatar.image?<img src={avatar.image} alt=""/>:<span>{avatar.name.trim().slice(0,1)||'AI'}</span>}</div><div className="avatar-test-title"><small>{conversationMode?'个人分身':review?'服务审核':'分身工作室'} <span> / </span> {conversationMode?'对话':'对话测试'}</small><h2>{review?.product.name||avatar.name}</h2></div></div>
    <button className="avatar-test-close" aria-label="关闭对话测试" onClick={close}><X size={19}/></button>
   </header>
   <div className="avatar-test-voice"><span><Volume2 size={15}/> {reader.loading?'加载关联声音…':reader.supported?'关联声音 · '+reader.avatarVoiceName:'尚未关联可用声音'}</span>
    {review&&reader.catalogError&&<button type="button" title={reader.catalogError} onClick={reader.reload}>重新加载声音</button>}
    <div className="avatar-test-voice-actions"><span className="avatar-test-balance"><Coins size={15}/> {review?'平台测试用量':<>可用积分 <b>{quote.balance?.toFixed(4)??'—'}</b></>}</span>
     <button type="button" aria-pressed={reader.automatic} disabled={!reader.supported} onClick={()=>{if(reader.automatic)reader.stop();reader.setAutomatic(!reader.automatic)}}>{reader.automatic?<Volume2 size={15}/>:<VolumeX size={15}/>} {reader.automatic?'关闭语音播放':'开启语音播放'}</button></div>
   </div>
   {reader.notice&&<VoiceNotice notice={reader.notice} onDismiss={reader.dismissNotice}/>}
   {quote.error&&<div role="status" className="avatar-test-notice"><ShieldAlert size={17}/><span>{quote.error}</span></div>}
   <div className="avatar-test-log" ref={log} role="log" aria-label="测试聊天记录">
    {!messages.length&&!pending&&<div className="avatar-test-empty"><div className="avatar-test-emblem" aria-hidden="true"><MessageSquareText size={30} strokeWidth={1.6}/><Sparkles className="avatar-test-spark" size={15}/></div><b>{conversationMode?'开始对话':'开始测试对话'}</b><p>{conversationMode?'输入问题，与当前个人分身交流。':'输入问题，体验当前分身的回答与表达风格。'}</p>
     <div className="avatar-test-starters" aria-label="快捷提问">{['介绍你的主要能力','举一个相关案例'].map(q=><button key={q} type="button" onClick={()=>{setInput(q);composer.current?.focus()}}>{q}</button>)}</div>
    </div>}
    {messages.map((m,i)=><div key={i} className={'avatar-test-message '+m.role}><small className="avatar-test-speaker">{m.role==='user'?'我':review?.product.name||avatar.name}</small><div>{m.role==='assistant'?<ModelTestResponse text={m.content}/>:m.content}</div>{m.attachment&&<small>附件 · {m.attachment}</small>}{m.cost!==undefined&&<small>{review?'平台用量':'本轮扣除'} {m.cost.toFixed(4)} 积分{m.seconds!==undefined?' · 模型耗时 '+m.seconds.toFixed(1)+' 秒':''}</small>}{m.role==='assistant'&&reader.supported&&<button className="avatar-test-read" type="button" onClick={()=>reader.play('test-'+i,m.content)}><Volume2 size={14}/> {reader.playing==='test-'+i?'停止朗读':'朗读'}</button>}</div>)}
    {pending&&<div className="avatar-test-message user"><small className="avatar-test-speaker">我</small><div>{pending.question}</div>
     {pending.file&&<small>附件 · {pending.file.name}</small>}
     {pending.failed&&<div className="avatar-test-recovery"><span>发送未完成</span><button type="button" onClick={()=>{if((input.trim()||file)&&!window.confirm('恢复消息将替换当前草稿，继续？'))return;setInput(pending.question);setFile(pending.file);setPending(null);setError('');composer.current?.focus()}}>恢复到输入框</button><button type="button" onClick={()=>{setPending(null);setError('')}}>移除</button></div>}
    </div>}
    {sending&&<p className="avatar-test-wait" role="status"><span className="avatar-test-wait-dot"/>{phase}… {elapsed>0&&<small>{elapsed} 秒</small>}</p>}
   </div>
   <form className="avatar-test-compose" onSubmit={e=>{e.preventDefault();void send()}}>
    {error&&<p className="avatar-test-error" role="alert">{error}</p>}
    <div className="avatar-test-input-box"><textarea ref={composer} aria-label="测试消息" data-dialog-initial-focus value={input} maxLength={2000} placeholder="输入你的问题…" onChange={e=>setInput(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send()}}}/>
     {file&&<PendingAttachment file={file} disabled={sending} onRemove={()=>setFile(null)}/>}
     <div className="avatar-test-compose-tools"><ComposerTools compact attachmentLimitMB={runtimeValues(store.runtimeConfig).attachmentLimitMB} disabled={sending} accept=".pdf,.docx,.pptx,.xlsx,.txt,.md,.csv" helpText="支持可提取正文的文档，最多读取前 12000 字。" onListeningChange={setListening} onFile={f=>{if(!file||window.confirm('替换当前待发送附件？'))setFile(f)}} onInsert={v=>{const next=input+(input.trim()?'\n':'')+v;if(next.length>2000)return false;setInput(next);return true}}/>
      <button className="primary avatar-test-send" disabled={sending||listening||(!input.trim()&&!file)||!quote.model}><ArrowUp size={16}/>{sending?'发送中…':'发送'}</button></div>
     <small className="avatar-test-hint">{review?'测试用量记入平台，作者积分不变':conversationMode?'按实际 Token 用量计费 · 本窗口关闭后对话记录不保留':'按实际 Token 用量计费'} · Shift + Enter 换行</small>
    </div>
   </form>
  </div>
 </div>;
}
