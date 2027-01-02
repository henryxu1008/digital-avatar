import {SchoolNoticeMedia,type NoticeSource} from './school-notice-media';
import {upload,type Upload} from './remote-teaching/resource-transfers';
import type {NoticeFile} from '../shared/school-notice-media';
import {useSchoolAnnouncements} from './school-announcements';
import type {PublishInput} from '../shared/school-announcements';
import {useEffect,useRef,useState} from 'react';
import type {RefObject} from 'react';
import type {Store,User} from './identity';
import {announcementsFor,saveAnnouncement,deleteAnnouncementDraft} from './service-linkage';
import {persistEditorStore} from './local-persistence';
import type {PlatformAnnouncement} from './service-linkage';
import {announcementMediaKind,announcementMediaLimit,loadAnnouncementMedia,removeAnnouncementMedia,saveAnnouncementMedia} from './announcement-media';
import type {AnnouncementMedia} from './announcement-media';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {CalendarDays, Paperclip, UsersRound} from 'lucide-react';
import './announcement-editor.css';

export function AnnouncementMediaView({item,file}:{item?:AnnouncementMedia;file?:File}){
 const [url,setUrl]=useState(''),[failed,setFailed]=useState(false);
 const kind=item?.kind||(file?announcementMediaKind(file.name):undefined),name=item?.name||file?.name||'媒体';
 useEffect(()=>{
  let alive=true,objectUrl='';setUrl('');setFailed(false);
  const get=file?Promise.resolve(file):item?loadAnnouncementMedia(item.id):Promise.resolve(undefined);
  void get.then(blob=>{if(!alive)return;if(!blob){setFailed(true);return}objectUrl=URL.createObjectURL(blob);setUrl(objectUrl)}).catch(()=>{if(alive)setFailed(true)});
  return()=>{alive=false;if(objectUrl)URL.revokeObjectURL(objectUrl)};
 },[item?.id,file]);
 if(failed)return <small role="status">媒体文件不可用 · {name}</small>;
 if(!url)return <small>正在读取媒体…</small>;
 return <div className="announcement-media-view">
  {kind==='image'&&<img src={url} alt={name}/>}
  {kind==='audio'&&<audio src={url} controls preload="metadata" aria-label={name}/>}
  {kind==='video'&&<video src={url} controls playsInline preload="metadata" aria-label={name}/>}
 </div>;
}
type Draft={schoolFiles?:NoticeFile[];id?:string;version?:number;title:string;content:string;audience:PlatformAnnouncement['audience'];status:PlatformAnnouncement['status'];media:AnnouncementMedia[]};
type Props={store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void;leaveGuard?:RefObject<(()=>boolean)|null>};
const blank=():Draft=>({title:'',content:'',audience:'全部',status:'草稿',media:[]});
function Icon({kind}:{kind:'notice'|'image'|'search'|'preview'}){
 const paths={
  notice:<><path d="m4 10 15-6v15L4 14v-4Zm4 5 2 5h4l-2-4M21 9v5"/></>,
  image:<><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="9" r="2"/><path d="m4 17 5-5 4 4 3-3 5 5"/></>,
  search:<><circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/></>,
  preview:<><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></>
 };
 return <svg className="announcement-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[kind]}</svg>;
}
function dateLabel(value?:string){return value?new Date(value).toLocaleString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):'尚未发布'}
function Preview({draft,files=[],source,formal}:{draft:Draft;files?:File[];source?:NoticeSource;formal:boolean}){
 return <div className="announcement-preview">
  <div className="announcement-preview-heading"><Icon kind="preview"/> 师生通知预览</div>
  <div className="announcement-preview-card"><span className="announcement-preview-tag">平台公告</span>
   <h3>{draft.title.trim()||'公告标题'}</h3><small>{draft.audience} · 发布后显示时间</small>
   <p>{draft.content.trim()||'公告内容将在这里显示。'}</p>
   {formal?(source&&draft.schoolFiles?.filter(f=>draft.media.some(m=>m.id===f.id)).map(f=><SchoolNoticeMedia key={f.id} source={source} file={f}/>)):draft.media.map(m=><AnnouncementMediaView key={m.id} item={m}/>)}
   {files.map((f,i)=><AnnouncementMediaView key={i} file={f}/>)}
  </div>
 </div>;
}
function FileMark({name}:{name:string}){
 const kind=announcementMediaKind(name);
 return <span className="announcement-file-mark" aria-hidden="true">{kind==='audio'?'音频':kind==='video'?'视频':'图片'}</span>;
}
function Editor({initial,viewOnly,store,user,onClose,onSaved,onSchoolSave,leaveGuard}:{onSchoolSave?:(body:PublishInput)=>Promise<void>;initial:Draft;viewOnly:boolean;store:Store;user:User;onClose:()=>void;onSaved:(s:Store,msg:string)=>void;leaveGuard?:Props['leaveGuard']}){
 const [draft,setDraft]=useState(initial),[files,setFiles]=useState<File[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),[confirmClose,setConfirmClose]=useState(false),[view,setView]=useState(viewOnly),[mobilePreview,setMobilePreview]=useState(false);
 const stages=useRef(new Map<File,Upload>()),life=useRef<AbortController|null>(null);
 useEffect(()=>{const c=new AbortController();life.current=c;return ()=>c.abort()},[]);
 const mediaMe=store.school?.campusAnnouncementMedia?store.school:undefined;
 const issued=useRef<string>(initial.id||crypto.randomUUID());
 const baseline=useRef(JSON.stringify(initial)),dirty=JSON.stringify(draft)!==baseline.current||files.length>0;
 function close(){if(busy)return;if(dirty){setConfirmClose(true);return}onClose()}
 const dialog=useDialogKeyboard(true,()=>{if(confirmClose)setConfirmClose(false);else close()});
 useEffect(()=>{
  if(!leaveGuard)return;
  const guard=()=>!dirty&&!busy||!busy&&window.confirm('公告修改尚未保存，确认离开？');
  leaveGuard.current=guard;return()=>{if(leaveGuard.current===guard)leaveGuard.current=null};
 },[dirty,busy,leaveGuard]);
 function add(list:FileList|null){
  if(!list)return;
  const selected=Array.from(list);
  if(draft.media.length+files.length+selected.length>3){setError('最多添加 3 个媒体文件。');return}
  if(selected.some(f=>!announcementMediaKind(f.name)||!f.size||f.size>announcementMediaLimit||f.name.length>200)){setError('请选择支持的图片、音频或视频，每个不超过 10 MB。');return}
  setFiles([...files,...selected]);setError('');
 }
 async function save(status:Draft['status']){
  if(busy)return;
  if(!draft.title.trim()||status!=='草稿'&&!draft.content.trim()){setError(status==='草稿'?'请填写公告标题。':'请填写公告标题和内容。');return}
  setBusy(true);setError('');const added:AnnouncementMedia[]=[];
  try{
   if(onSchoolSave){
    if(!mediaMe&&(files.length||draft.media.length))throw Error('当前学校服务不支持公告附件。');
    const signal=life.current?.signal;if(!signal)throw Error('公告编辑器已关闭。');
    const ids=draft.media.map(m=>m.id);
    for(const f of files){
     const state=await upload(mediaMe!,f,'announcement',stages.current.get(f),signal,()=>{},async s=>{stages.current.set(f,s)});
     if(state.status!=='uploading'&&state.status!=='ready')throw Error('上传已失效，请重新选择文件。');
     ids.push(state.fileId);
    }
    signal.throwIfAborted();
    await onSchoolSave({id:issued.current,expectedVersion:initial.version??0,title:draft.title,content:draft.content,audience:draft.audience,status,...(mediaMe?{attachmentIds:ids}:{})});return}
   for(const f of files)added.push(await saveAnnouncementMedia(f));
   const next=saveAnnouncement(store,user,{...draft,status,media:[...draft.media,...added]});
   if(next===store)throw Error('公告未保存，请检查权限和内容。');
   onSaved(next,status==='已发布'?'公告已发布':status==='已停用'?'公告已保存':'公告草稿已保存');
  }catch(e){await Promise.all(added.map(m=>removeAnnouncementMedia(m.id).catch(()=>{})));setError(e instanceof Error?e.message:'媒体保存失败，请检查浏览器存储空间。')}
  finally{setBusy(false)}
 }
 const count=draft.media.length+files.length;
 return <div className="overlay"><div ref={dialog} className="announcement-dialog" role="dialog" aria-modal="true" aria-label="公告配置">
  <div className="announcement-dialog-head"><div className="announcement-heading-icon"><Icon kind="notice"/></div>
   <div><h2>{view?'公告详情':draft.id?'编辑公告':'新增公告'}</h2><p>{view?'查看公告内容与展示效果':'编写内容，添加媒体并预览师生看到的效果'}</p></div>
   <button className="announcement-close" aria-label="关闭公告配置" disabled={busy} onClick={close}>×</button>
  </div>
  {confirmClose?<div className="announcement-discard"><h3>放弃未保存的修改？</h3><p>本次编辑的内容和新增媒体将不会保存。</p><div className="announcement-actions"><button onClick={()=>setConfirmClose(false)}>继续编辑</button><button className="danger" onClick={onClose}>放弃修改</button></div></div>:
   <div className="announcement-dialog-body">
    {!view&&<div className="announcement-mobile-toggle"><button onClick={()=>setMobilePreview(!mobilePreview)}>{mobilePreview?'返回编辑':'查看预览'}</button></div>}
    {!view&&<div className={'announcement-form'+(mobilePreview?' mobile-hidden':'')}>
     <section><h3>公告内容</h3><label className="field">公告标题<input maxLength={100} value={draft.title} placeholder="例如：课程服务更新说明" onChange={e=>setDraft({...draft,title:e.target.value})}/></label>
      <label className="field">公告内容<textarea maxLength={5000} rows={6} value={draft.content} placeholder="说明更新内容、影响范围和需要师生注意的事项" onChange={e=>setDraft({...draft,content:e.target.value})}/></label>
      <small className="announcement-count">{draft.content.length} / 5000 字</small></section>
     {onSchoolSave&&!mediaMe?<section><h3>媒体附件</h3><p>校园公告当前只发布文字；不上传本机附件。</p></section>:<section><h3>媒体附件 <small>{count} / 3</small></h3>
      <label className={'announcement-upload-zone'+(count>=3?' full':'')}><Icon kind="image"/><span><b>选择图片、音频或视频</b><small>最多 3 个文件，每个不超过 10 MB</small></span>
       <input type="file" aria-label="图片、音频或视频" accept=".png,.jpg,.jpeg,.gif,.webp,.mp3,.wav,.m4a,.ogg,.mp4,.webm,.mov" multiple disabled={busy||count>=3} onChange={e=>{add(e.target.files);e.target.value=''}}/>
      </label>
      {draft.media.map(m=><div className="announcement-file" key={m.id}><FileMark name={m.name}/><span>{m.name}<small>{(m.size/1048576).toFixed(2)} MB</small></span><button aria-label={'移除 '+m.name} disabled={busy} onClick={()=>setDraft({...draft,media:draft.media.filter(x=>x.id!==m.id)})}>移除</button></div>)}
      {files.map((f,i)=><div className="announcement-file" key={i}><FileMark name={f.name}/><span>{f.name}<small>{(f.size/1048576).toFixed(2)} MB · 待保存</small></span><button aria-label={'移除 '+f.name} disabled={busy} onClick={()=>setFiles(files.filter((_,n)=>n!==i))}>移除</button></div>)}
     </section>}
     <section><h3>发布设置</h3><label className="field">发布范围<select value={draft.audience} onChange={e=>setDraft({...draft,audience:e.target.value as Draft['audience']})}>{['全部','学生端','教师端'].map(x=><option key={x}>{x}</option>)}</select></label><small>{draft.status==='已发布'?'保存后将立即更新所选角色看到的公告。':'发布后将在所选角色的消息通知中展示。'}</small></section>
    </div>}
    <div className={'announcement-preview-wrap'+(!view&&!mobilePreview?' desktop-preview':'')}><Preview draft={draft} files={files} formal={!!onSchoolSave} source={mediaMe&&draft.id&&draft.version?{me:mediaMe,id:draft.id,version:draft.version}:undefined}/></div>
   </div>}
  {error&&<p className="announcement-error" role="alert">{error}</p>}
  {!confirmClose&&<div className="announcement-dialog-footer"><button disabled={busy} onClick={close}>{view?'关闭':'取消'}</button>
   {view?<button className="primary" onClick={()=>setView(false)}>编辑公告</button>:<>
    {draft.status==='草稿'&&<button disabled={busy} onClick={()=>void save('草稿')}>保存草稿</button>}
    <button className="primary" disabled={busy} onClick={()=>void save(draft.status==='已停用'?'已停用':'已发布')}>{busy?'保存中…':draft.status==='草稿'?'发布公告':'保存公告'}</button>
   </>}
  </div>}
 </div></div>;
}
function StatusConfirm({announcement,status,onCancel,onConfirm}:{announcement:PlatformAnnouncement;status:'已发布'|'已停用'|'删除';onCancel:()=>void;onConfirm:()=>void}){
 const dialog=useDialogKeyboard(true,onCancel);
 return <div className="overlay"><div className="announcement-confirm" ref={dialog} role="dialog" aria-modal="true" aria-label="确认公告操作">
  <h2>{status==='已发布'?'确认发布公告':status==='删除'?'删除公告草稿':'确认停用公告'}</h2><p>「{announcement.title}」</p>
  <p>{status==='已发布'?'发布后，所选角色可在消息通知中查看。':status==='删除'?'删除后无法恢复此草稿。':'停用后，师生将无法继续查看此公告。'}</p>
  <div className="announcement-actions"><button onClick={onCancel}>取消</button><button className={status==='已发布'?'primary':'danger'} onClick={onConfirm}>{status==='已发布'?'确认发布':status==='删除'?'确认删除':'确认停用'}</button></div>
 </div></div>;
}
export function AnnouncementsPanel({store,user,setStore,notify,leaveGuard}:Props){
 const [editor,setEditor]=useState<{draft:Draft;view:boolean}|null>(null),[filter,setFilter]=useState('全部'),[query,setQuery]=useState('');
 const [action,setAction]=useState<{item:PlatformAnnouncement;status:'已发布'|'已停用'|'删除'}|null>(null);
 const board=useSchoolAnnouncements(store.school),last=useRef<{shape:string;requestId:string}|undefined>(undefined),busy=useRef(false);
 const rows=store.school?board.rows:announcementsFor(store,user),shown=rows.filter(a=>(filter==='全部'||a.status===filter)&&[a.title,a.content].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 function open(a?:PlatformAnnouncement,view=false){setEditor({draft:a?{...a,version:Number(a.readRevision)||undefined,media:a.media||[]}:blank(),view})}
 function commit(next:Store){
  persistEditorStore(next,store);setStore(next);
  const remaining=new Set((next.platformAnnouncements||[]).flatMap(a=>(a.media||[]).map(m=>m.id)));
  for(const a of store.platformAnnouncements||[])for(const m of a.media||[])if(!remaining.has(m.id))void removeAnnouncementMedia(m.id).catch(()=>{});
 }
 async function saveSchool(body:PublishInput){
  const shape=JSON.stringify(body);if(last.current?.shape!==shape)last.current={shape,requestId:crypto.randomUUID()};
  await board.save(last.current.requestId,body);last.current=undefined;
 }
 async function confirm(){
  if(!action||busy.current)return;
  if(store.school){busy.current=true;try{await saveSchool({id:action.item.id,expectedVersion:Number(action.item.readRevision),title:action.item.title,content:action.item.content,audience:action.item.audience,status:action.status});setAction(null);notify('公告状态已更新')}
   catch(e){notify(e instanceof Error?e.message:'未确认公告状态，请刷新');await board.refresh();setAction(null)}finally{busy.current=false}return}
  const next=action.status==='删除'?deleteAnnouncementDraft(store,user,action.item.id):saveAnnouncement(store,user,{...action.item,status:action.status});
  if(next===store){notify('请检查公告内容及权限');setAction(null);return}
  try{commit(next)}catch(e){notify(e instanceof Error?e.message:'保存失败');return}
  notify(action.status==='已发布'?'公告已发布':action.status==='删除'?'草稿已删除':'公告已停用');setAction(null);
 }
 return <section className="announcement-panel">
  <div className="announcement-toolbar"><div className="announcement-title"><div className="announcement-heading-icon"><Icon kind="notice"/></div><div><h2>公告列表 <span>{store.school?(board.ready?board.total:'—'):rows.length}</span></h2><p>{store.school?(board.enabled?'发布本校公告。受众按当前学校身份核对，停用后不再推送。':'本校尚未接入版本公告发布和已读回执；本机演示公告不会向师生发布。'):'发布版本更新，师生可在消息通知中查看。'}</p></div></div><button className="primary" disabled={!!store.school&&!board.ready} onClick={()=>open()}>＋ 新增公告</button></div>
  <div className="announcement-filters"><div className="announcement-tabs" aria-label="公告状态">{['全部','草稿','已发布','已停用'].map(s=><button key={s} aria-pressed={filter===s} onClick={()=>setFilter(s)}>{s}</button>)}</div>
   <label className="announcement-search"><Icon kind="search"/><input aria-label="搜索公告" placeholder="搜索标题或内容" value={query} onChange={e=>setQuery(e.target.value)}/></label></div>
  {board.enabled&&<p>{board.pending&&<span role="status">正在读取本校公告… </span>}{board.error&&<span role="alert">{board.error} </span>}<button onClick={()=>void board.refresh()}>刷新公告</button>{board.total>100&&<><button disabled={board.page===1} onClick={()=>board.changePage(board.page-1)}>上一页</button>{board.page}/{Math.ceil(board.total/100)}<button disabled={board.page*100>=board.total} onClick={()=>board.changePage(board.page+1)}>下一页</button></>}</p>}
  {(!board.enabled||board.ready||shown.length>0)&&(!shown.length?<div className="announcement-empty"><div className="announcement-empty-icon"><Icon kind="notice"/></div><b>{store.school&&!board.enabled?'正式公告暂不可用，不显示演示记录。':rows.length?'暂无匹配公告':'暂无公告'}</b><p>{rows.length?'试试其他关键词或状态。':store.school?(board.enabled?'没有可显示的本校公告。':''):'新增公告后，可附加图片、音频或视频。'}</p>
   {(query||filter!=='全部')&&<button onClick={()=>{setQuery('');setFilter('全部')}}>清除筛选</button>}</div>:
   <div className="announcement-list">{shown.map(a=><article key={a.id} className="announcement-row">
    <div className="announcement-row-content"><div className="announcement-row-heading"><h3>{a.title}</h3><span className={'announcement-badge status-'+(a.status==='已发布'?'published':a.status==='草稿'?'draft':'off')}>{a.status}</span></div>
     <p>{a.content||'尚未填写公告内容'}</p><div className="announcement-meta">
      <span><UsersRound size={14}/>{a.audience==='全部'?'全部师生':a.audience==='学生端'?'学生':'教师'}</span>
      {!!a.media?.length&&<span><Paperclip size={14}/>{a.media.length} 个附件</span>}
      <span><CalendarDays size={14}/>{a.publishedAt?'发布于 '+dateLabel(a.publishedAt):'更新于 '+dateLabel(a.updatedAt)}</span>
     </div></div>
    <div className="announcement-actions"><button onClick={()=>open(a,true)}>查看</button><button className="announcement-edit" onClick={()=>open(a)}>编辑</button>
     {a.status==='草稿'&&<button onClick={()=>setAction({item:a,status:'删除'})}>删除草稿</button>}
     <button disabled={!a.content.trim()} title={!a.content.trim()?'请先编辑并填写公告内容':undefined} onClick={()=>setAction({item:a,status:a.status==='已发布'?'已停用':'已发布'})}>{a.status==='已发布'?'停用':a.status==='已停用'?'重新发布':'发布'}</button></div>
   </article>)}</div>)}
  {editor&&<Editor onSchoolSave={store.school?async body=>{await saveSchool(body);setEditor(null);notify(body.status==='已发布'?'公告已发布':'公告已保存')}:undefined} initial={editor.draft} viewOnly={editor.view} store={store} user={user} leaveGuard={leaveGuard} onClose={()=>setEditor(null)} onSaved={(next,msg)=>{commit(next);setEditor(null);notify(msg)}}/>}
  {action&&<StatusConfirm announcement={action.item} status={action.status} onCancel={()=>setAction(null)} onConfirm={confirm}/>}
 </section>;
}
