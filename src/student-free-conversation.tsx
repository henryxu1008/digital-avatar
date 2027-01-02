import {saveSchoolConversationNote} from './school-conversation-note';
import {saveLearningNote} from './learning-notes';
import {StudioWorkbench} from './studio-workbench';
import {useEffect,useRef,useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Store,User} from './identity';
import {generalChats} from './general-conversation';
import {editGeneralAssistantMessage} from './general-conversation';
import {GeneralConversationPane} from './general-conversation-pane';
import {useChatWindow} from './chat-history';
import {useSchoolRooms} from './school-conversations';
import {schoolSession} from './school-session';
import {exactReply,saveFreeKnowledge,saveFreeMemory} from './student-free-conversation-school';
import {useReplyReadAloud} from './reply-read-aloud';
import {avatarMemoryEnabled,saveMemory,sensitiveMemory,setAvatarMemoryEnabled} from './avatar-memory';
import {avatarBlocked} from './avatar-moderation';
import {knowledgeFor,knowledgeAvatarIds,addKnowledgeEntry} from './personal-knowledge';
import {contentBlocked} from './content-safety';
import {StudentWorkbenchIcon} from './student-workbench-ui';
import './student-free-conversation.css';

type Props={store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;notify:(message:string)=>void;active:boolean;initialAvatarId?:number;onInitialAvatarHandled?:()=>void};

export function StudentFreeConversation(props:Props){
 return <StudentFreeSession key={JSON.stringify([props.store.school?.school,props.user.id,props.user.role])} {...props}/>;
}
function StudentFreeSession({store,user,setStore,notify,active,initialAvatarId,onInitialAvatarHandled}:Props){
 const me=store.school,formal=!!(schoolSession||me);
 const controller=useRef<AbortController|null>(null);
 useEffect(()=>()=>controller.current?.abort(),[me,user.id,active]);
 const availableAvatars=(store.personal[user.id]?.avatars||[]).filter(avatar=>!avatarBlocked(store,user.id,avatar.id));
 const defaultAvatarId=availableAvatars.some(avatar=>avatar.id===store.personal[user.id]?.defaultCourseAvatarId)?store.personal[user.id]?.defaultCourseAvatarId:availableAvatars[0]?.id;
 const [targetAvatarId,setTargetAvatarId]=useState<string>(()=>String(defaultAvatarId||''));
 const [knowledgeBaseId,setKnowledgeBaseId]=useState('');
 const storageKey=formal?'student-free-conversation/campus:'+JSON.stringify([me?.school,user.id,user.role]):'student-free-conversation:'+user.id;
 const [conversationId,setConversationId]=useState<string|undefined>(()=>{try{return sessionStorage.getItem(storageKey)||undefined}catch{return undefined}});
 const [draft,setDraft]=useState(''),[file,setFile]=useState<File|null>(null),[listening,setListening]=useState(false),[busy,setBusy]=useState(false);
 const [studioOpen,setStudioOpen]=useState(false);
 const targetAvatar=availableAvatars.find(avatar=>avatar.id===Number(targetAvatarId));
 const avatarKnowledgeBases=targetAvatar?knowledgeFor(store,user).filter(base=>knowledgeAvatarIds(store,user,base.id).includes(targetAvatar.id)):[];
 const selectedKnowledgeBase=avatarKnowledgeBases.find(base=>base.id===knowledgeBaseId)||avatarKnowledgeBases[0];
 const rooms=(store.schoolRooms??[]).filter(r=>r.ownerId===user.id&&!r.isGroup&&!r.archivedAt&&r.courseId===undefined&&!r.personalAvatarId&&r.participants.length===1&&r.participants[0]===user.id);
 useSchoolRooms(active?me:undefined,conversationId?'general:'+conversationId:'',setStore);
 const chat=generalChats(store,user).find(item=>item.id===conversationId&&!item.archivedAt&&(!formal||rooms.some(r=>r.conversationId===item.id)));
 const history=useChatWindow(store,chat);
 const reader=useReplyReadAloud(history.playback,{scope:'student-free:'+(conversationId||'new'),preferenceKey:user.id});
 useEffect(()=>{if(targetAvatarId&&availableAvatars.some(avatar=>String(avatar.id)===targetAvatarId))return;setTargetAvatarId(String(defaultAvatarId||''));setKnowledgeBaseId('')},[targetAvatarId,defaultAvatarId,availableAvatars]);
 useEffect(()=>{if(initialAvatarId===undefined)return;if(availableAvatars.some(avatar=>avatar.id===initialAvatarId)){setTargetAvatarId(String(initialAvatarId));setKnowledgeBaseId('')}onInitialAvatarHandled?.()},[initialAvatarId,user.id]);
 useEffect(()=>{try{if(conversationId)sessionStorage.setItem(storageKey,conversationId);else sessionStorage.removeItem(storageKey)}catch{}},[conversationId,storageKey]);

 async function schoolSave(kind:'memory'|'knowledge',prompt:string,value:string,messageId:string){
  const avatar=targetAvatar?.school;
  const pos=history.messages.findIndex(m=>m.id===messageId&&m.role==='assistant');
  if(!active||!me||me.userId!==user.id||me.role!=='学生端'||!chat||!history.ready||!avatar||!targetAvatar||!value||
   contentBlocked(store,value,'对话输出')||pos<1||history.messages[pos-1].role!=='user'||!prompt.trim()){
   notify('请核对校园登录、原会话及目标分身后再保存。');return false;
  }
  if(controller.current)return false;
  const c=controller.current=new AbortController(),signal=c.signal;
  try{
   const source=exactReply(chat.id,messageId,avatar.avatarId);
   if(kind==='memory'){
    if(sensitiveMemory(value))throw Error('请先移除敏感信息。');
    await saveFreeMemory(user,source,targetAvatar.id,value,signal);
    if(!signal.aborted)notify('已保存到该分身的个人记忆，原对话保持不变。');
   }else{
    const library=store.schoolAssets?.libraries.find(l=>l.libraryId===selectedKnowledgeBase?.id&&l.scope==='personal'&&l.canEdit&&l.enabled);
    if(!library)throw Error('请先选择该分身已关联的私人知识库。');
    await saveFreeKnowledge(me,source,library,prompt,value,signal);
    if(!signal.aborted){window.dispatchEvent(new Event('school-assets-refresh'));notify('已保存到该分身关联的知识库，原对话保持不变。')}
   }
   return !signal.aborted;
  }catch(e){if(!signal.aborted)notify(e instanceof Error?e.message:'保存未确认，请联网后核对原记录。');return false}
  finally{if(controller.current===c)controller.current=null}
 }
 function prepareMemory(prompt:string,answer:string,messageId:string){
  if(formal)return schoolSave('memory',prompt,answer.trim(),messageId);
  const content=answer.trim();
  if(!targetAvatar){notify('请先选择要关联的个人分身。');return false}
  if(!content||contentBlocked(store,content,'对话输出')){notify('回复为空或未通过内容安全检查，无法保存。');return false}
  if(content.length>4000){notify('个人记忆最多 4000 字，请先在原回复中精简内容。');return false}
  if(!conversationId){notify('会话已变化，请重新打开后再保存。');return false}
  const title=(prompt.trim()||'自由对话要点').slice(0,120);
  if(sensitiveMemory(title+' '+content)){notify('内容可能包含密码、验证码等敏感信息，请在原回复中移除后再保存。');return false}
  const edited=editGeneralAssistantMessage(store,user,conversationId,messageId,content);
  const enabled=avatarMemoryEnabled(edited,user,targetAvatar.id),withEnabled=enabled?edited:setAvatarMemoryEnabled(edited,user,targetAvatar.id,true);
  const next=saveMemory(withEnabled,user,{scope:'分身级',avatarId:targetAvatar.id,title,content,enabled:true});
  if(next===withEnabled){notify('记忆未保存，请检查内容是否重复或无效。');return false}
  setStore(next);notify(enabled?'已保存到该分身的个人记忆。':'已开启该分身的个人记忆并保存；只有你本人可以使用。');return true;
 }
 function saveKnowledgeResponse(prompt:string,answer:string,messageId:string){
  const base=selectedKnowledgeBase,value=answer.trim();
  if(formal)return schoolSave('knowledge',prompt,value,messageId);
  if(!base){notify('请先选择目标分身，并关联一个知识库。');return false}
  if(!value||contentBlocked(store,value,'对话输出')){notify('回复为空或未通过内容安全检查，无法保存。');return false}
  if(!chat){notify('会话已变化，请重新打开后再保存。');return false}
  const edited=editGeneralAssistantMessage(store,user,chat.id,messageId,value);
  const next=addKnowledgeEntry(edited,user,base.id,{sourceType:'手工文本',title:(prompt.trim().slice(0,72)||'自由对话整理')+' · 自由对话',content:`问题：\n${prompt.trim()}\n\n整理后的回复：\n${value}`});
  if(next===store){notify('内容与知识库现有条目重复，或会话已不可编辑。');return false}
  setStore(next);notify(next===edited?'回复已同步更新，但知识库已有相同条目，未重复添加。':'回复已同步更新，并保存到分身知识库。');
 }

 async function saveLearningNoteResponse(prompt:string,answer:string,messageId:string):Promise<boolean>{
  const value=answer.trim();if(!value||contentBlocked(store,value,'对话输出')){notify('回复为空或未通过内容安全检查，无法保存。');return false}
  if(!chat){notify('会话已变化，请重新打开后再保存。');return false}
  if(formal){
   if(!active||!me||me.userId!==user.id||!history.ready||controller.current)return false;
   const c=controller.current=new AbortController();
   try{await saveSchoolConversationNote(me,chat.id,messageId,prompt,value,c.signal);if(!c.signal.aborted){window.dispatchEvent(new Event('school-assets-refresh'));notify('已保存到私人学习笔记，原对话不变。')}return !c.signal.aborted}
   catch(e){if(!c.signal.aborted)notify(e instanceof Error?e.message:'保存未确认，请重新打开原记录。');return false}
   finally{if(controller.current===c)controller.current=null}
  }
  const edited=editGeneralAssistantMessage(store,user,chat.id,messageId,value),next=saveLearningNote(edited,user,{title:(prompt.trim().slice(0,90)||'自由对话整理')+' · 学习笔记',content:`问题：\n${prompt.trim()}\n\n整理后的回复：\n${value}`,origin:'自由对话'});
  if(next===edited){notify('保存失败，请检查笔记内容后重试。');return false}
  setStore(next);notify('回复已同步更新，并保存到学习笔记。');return true;
 }
 return <div className={'student-free-layout'+(active?'':' is-hidden')} aria-hidden={!active}>
  <aside className="student-free-settings"><span className="student-free-kicker">不受课程资料限制</span><h2>自由对话</h2><p>直接与平台模型交流；要让分身检索回复内容，可保存到已关联的知识库。</p><label className="student-free-picker">目标分身<select aria-label="目标分身" disabled={busy} value={targetAvatar?.id||''} onChange={event=>{setTargetAvatarId(event.target.value);setKnowledgeBaseId('')}}><option value="">选择目标分身</option>{availableAvatars.map(avatar=><option key={avatar.id} value={avatar.id}>{avatar.name}</option>)}</select></label><label className="student-free-picker">保存到知识库<select aria-label="保存到知识库" value={selectedKnowledgeBase?.id||''} onChange={event=>setKnowledgeBaseId(event.target.value)} disabled={busy||!avatarKnowledgeBases.length}><option value="">{avatarKnowledgeBases.length?'选择知识库':'该分身暂无关联知识库'}</option>{avatarKnowledgeBases.map(base=><option key={base.id} value={base.id}>{base.name}</option>)}</select></label><div className="student-free-memory-note">{!availableAvatars.length?'当前没有可用分身，请先创建个人分身。':!avatarKnowledgeBases.length?'先为分身关联个人知识库，之后即可把整理好的回复保存进去。':formal?'整理后的内容单独保存，原对话和生成记录保持不变。':'编辑保存后，修改会同步到本次对话，并新增为分身知识库条目。平台模型和积分规则沿用普通对话。'}</div></aside>
  <section className="student-free-conversation" aria-label="学生自由对话">
   <header className="student-free-conversation-heading"><span className="student-free-chat-icon"><StudentWorkbenchIcon name="chat"/></span><div><h2>自由对话</h2></div><span className="student-free-chat-spacer"/>{targetAvatar&&<span className="student-free-avatar-name" title="当前目标分身">{targetAvatar.name}</span>}<button type="button" aria-pressed={studioOpen} onClick={()=>setStudioOpen(value=>!value)}>{studioOpen?'收起创作':'Studio 创作'}</button><button type="button" onClick={()=>{setConversationId(undefined);setDraft('');setFile(null)}} disabled={busy}>新对话</button></header>
   {formal&&rooms.length>0&&<label className="student-free-picker">历史对话<select aria-label="历史自由对话" value={conversationId??''} disabled={busy} onChange={e=>{setConversationId(e.target.value||undefined);setDraft('');setFile(null)}}><option value="">新对话</option>{rooms.map(r=><option key={r.conversationId} value={r.conversationId}>{r.title}</option>)}</select></label>}
   {formal&&(!me||conversationId&&(!chat||chat.schoolRevision===undefined))?<p role="status">正在核对原会话，未确认前不会重新发送。你也可以选择其他历史对话或开始新对话。</p>:<GeneralConversationPane history={history} key={'student-free-'+(conversationId||'new')} store={store} user={user} setStore={setStore} id={chat?.id} onBusyChange={setBusy} onCreated={setConversationId} draft={draft} setDraft={setDraft} file={file} setFile={setFile} listening={listening} setListening={setListening} reader={reader} onSaveResponse={saveKnowledgeResponse} onSaveMemory={formal?prepareMemory:undefined} onSaveNote={saveLearningNoteResponse}/>}
   {studioOpen&&<section className="wb-studio student-free-studio" aria-label="Studio 创作"><button type="button" className="wb-studio-close" onClick={()=>setStudioOpen(false)} aria-label="收起 Studio 创作">×</button><StudioWorkbench store={store} user={user} setStore={setStore} notify={notify} mode="自由创作" personalOnly/></section>}
  </section>
 </div>;
}
