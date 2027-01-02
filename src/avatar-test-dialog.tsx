import {readAvatarKnowledge} from './knowledge-reader';
import {withTestMemories} from './memory-reader';
import {readServiceRetrieval} from './service-retrieval';
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Avatar,Store,User} from './identity';
import {currentProject,isCurrentStore} from './local-persistence';
import {defaultSoul,testAvatar} from './personal-avatar';
import {useReplyReadAloud} from './reply-read-aloud';
import {VoiceNotice} from './voice-notice';
import {ComposerTools} from './composer-tools';
import {PendingAttachment} from './chat-attachments';
import {readCourseAttachment} from './course-chat-attachment';
import {runtimeValues} from './runtime-settings';
import {skillsFor} from './student-skills';
import {isInstructionSkill,grsaiSkillInstruction} from './grsai-skill-text';
import {avatarTestQuote,avatarTestEstimate,avatarTestReceipt,settleAvatarTest} from './avatar-test-billing';
import {avatarTestScope,demoTestScope} from './avatar-test-recovery';
import {readPointer,rememberPointer,forgetPointer} from './recovery-pointer';
import {schoolSession} from './school-session';
import {startSchoolAvatarTest,readSchoolAvatarTest} from './school-avatar-test';
import {avatarBlocked} from './avatar-moderation';
import type {Room} from '../shared/conversation-api';
import {courseAIAvailable,courseAIGateway} from './course-ai-gateway';
import {managedChatTurn} from './managed-chat-turn';
import {ChatStreamPreview,useChatPreview} from './chat-stream-preview';
import {creditsChanged,remoteAccountCredits} from './account-credits-client';
import {studentModelReady} from './student-ai-client';
import type {TrainingProduct} from './training-commerce';
import {serviceReviewTestQuote,serviceReviewTestMessages,settleServiceReviewTest} from './service-review-test';
import {contentBlocked} from './content-safety';
import {persistEditorStore} from './local-persistence';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {ModelTestResponse} from './model-test-response';
import {ArrowUp,Coins,MessageSquareText,ShieldAlert,Sparkles,Square,Volume2,VolumeX,X} from 'lucide-react';
import './avatar-test-dialog.css';

type Message={silent?:boolean;role:'user'|'assistant';content:string;cost?:number;attachment?:string;prompt?:string;seconds?:number};
type Pending={question:string;file:File|null;failed:boolean};
export function AvatarTestDialog({store,user,avatar,setStore,onClose,review,conversationMode=false}:{store:Store;user:User;avatar:Avatar;setStore:Dispatch<SetStateAction<Store>>;onClose:()=>void;review?:{owner:User;product:TrainingProduct};conversationMode?:boolean}){
 const [messages,setMessages]=useState<Message[]>([]),[input,setInput]=useState(''),[error,setError]=useState(''),[sending,setSending]=useState(false);
 const [file,setFile]=useState<File|null>(null),[listening,setListening]=useState(false);
 const [pending,setPending]=useState<Pending|null>(null);
 const stream=useChatPreview();
 const owner=JSON.stringify([user.id,avatar.id,review?.owner.id,review?.product.id,review?.product.updatedAt]);
 const scope=avatarTestScope(store,user,avatar,review),school=!!(store.school||schoolSession);
 const activeKey=useRef<string|undefined>(undefined),testRoom=useRef<Room|undefined>(undefined),[restoreTick,setRestoreTick]=useState(0),[unconfirmed,setUnconfirmed]=useState(false);
 const [phase,setPhase]=useState(''),[elapsed,setElapsed]=useState(0);
 const availableCache=useRef<{expires:number;controller:AbortController;promise:ReturnType<typeof courseAIAvailable>}|null>(null);
 const getAvailable=useCallback(()=>{
  const cached=availableCache.current;
  if(cached&&cached.expires>Date.now())return cached.promise;
  const controller=new AbortController(),promise=courseAIAvailable(controller.signal);
  availableCache.current={expires:Date.now()+15000,controller,promise};
  void promise.catch(()=>{if(availableCache.current?.promise===promise)availableCache.current=null});
  return promise;
 },[]);
 const replies=useMemo(()=>messages.flatMap((m,i)=>m.silent?[]:[{id:'test-'+i,role:m.role,text:m.content}]),[messages]);
 const reader=useReplyReadAloud(replies,review?{reviewVoice:{ownerId:review.owner.id,avatarId:avatar.id}}:{avatarId:avatar.id});
 const latest=useRef(store);latest.current=store;
 const abort=useRef<AbortController|null>(null),log=useRef<HTMLDivElement>(null),composer=useRef<HTMLTextAreaElement>(null);
 const quote=review?{...serviceReviewTestQuote(store,user,review.owner,review.product),balance:undefined,error:undefined}:avatarTestQuote(store,user,avatar.id);
 const stop=useCallback(()=>{abort.current?.abort();availableCache.current?.controller.abort();availableCache.current=null},[]);
 const remember=(id:string)=>{activeKey.current=id;rememberPointer(scope,id)};
 const clearKey=(id:string|undefined)=>{if(id){forgetPointer(scope,id);if(activeKey.current===id)activeKey.current=undefined}};
 const stopExplicitly=()=>{stop();clearKey(activeKey.current);setUnconfirmed(false)};
 const close=()=>{if(sending&&!window.confirm('正在等待模型回复，确定关闭测试？'))return;stopExplicitly();onClose()};
 const dialog=useDialogKeyboard(true,close);
 useEffect(()=>stop,[stop]);
 useEffect(()=>{if(!school)void getAvailable().catch(()=>{})},[getAvailable,school]);
 useEffect(()=>{
  const key=readPointer(scope);
  if(!scope||!key)return;activeKey.current=key;
  const c=new AbortController();abort.current=c;setSending(true);setUnconfirmed(false);setError('');setPhase('正在核对原测试记录');
  const run=async()=>{
   if(school){
    const me=latest.current.school,pin=avatar.school;
    if(!me||!pin||review||avatarBlocked(latest.current,user.id,avatar.id))throw Error('当前分身不可用。');
    const r=await readSchoolAvatarTest(me,pin,key,c.signal,()=>{});
    c.signal.throwIfAborted();
    if(contentBlocked(latest.current,r.answer,'对话输出'))throw Error('原回复未通过当前内容安全规则。');
    testRoom.current=r.room;
    setMessages([{role:'user',content:r.question,silent:true},{role:'assistant',content:r.answer,cost:r.cost,silent:true}]);
   }else{
    if(review?!serviceReviewTestQuote(latest.current,user,review.owner,review.product):!avatarTestQuote(latest.current,user,avatar.id).model)throw Error('当前测试已不可用。');
    const kind=review?'review-ai-chat':'avatar-test-chat';
    const r=await courseAIGateway<{id:string;kind:string;points:number}>('avatar-test-receipt',{kind,id:key,testScope:await demoTestScope(scope)},c.signal);
    c.signal.throwIfAborted();if(r.id!==key||r.kind!==kind||!Number.isFinite(r.points)||r.points<0)throw Error('原回执不匹配。');
    setError('原测试已结算：'+r.points.toFixed(4)+' 积分。演示环境不恢复正文，也不会再次生成。');
   }
   clearKey(key);
  };
  void run().catch(()=>{if(!c.signal.aborted){setError('尚不能核对原测试记录。未重新生成，也未再次扣费。');setUnconfirmed(true)}})
   .finally(()=>{if(abort.current===c){abort.current=null;setSending(false)}});
  return ()=>{c.abort();if(abort.current===c)abort.current=null};
 },[scope,restoreTick]);
 async function sendSchool(){
  const me=latest.current.school,pin=avatar.school,text=input.trim();
  if(!me||!pin||!scope||review||me.userId!==user.id||avatarBlocked(latest.current,user.id,avatar.id)){setError('当前校园身份或分身不可用。');return}
  if(abort.current||listening||!text||unconfirmed)return;
  if(file||contentBlocked(latest.current,text,'对话输入')){setError('请仅输入符合规则的问题。');return}
  const c=new AbortController();abort.current=c;setSending(true);setError('');setPending({question:text,file:null,failed:false});setPhase('模型正在生成回复');
  const before=readPointer(scope);
  try{
   const preferred=avatarTestQuote(latest.current,user,avatar.id,text).model?.id;
   const key=await startSchoolAvatarTest(me,pin,scope,text,preferred,testRoom.current,c.signal,remember);
   const r=await readSchoolAvatarTest(me,pin,key,c.signal,stream.onDelta);
   c.signal.throwIfAborted();
   if(contentBlocked(latest.current,r.answer,'对话输出'))throw Error('原回复未通过当前内容安全规则。');
   testRoom.current=r.room;setInput('');setPending(null);
   setMessages(old=>[...old,{role:'user',content:r.question},{role:'assistant',content:r.answer,cost:r.cost}]);clearKey(key);creditsChanged();
  }catch(e){if(!c.signal.aborted)setError(e instanceof Error?e.message:'无法核对本轮结果。');
   const current=readPointer(scope);setUnconfirmed(!!current&&before!==current);setPending(null);
  }finally{if(abort.current===c){stream.clear();abort.current=null;setSending(false)}}
 }

 useEffect(()=>{
  if(!sending)return;
  const start=performance.now();setElapsed(0);
  const timer=window.setInterval(()=>setElapsed(Math.floor((performance.now()-start)/1000)),1000);
  return()=>window.clearInterval(timer);
 },[sending]);
 const nearBottom=useRef(true);
 const scrollToEnd=()=>{if(log.current)log.current.scrollTop=log.current.scrollHeight};
 useEffect(()=>{nearBottom.current=true;scrollToEnd()},[messages,sending,pending]);
 function finish(controller:AbortController,completed:boolean){
  stream.clear();abort.current=null;setSending(false);
  if(!completed){
   if(controller.signal.aborted)setError('已停止等待，服务可能已处理请求。');
   setPending(old=>old?{...old,failed:true}:old);
  }
  if(!review)creditsChanged();
 }
 async function send(){
  if(unconfirmed)return;
  if(school){await sendSchool();return}
  if(review){await sendReview();return}
  const text=input.trim(),question=text||'请总结附件内容',q=avatarTestQuote(latest.current,user,avatar.id,question);
  if((!text&&!file)||abort.current||listening)return;
  if(!q.model||!q.connection||!q.rates||q.balance===undefined||!q.signature){setError(q.error||'模型不可用');return}
  if(contentBlocked(latest.current,question,'对话输入')){setError('消息未通过内容安全规则。');return}
  const controller=new AbortController();abort.current=controller;setSending(true);setError('');
  setPending({question,file,failed:false});setInput('');setFile(null);setPhase('正在准备请求');
  const started=performance.now();
  let completed=false;
  try{
   const startedFrom=latest.current;
   const [memories,knowledge]=await Promise.all([withTestMemories(startedFrom,user,avatar.id,question),readAvatarKnowledge(startedFrom,user,avatar.id,question,controller.signal)]);
   if(controller.signal.aborted)return;
   if(startedFrom!==latest.current)throw Error('分身权限已变更。');
   const test=testAvatar(memories,user,avatar.id,question,knowledge),a=latest.current.personal[user.id]?.avatars.find(x=>x.id===avatar.id);
   if(!test||!a){setError('分身权限已变更。');return}
   const skills=skillsFor(latest.current,user).filter(k=>k.enabled&&k.avatarIds.includes(avatar.id)&&isInstructionSkill(k));
   const instructions=skills.map(k=>grsaiSkillInstruction(k,text)).filter(Boolean);
   const system=[a.identity||defaultSoul.identity,a.values||defaultSoul.values,a.style||defaultSoul.style,a.boundaries||defaultSoul.boundaries,
    '已挂载技能（根据用户问题自动应用相关技能）：',...instructions,...test.hits.map(h=>h.title+'：'+h.content),...test.memories.map(m=>m.title+'：'+m.content)].filter(Boolean).join('\n');
   if(system.length>12000){setError('分身配置与参考资料超出测试上下文长度，请精简后重试。');return}
   if(!remoteAccountCredits&&q.balance<avatarTestEstimate(q.rates,[system,...messages.map(m=>m.content),question].join('\n'))){setError('可用积分不足以覆盖预估费用。');return}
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
    if(!remoteAccountCredits&&q.balance<avatarTestEstimate(q.rates,[system,...messages.map(m=>m.content),prompt].join('\n')))throw Error('可用积分不足以覆盖附件的预估费用。');
   }
   const available=await availablePromise;
   if(controller.signal.aborted)return;
   const managed=available.configs.find(c=>studentModelReady(q.model!,c));
   if(!managed){setError('当前匹配的模型尚未同步到管理端网关，请联系管理员。');return}
   const history=messages.slice(-24).map(({role,content,prompt})=>({role,content:prompt||content}));
   while(history.length>=2&&history.reduce((n,m)=>n+m.content.length,0)+prompt.length>60000)history.splice(0,2);
   setPhase('模型正在生成回复');
   const turn=await managedChatTurn(owner,'avatar-test-chat',{modelId:q.model.id,revision:managed.revision,testScope:await demoTestScope(scope!),context:system,messages:[...history,{role:'user',content:prompt}]},controller.signal,stream.onDelta,undefined,async id=>{controller.signal.throwIfAborted();remember(id)});
   if(controller.signal.aborted)return;
   const {result}=turn;
   setPhase('正在结算积分');
   let current=latest.current;

   if(!isCurrentStore(current))current=currentProject();
   const auth={id:turn.id,signature:q.signature};
   let cost;
   if(remoteAccountCredits){
    cost=avatarTestReceipt(current,user,avatar.id,auth,result,question);
    if(cost===undefined){setError('生成回执与原任务不匹配，请核对积分用量。');return}
   }else{
    const next=settleAvatarTest(current,user,avatar.id,auth,result,question);
    if(next===current){setError('回复未结算，可能是余额、模型配置或安全规则发生变化。');return}
    try{persistEditorStore(next,current)}catch{setError('积分流水保存失败，请检查存储空间。');return}
    latest.current=next;setStore(next);
    cost=current.personal[user.id].points-next.personal[user.id].points;
   }
   turn.complete();clearKey(turn.id);
   setMessages(old=>[...old,{role:'user',content:question,attachment:file?.name,prompt:file?prompt:undefined},{role:'assistant',content:result.text,cost,seconds:(result.requestMs??(performance.now()-started))/1000}]);
   completed=true;setPending(null);
  }catch(e){availableCache.current=null;if(!controller.signal.aborted)setError(e instanceof Error?e.message:'服务端可能已完成调用并结算，请在积分用量中核对。')}
  finally{finish(controller,completed)}
 }
 async function sendReview(){
  if(!review)return;
  const question=input.trim()||'请总结附件内容',q=serviceReviewTestQuote(latest.current,user,review.owner,review.product,question);
  if((!input.trim()&&!file)||abort.current||listening)return;
  if(!q){setError('当前服务版本或平台模型不可用，请重新打开测试。');return}
  if(contentBlocked(latest.current,question,'对话输入')){setError('消息未通过内容安全规则。');return}
  const controller=new AbortController();abort.current=controller;setSending(true);setError('');
  setPending({question,file,failed:false});setInput('');setFile(null);setPhase('正在准备请求');
  const started=performance.now();let completed=false;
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
   const currentStore=latest.current;
   const retrieval=await readServiceRetrieval(currentStore,q.entry,user.id,prompt,history.id,controller.signal);
   if(controller.signal.aborted)return;
   if(latest.current!==currentStore)throw Error('服务设置已更新，请重新发送。');
   const request=serviceReviewTestMessages(currentStore,q.entry,user,prompt,history,q.model.id,retrieval);
   const context=request[0].content;
   if(context.length>24000)throw Error('服务配置超出测试上下文长度。');
   setPhase('模型正在生成回复');
   const turn=await managedChatTurn(owner,'review-ai-chat',{modelId:q.model.id,revision:managed.revision,testScope:await demoTestScope(scope!),context,messages:request.slice(1)},controller.signal,stream.onDelta,undefined,async id=>{controller.signal.throwIfAborted();remember(id)});
   if(controller.signal.aborted)return;
   const {id,result}=turn;
   setPhase('正在记录平台用量');
   let current=latest.current;if(!isCurrentStore(current))current=currentProject();
   const next=settleServiceReviewTest(current,user,review.owner,review.product,question,q.signature,id,result);
   if(next===current)throw Error('测试版本或模型配置已变更，无法保存回复。');
   persistEditorStore(next,current);turn.complete();clearKey(turn.id);latest.current=next;setStore(next);
   const points=next.tokenUsage?.find(x=>x.id===id)?.points;
   setMessages(old=>[...old,{role:'user',content:question,attachment:file?.name,prompt:file?prompt:undefined},{role:'assistant',content:result.text,cost:points,seconds:(result.requestMs??performance.now()-started)/1000}]);
   completed=true;setPending(null);
  }catch(e){availableCache.current=null;if(!controller.signal.aborted)setError(e instanceof Error?e.message:'测试失败，请稍后重试。')}
  finally{finish(controller,completed)}
 }
 return <div className="avatar-test-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)close()}}>
  <div className="avatar-test-dialog" ref={dialog} role="dialog" aria-modal="true" aria-label={conversationMode?'个人分身对话':'分身对话测试'}>
   <header className="avatar-test-header">
    <div className="avatar-test-identity"><div className="avatar-test-face">{avatar.image?<img src={avatar.image} alt=""/>:<span>{avatar.name.trim().slice(0,1)||'AI'}</span>}</div><div className="avatar-test-title"><small>{conversationMode?'个人分身':review?'服务审核':'分身工作室'} <span> / </span> {conversationMode?'对话':'对话测试'}</small><h2>{review?.product.name||avatar.name}</h2></div></div>
    <button className="avatar-test-close" aria-label="关闭对话测试" onClick={close}><X size={19}/></button>
   </header>
   <div className="avatar-test-voice"><span><Volume2 size={15}/> {reader.loading?'加载关联声音…':reader.supported?'关联声音 · '+reader.avatarVoiceName:'尚未关联可用声音'}</span>
    {review&&reader.catalogError&&<button type="button" title={reader.catalogError} onClick={reader.reload}>重新加载声音</button>}
    <div className="avatar-test-voice-actions"><span className="avatar-test-balance"><Coins size={15}/> {school?'按校园回执结算':review?'平台测试用量':<>可用积分 <b>{quote.balance?.toFixed(4)??'—'}</b></>}</span>
     <button type="button" aria-pressed={reader.automatic} disabled={!reader.supported} onClick={()=>{if(reader.automatic)reader.stop();reader.setAutomatic(!reader.automatic)}}>{reader.automatic?<Volume2 size={15}/>:<VolumeX size={15}/>} {reader.automatic?'关闭语音播放':'开启语音播放'}</button></div>
   </div>
   {reader.notice&&<VoiceNotice notice={reader.notice} onDismiss={reader.dismissNotice}/>}
   {!school&&quote.error&&<div role="status" className="avatar-test-notice"><ShieldAlert size={17}/><span>{quote.error}</span></div>}
   <div className="avatar-test-log" ref={log} role="log" aria-label="测试聊天记录" onScroll={e=>{const el=e.currentTarget;nearBottom.current=el.scrollHeight-el.scrollTop-el.clientHeight<72}}>
    {!messages.length&&!pending&&<div className="avatar-test-empty"><div className="avatar-test-emblem" aria-hidden="true"><MessageSquareText size={30} strokeWidth={1.6}/><Sparkles className="avatar-test-spark" size={15}/></div><b>{conversationMode?'开始对话':'开始测试对话'}</b><p>{conversationMode?'输入问题，与当前个人分身交流。':'输入问题，体验当前分身的回答与表达风格。'}</p>
     <div className="avatar-test-starters" aria-label="快捷提问">{['介绍你的主要能力','举一个相关案例'].map(q=><button key={q} type="button" onClick={()=>{setInput(q);composer.current?.focus()}}>{q}</button>)}</div>
    </div>}
    {messages.map((m,i)=><div key={i} className={'avatar-test-message '+m.role}><small className="avatar-test-speaker">{m.role==='user'?'我':review?.product.name||avatar.name}</small><div>{m.role==='assistant'?<ModelTestResponse text={m.content}/>:m.content}</div>{m.attachment&&<small>附件 · {m.attachment}</small>}{m.cost!==undefined&&<small>{review?'平台用量':'本轮扣除'} {m.cost.toFixed(4)} 积分{m.seconds!==undefined?' · 模型耗时 '+m.seconds.toFixed(1)+' 秒':''}</small>}{m.role==='assistant'&&reader.supported&&<button className="avatar-test-read" type="button" onClick={()=>reader.play('test-'+i,m.content)}><Volume2 size={14}/> {reader.playing==='test-'+i?'停止朗读':'朗读'}</button>}</div>)}
    {pending&&<div className="avatar-test-message user"><small className="avatar-test-speaker">我</small><div>{pending.question}</div>
     {pending.file&&<small>附件 · {pending.file.name}</small>}
     {pending.failed&&<div className="avatar-test-recovery"><span>发送未完成</span><button type="button" onClick={()=>{if((input.trim()||file)&&!window.confirm('恢复消息将替换当前草稿，继续？'))return;setInput(pending.question);setFile(pending.file);setPending(null);setError('');composer.current?.focus()}}>恢复到输入框</button><button type="button" onClick={()=>{setPending(null);setError('')}}>移除</button></div>}
    </div>}
    {sending&&<><div className="avatar-test-message assistant"><ChatStreamPreview stream={stream} store={store} onUpdate={()=>{if(nearBottom.current)scrollToEnd()}}/></div><p className="avatar-test-wait" role="status"><span className="avatar-test-wait-dot"/>{phase}… {elapsed>0&&<small>{elapsed} 秒</small>}</p></>}
   </div>
   <form className="avatar-test-compose" onSubmit={e=>{e.preventDefault();void send()}}>
    {error&&<p className="avatar-test-error" role="alert">{error}</p>}
    {unconfirmed&&<div className="avatar-test-recovery"><button type="button" onClick={()=>setRestoreTick(n=>n+1)}>核对原测试记录</button><button type="button" onClick={()=>{clearKey(activeKey.current);setUnconfirmed(false);setInput('');setError('')}}>放弃此恢复记录</button></div>}
    <div className="avatar-test-input-box"><textarea ref={composer} aria-label="测试消息" data-dialog-initial-focus value={input} maxLength={2000} placeholder="输入你的问题…" onChange={e=>setInput(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send()}}}/>
     {file&&<PendingAttachment file={file} disabled={sending} onRemove={()=>setFile(null)}/>}
     <div className="avatar-test-compose-tools"><ComposerTools compact attachmentDisabled={school} attachmentLimitMB={runtimeValues(store.runtimeConfig).attachmentLimitMB} disabled={sending} accept=".pdf,.docx,.pptx,.xlsx,.txt,.md,.csv" helpText={school?'校园分身测试仅使用已挂载的资料。':'支持可提取正文的文档，最多读取前 12000 字。'} onListeningChange={setListening} onFile={f=>{if(!file||window.confirm('替换当前待发送附件？'))setFile(f)}} onInsert={v=>{const next=input+(input.trim()?'\n':'')+v;if(next.length>2000)return false;setInput(next);return true}}/>
      {sending?<button className="avatar-test-send" type="button" onClick={e=>{e.preventDefault();stopExplicitly()}}><Square size={14}/>停止等待</button>:<button type="submit" className="primary avatar-test-send" disabled={unconfirmed||listening||(!input.trim()&&!file)||(school?!store.school||!avatar.school||!!review:!quote.model)}><ArrowUp size={16}/>发送</button>}</div>
     <small className="avatar-test-hint">{school?'按校园原任务回执核对，不重复生成':review?'测试用量记入平台，作者积分不变':conversationMode?'按实际 Token 用量计费 · 本窗口关闭后对话记录不保留':'按实际 Token 用量计费'} · Shift + Enter 换行</small>
    </div>
   </form>
  </div>
 </div>;
}
