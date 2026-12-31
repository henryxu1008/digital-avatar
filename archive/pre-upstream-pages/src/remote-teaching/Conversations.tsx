import {useCallback,useEffect,useRef,useState} from 'react';
import {conversationModelsSchema,conversationSchema,roomsPath,roomsSchema,type Room,type SendMessage} from '../../shared/conversation-api.ts';
import {learningSchema,type Me} from '../../shared/teaching-api.ts';
import {displayTime} from './Forms';
import {Pagination} from './Learning';
import {learningPath} from './client.ts';
import {useAuthorized,type Session} from './ResourceChoices';
import {AgentChoices,AttachmentChoices} from './ConversationChoices';
import {ConversationTimeline} from './ConversationTimeline';
import {useConversationWriter,type Writer,type NewRoom} from './conversation-journal';
import './conversations.css';

type Props={me:Me;tick:number;refresh:()=>void;close:()=>void};

function Recovery({writer}:{writer:Writer}){
 const {attempt,busy,disabled,error,retry,run}=writer;
 return <>
  {writer.blocked&&<p role="alert">草稿未保存。请先复制文字，核对本机存储和其他标签页。</p>}
  {error&&<p role="alert">{error}</p>}
  {attempt?<div className="cv-notice">
   <small>原请求编号　{attempt.id}</small>
   <div className="rt-row">
    <button disabled={disabled} onClick={()=>void run('check')}>{busy?'正在核对':'核对回执'}</button>
    {retry&&<button disabled={disabled} onClick={()=>void run('retry')}>按原编号重试</button>}
   </div>
  </div>:writer.draft&&<small role="status">{writer.blocked?'草稿未保存':writer.saving?'正在保存草稿…':'仅本机草稿 · 待提交'}</small>}
 </>;
}

function NewConversation({session,open,refresh}:{session:Session;open:(id:string)=>void;refresh:()=>void}){
 const {me}=session;
 const writer=useConversationWriter(me,undefined,result=>open(result.conversationId),refresh);
 const current:NewRoom=writer.draft?.kind==='create'?writer.draft:{kind:'create',title:'',members:''};
 const {title,courseId,members,discussionId}=current;
 const update=(fields:Partial<NewRoom>)=>writer.change({...current,...fields});
 const participants=members.split(/[\s,，]+/).filter(Boolean);
 const [page,go]=useState(1);
 const {data,error}=useAuthorized(session,courseId&&!participants.length?learningPath(courseId,'questions',page):undefined,learningSchema);
 return <>
  <fieldset disabled={writer.disabled||!!writer.attempt}>
   <legend>新建会话</legend>
   <label>会话名称<input maxLength={100} value={title} onChange={e=>update({title:e.target.value})}/></label>
   <label>所属课程<select aria-label="所属课程" value={courseId??''} onChange={e=>{
    go(1);update({courseId:Number(e.target.value)||undefined,members:'',discussionId:undefined});
   }}>
    <option value="">个人会话 · 不关联课程</option>
    {me.courses.map(c=><option key={c.id} value={c.id}>{c.name} · {c.className}</option>)}
   </select></label>
   <small>选择课程后可以引用答疑记录或创建群聊。</small>
   {courseId&&<>
    <label>其他参与者<input aria-label="其他参与者" maxLength={2600} placeholder="填写同课程账号，以逗号分隔" value={members}
     onChange={e=>update({members:e.target.value,discussionId:undefined})}/></label>
    <small>留空创建私人会话。群聊最多添加 20 位课程成员，不能引用私人资源。</small>
    {data&&<>
     <label>课程答疑<select aria-label="课程答疑" value={discussionId??''} onChange={e=>update({discussionId:e.target.value||undefined})}>
      <option value="">不引用答疑记录</option>
      {discussionId&&!data.questions.some(q=>q.id===discussionId)&&<option value={discussionId}>已选答疑暂不在本页</option>}
      {data.questions.map(q=><option key={q.id} value={q.id}>{q.question.slice(0,88)}</option>)}
     </select></label>
     <Pagination data={data} change={go}/>
    </>}
    {error&&<p role="alert">{error}</p>}
   </>}
   <div className="rt-row">
    <button className="rt-primary" disabled={!title.trim()} onClick={()=>void writer.run('send',{
     kind:'create',id:crypto.randomUUID(),body:{title,courseId,participants,discussionId},
    })}>创建会话</button>
    {writer.draft&&<button onClick={()=>writer.change()}>放弃草稿</button>}
   </div>
  </fieldset>
  <Recovery writer={writer}/>
 </>;
}

function Members({writer,room,me}:{writer:Writer;room:Room;me:Me}){
 const others=room.participants.filter(id=>id!==me.userId);
 return <details>
  <summary>会话成员（{room.participants.length}）</summary>
  {room.participants.map(id=><div className="rt-row" key={id}>
   <span>{id}{id===room.ownerId?' · 创建者':''}</span>
   {me.userId===room.ownerId&&me.userId!==id&&
    <button disabled={writer.disabled||!!writer.attempt||!!writer.draft} onClick={()=>{
     if(window.confirm('确认移除 '+id+' 并撤销其会话访问权限？'))void writer.run('send',{
      id:crypto.randomUUID(),kind:'members',conversationId:room.conversationId,
      body:{participants:others.filter(o=>o!==id),expectedRevision:room.revision},
     });
    }}>移除 {id}</button>}
  </div>)}
 </details>;
}

function Composer({session,room,writer}:{session:Session;room:Room;writer:Writer}){
 const current:SendMessage=writer.draft?.kind==='send'?writer.draft.body:{expectedRevision:room.revision,text:''};
 const {text,attachments,generate}=current;
 const stale=current.expectedRevision!==room.revision;
 const update=(patch:Partial<SendMessage>)=>writer.change({kind:'send',body:{...current,...patch}});
 const {data,error}=useAuthorized(session,roomsPath+'/models',conversationModelsSchema);
 const model=data?.items.find(m=>m.modelId===generate?.modelId&&m.revision===generate.revision);
 return <>
  <fieldset disabled={writer.disabled||!!writer.attempt}>
   <label>消息内容<textarea aria-label="消息内容" maxLength={4000} value={text} onChange={e=>update({text:e.target.value})}
    placeholder={room.isGroup?'发送给会话中的所有成员':'输入消息或问题'}/></label>
   {!room.isGroup&&<details>
    <summary>添加附件（{attachments?.length??0}/8）</summary>
    <AttachmentChoices session={session} links={attachments??[]} change={attachments=>update({attachments})}/>
   </details>}
    <label>回复模型<select aria-label="回复模型" value={generate&&!model?'stale':generate?.modelId??''} onChange={e=>{
     const choice=data?.items.find(i=>i.modelId===Number(e.target.value));
     update({generate:choice&&{modelId:choice.modelId,revision:choice.revision,selection:generate?.selection??{}}});
    }}>
     <option value="">仅发送消息</option>
     {generate&&!model&&<option value="stale" disabled>请重新核对模型版本</option>}
     {data?.items.map(m=><option key={m.modelId} value={m.modelId}>{m.model} · 版本 {m.revision}</option>)}
    </select></label>
    {error&&<p role="alert">{error}</p>}
    {data&&!data.items.length&&<small>当前没有可用的课程模型。</small>}
    {generate&&<>
     {model?<small>输入 {model.inputRate} / 输出 {model.outputRate} 积分 / 千 Token。按本次实际用量计费。</small>:
      <small>模型版本暂未核实，请重新选择后再提交。</small>}
     {!room.isGroup&&<details>
      <summary>分身与智能体设置</summary>
      <AgentChoices session={session} value={generate.selection} change={selection=>update({generate:{...generate,selection}})}/>
     </details>}
    </>}
   {stale&&<div className="cv-notice">
    <strong>会话已更新，请核对最新消息和草稿。</strong>
    <small>草稿基于版本 {current.expectedRevision} · 当前版本 {room.revision}</small>
    <button onClick={()=>update({expectedRevision:room.revision})}>已核对，基于最新版本继续编辑</button>
   </div>}
   <div className="rt-row">
    <button className="rt-primary" disabled={stale||!text.trim()||!!generate&&!model}
     onClick={()=>void writer.run('send',{kind:'send',id:crypto.randomUUID(),conversationId:room.conversationId,body:current})}>
     {generate?'发送并生成回复':'发送消息'}</button>
    {writer.draft&&<button onClick={()=>writer.change()}>放弃草稿</button>}
   </div>
  </fieldset>
 </>;
}

function RoomView({session,id,refresh,revision}:{session:Session;id:string;refresh:()=>void;revision:number}){
 const [pages,move]=useState<number[]>([]);
 const before=pages.at(-1);
 const {data,error}=useAuthorized(session,roomsPath+'/'+id+(before?'?before='+before:''),conversationSchema,revision);
 const writer=useConversationWriter(session.me,id,refresh,refresh);
 const earlier=data?.previousBefore;
 return <>
  {error&&<p role="alert">{error}</p>}
  {(before||earlier)&&<div className="rt-row">
   {earlier&&<button disabled={writer.busy} onClick={()=>move([...pages,earlier])}>查看更早消息</button>}
   {pages.length>1&&<button onClick={()=>move(pages.slice(0,-1))}>查看较新消息</button>}
   {before&&<button onClick={()=>move([])}>返回最新消息</button>}
  </div>}
  {data&&<>
   <div className="rt-row rt-end"><h3>{data.room.title}</h3><small>版本 {data.room.revision}</small></div>
   {!before&&data.room.isGroup&&<Members me={session.me} room={data.room} writer={writer}/>}
   <ConversationTimeline key={before??'latest'} session={session} data={data} complete={refresh} before={before}/>
   {before?<small>正在查看历史记录，请返回最新消息后继续发送。</small>:<>
    <Composer session={session} room={data.room} writer={writer}/>
    <Recovery writer={writer}/>
   </>}
  </>}
  {!data&&!error&&<p role="status">正在核对会话…</p>}
 </>;
}

export default function Conversations({me,tick,close,refresh}:Props){
 const dialog=useRef<HTMLDialogElement>(null);
 const [view,select]=useState(''),[reload,bump]=useState(0),[page,go]=useState(1);
 const again=useCallback(()=>bump(n=>n+1),[]);
 const session={me,tick:tick+reload};
 const {data,error}=useAuthorized(session,view?undefined:roomsPath+(page>1?'?page='+page:''),roomsSchema);
 useEffect(()=>{
  const node=dialog.current!;
  node.showModal();
  return ()=>node.close();
 },[]);
 function open(id:string){if(id==='new')go(1);select(id);again()}
 return <dialog ref={dialog} className="cv-dialog" aria-labelledby="cv-title" onCancel={e=>{e.preventDefault();close()}}>
  <div className="rt-row rt-end">
   <h2 id="cv-title">会话与智能体</h2>
   <button onClick={close}>关闭会话</button>
  </div>
  <div className="rt-row">
   {view?<button onClick={()=>open('')}>会话列表</button>:<button className="rt-primary" onClick={()=>open('new')}>新建会话</button>}
   {view!=='new'&&<button onClick={again}>刷新会话</button>}
   {error&&<button onClick={refresh}>重新连接</button>}
  </div>
  {error&&<p role="alert">{error}</p>}
  {!view&&data&&<div className="cv-rooms">
   {!data.items.length&&<p>{page>1?'本页已无可见会话。':'还没有会话。创建会话后，可以在其他设备继续。'}</p>}
   {data.items.map(r=><button key={r.conversationId} onClick={()=>open(r.conversationId)}>
    <strong>{r.title}</strong>
    <small>{r.isGroup?'群聊 · '+r.participants.length+' 人':'私人会话'} · {displayTime(r.updatedAt)}</small>
   </button>)}
  </div>}
  {!view&&(page>1||data?.hasMore)&&<div className="rt-row">
   <button disabled={page===1} onClick={()=>go(page-1)}>上一页会话</button>
   <small>第 {page} 页</small>
   <button disabled={!data?.hasMore} onClick={()=>go(page+1)}>下一页会话</button>
  </div>}
  {view==='new'?<NewConversation session={session} open={open} refresh={refresh}/>:
   view&&<RoomView key={view} id={view} session={session} refresh={again} revision={reload}/>}
 </dialog>;
}
