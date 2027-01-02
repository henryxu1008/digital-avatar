import {useEffect,useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Store,User} from './identity';
import {generalChats} from './general-conversation';
import {editGeneralAssistantMessage} from './general-conversation';
import {GeneralConversationPane} from './general-conversation-pane';
import {useReplyReadAloud} from './reply-read-aloud';
import {avatarBlocked} from './avatar-moderation';
import {knowledgeFor,knowledgeAvatarIds,addKnowledgeEntry} from './personal-knowledge';
import {saveLearningNote} from './learning-notes';
import {contentBlocked} from './content-safety';
import {StudentWorkbenchIcon} from './student-workbench-ui';
import {StudioWorkbench} from './studio-workbench';
import './student-free-conversation.css';

type Props={store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;notify:(message:string)=>void;active:boolean;initialAvatarId?:number;onInitialAvatarHandled?:()=>void};

export function StudentFreeConversation({store,user,setStore,notify,active,initialAvatarId,onInitialAvatarHandled}:Props){
 const availableAvatars=(store.personal[user.id]?.avatars||[]).filter(avatar=>!avatarBlocked(store,user.id,avatar.id));
 const defaultAvatarId=availableAvatars.some(avatar=>avatar.id===store.personal[user.id]?.defaultCourseAvatarId)?store.personal[user.id]?.defaultCourseAvatarId:availableAvatars[0]?.id;
 const [targetAvatarId,setTargetAvatarId]=useState<string>(()=>String(defaultAvatarId||''));
 const [knowledgeBaseId,setKnowledgeBaseId]=useState('');
 const [studioOpen,setStudioOpen]=useState(false);
 const storageKey='student-free-conversation:'+user.id;
 const [conversationId,setConversationId]=useState<string|undefined>(()=>{try{return sessionStorage.getItem(storageKey)||undefined}catch{return undefined}});
 const [draft,setDraft]=useState(''),[file,setFile]=useState<File|null>(null),[listening,setListening]=useState(false),[busy,setBusy]=useState(false);
 const targetAvatar=availableAvatars.find(avatar=>avatar.id===Number(targetAvatarId));
 const avatarKnowledgeBases=targetAvatar?knowledgeFor(store,user).filter(base=>knowledgeAvatarIds(store,user,base.id).includes(targetAvatar.id)):[];
 const selectedKnowledgeBase=avatarKnowledgeBases.find(base=>base.id===knowledgeBaseId)||avatarKnowledgeBases[0];
 const chat=generalChats(store,user).find(item=>item.id===conversationId&&!item.archivedAt);
 const reader=useReplyReadAloud(chat?.messages||[],{scope:'student-free:'+(conversationId||'new'),preferenceKey:user.id});
 useEffect(()=>{if(targetAvatarId&&availableAvatars.some(avatar=>String(avatar.id)===targetAvatarId))return;setTargetAvatarId(String(defaultAvatarId||''));setKnowledgeBaseId('')},[targetAvatarId,defaultAvatarId,availableAvatars]);
 useEffect(()=>{if(initialAvatarId===undefined)return;if(availableAvatars.some(avatar=>avatar.id===initialAvatarId)){setTargetAvatarId(String(initialAvatarId));setKnowledgeBaseId('')}onInitialAvatarHandled?.()},[initialAvatarId,user.id]);
 useEffect(()=>{try{if(conversationId)sessionStorage.setItem(storageKey,conversationId);else sessionStorage.removeItem(storageKey)}catch{}},[conversationId,storageKey]);

 function saveKnowledgeResponse(prompt:string,answer:string,messageId:string){
  const base=selectedKnowledgeBase,value=answer.trim();
  if(!base){notify('请先选择目标分身，并关联一个知识库。');return}
  if(!value||contentBlocked(store,value,'对话输出')){notify('回复为空或未通过内容安全检查，无法保存。');return}
  if(!chat){notify('会话已变化，请重新打开后再保存。');return}
  const edited=editGeneralAssistantMessage(store,user,chat.id,messageId,value);
  const next=addKnowledgeEntry(edited,user,base.id,{sourceType:'手工文本',title:(prompt.trim().slice(0,72)||'自由对话整理')+' · 自由对话',content:`问题：\n${prompt.trim()}\n\n整理后的回复：\n${value}`});
  if(next===store){notify('内容与知识库现有条目重复，或会话已不可编辑。');return}
  setStore(next);notify(next===edited?'回复已同步更新，但知识库已有相同条目，未重复添加。':'回复已同步更新，并保存到分身知识库。');
 }
 function saveLearningNoteResponse(prompt:string,answer:string,messageId:string):boolean{
  const value=answer.trim();if(!value||contentBlocked(store,value,'对话输出')){notify('回复为空或未通过内容安全检查，无法保存。');return false}
  if(!chat){notify('会话已变化，请重新打开后再保存。');return false}
  const edited=editGeneralAssistantMessage(store,user,chat.id,messageId,value),next=saveLearningNote(edited,user,{title:(prompt.trim().slice(0,90)||'自由对话整理')+' · 学习笔记',content:`问题：\n${prompt.trim()}\n\n整理后的回复：\n${value}`,origin:'自由对话'});
  if(next===edited){notify('保存失败，请检查笔记内容后重试。');return false}
  setStore(next);notify('回复已同步更新，并保存到学习笔记。');return true;
 }

 return <div className={'student-free-layout'+(active?'':' is-hidden')} aria-hidden={!active}>
  <aside className="student-free-settings"><span className="student-free-kicker">不受课程资料限制</span><h2>自由对话</h2><p>直接与平台模型交流；要让分身检索回复内容，可保存到已关联的知识库。</p><label className="student-free-picker">目标分身<select aria-label="目标分身" value={targetAvatar?.id||''} onChange={event=>{setTargetAvatarId(event.target.value);setKnowledgeBaseId('')}}><option value="">选择目标分身</option>{availableAvatars.map(avatar=><option key={avatar.id} value={avatar.id}>{avatar.name}</option>)}</select></label><label className="student-free-picker">保存到知识库<select aria-label="保存到知识库" value={selectedKnowledgeBase?.id||''} onChange={event=>setKnowledgeBaseId(event.target.value)} disabled={!avatarKnowledgeBases.length}><option value="">{avatarKnowledgeBases.length?'选择知识库':'该分身暂无关联知识库'}</option>{avatarKnowledgeBases.map(base=><option key={base.id} value={base.id}>{base.name}</option>)}</select></label><div className="student-free-memory-note">{!availableAvatars.length?'当前没有可用分身，请先创建个人分身。':!avatarKnowledgeBases.length?'先为分身关联个人知识库，之后即可把整理好的回复保存进去。':'编辑保存后，修改会同步到本次对话，并新增为分身知识库条目。平台模型和积分规则沿用普通对话。'}</div></aside>
  <section className="student-free-conversation" aria-label="学生自由对话">
   <header className="student-free-conversation-heading"><span className="student-free-chat-icon"><StudentWorkbenchIcon name="chat"/></span><div><h2>自由对话</h2></div><span className="student-free-chat-spacer"/>{targetAvatar&&<span className="student-free-avatar-name" title="当前目标分身">{targetAvatar.name}</span>}<button type="button" aria-pressed={studioOpen} onClick={()=>setStudioOpen(value=>!value)}>{studioOpen?'收起创作':'Studio 创作'}</button><button type="button" onClick={()=>{setConversationId(undefined);setDraft('');setFile(null)}} disabled={busy}>新对话</button></header>
   <GeneralConversationPane key={'student-free-'+(conversationId||'new')} store={store} user={user} setStore={setStore} id={chat?.id} onBusyChange={setBusy} onCreated={setConversationId} draft={draft} setDraft={setDraft} file={file} setFile={setFile} listening={listening} setListening={setListening} reader={reader} onSaveResponse={saveKnowledgeResponse} onSaveNote={saveLearningNoteResponse}/>
   {studioOpen&&<section className="wb-studio student-free-studio" aria-label="Studio 创作"><button type="button" className="wb-studio-close" onClick={()=>setStudioOpen(false)} aria-label="收起 Studio 创作">×</button><StudioWorkbench store={store} user={user} setStore={setStore} notify={notify} mode="自由创作" personalOnly/></section>}
  </section>
 </div>;
}
