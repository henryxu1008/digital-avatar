import {useEffect,useRef,useState,type Dispatch,type SetStateAction} from 'react';
import {createPortal} from 'react-dom';
import type {z} from 'zod';
import type {Me} from '../shared/teaching-api';
import type {Store,User} from './identity';
import {StudioArtifactView} from './studio-workbench';
import {request,TeachingError} from './remote-teaching/client';
import {teacherStudioRead,teacherStudioSave} from './school-teacher-studio';
import {teacherFlashcardsPath,sharedFlashcardsPath,flashcardState,flashcardDraft,flashcardReceipt,studentFlashcard,studentFlashcardList,type FlashcardSource,type FlashcardState,type FlashcardDraftInput,type FlashcardPublicationInput} from '../shared/flashcard-publication.ts';
const message=(e:unknown)=>e instanceof Error?e.message:'未确认校园共享结果，请刷新后核对。';
type Props={me:Me;taskId:string;source:FlashcardSource;notify:(s:string)=>void;onClosed?:()=>void};
export function SchoolFlashcardEditor(props:Props){
 const key=JSON.stringify([props.me.school,props.me.userId,props.me.role,props.taskId,props.source]);
 return <TeacherEditor key={key} {...props}/>;
}
function TeacherEditor({me,taskId,source,notify,onClosed}:Props){
 const [open,setOpen]=useState(false),[state,setState]=useState<FlashcardState>(),[draft,setDraft]=useState<FlashcardState['draft']>(),[chosen,setChosen]=useState<number[]>([]),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[conflict,setConflict]=useState(false);
 const read=teacherFlashcardsPath+'/'+taskId+(source.kind==='course'?'?courseId='+source.courseId+'&digest='+source.digest:''),
 path=teacherFlashcardsPath+'/'+taskId,flight=useRef<AbortController|undefined>(undefined),pending=useRef<{body:string;key:string}|undefined>(undefined);
 const version=useRef(0);
 async function load(signal:AbortSignal,replace=true){
  const row=await request(read,flashcardState,me,signal);
  if(signal.aborted)return;
  setState(row);if(replace){setDraft(row.draft);setChosen(row.targets.filter(t=>row.publication?.active&&row.publication.targets.includes(t.courseId)).map(t=>t.courseId))}
 }
 function launch(){
  const c=new AbortController();flight.current?.abort();flight.current=c;setNotice('');setConflict(false);setState(undefined);setDraft(undefined);setChosen([]);setBusy(true);setOpen(true);
  void load(c.signal).catch(e=>{if(!c.signal.aborted)setNotice(message(e))}).finally(()=>{if(flight.current===c){flight.current=undefined;setBusy(false)}});
 }
 useEffect(()=>()=>flight.current?.abort(),[]);
 const dirty=!!draft&&JSON.stringify(draft)!==JSON.stringify(state?.draft);
 const valid=!!draft?.title.trim()&&!!draft?.cards.length&&draft.cards.every(c=>c.heading.trim()&&c.text.trim());
 async function act(action:'draft'|'publish'|'withdraw'){
  if(flight.current||!state||!draft||conflict)return;
  const body:FlashcardDraftInput|FlashcardPublicationInput=action==='draft'?{source,expectedRevision:state.revision,draft}:action==='publish'?{
   action,source,expectedVersion:state.publication?.version??0,draftRevision:state.revision,
   targets:state.targets.filter(t=>chosen.includes(t.courseId)).map(t=>({courseId:t.courseId,rosterVersion:t.rosterVersion}))
  }:{action,expectedVersion:state.publication!.version};
  const serialized=JSON.stringify([action,body]);if(pending.current?.body!==serialized)pending.current={body:serialized,key:crypto.randomUUID()};
  const requestId=pending.current.key,c=new AbortController();flight.current=c;setBusy(true);setNotice('');
  try{
   if(action==='draft'&&source.kind==='course'){
    const original=await teacherStudioRead(me,source.courseId,taskId,c.signal);
    if(original.digest!==source.digest||(original.teacherDraft?.revision??0)!==state.revision)throw new TeachingError(409,'原整理稿版本已变化，请核对。');
    await teacherStudioSave(me,original,draft,c.signal,state.revision,false);
   }else if(action==='draft')await request(path+'/draft',flashcardDraft,me,c.signal,{id:requestId,command:{kind:'flashcard',body}});
   else await request(path+'/publication',flashcardReceipt,me,c.signal,{id:requestId,command:{kind:'flashcard',body}});
   if(c.signal.aborted)return;
   pending.current=undefined;version.current++;
   await load(c.signal);
   notify(action==='draft'?'闪卡已保存，学生仍只看到上一次发布的版本。':action==='publish'?'闪卡已发布给所选班级。':'已撤回，学生端不再提供该版本。');
  }catch(e){
   if(c.signal.aborted)return;
   setNotice(message(e));
   if(e instanceof TeachingError&&e.status===409){pending.current=undefined;setConflict(true);setChosen([])}
  }finally{if(flight.current===c){flight.current=undefined;setBusy(false)}}
 }
 function close(){if(busy)return;if(dirty&&!window.confirm('放弃尚未保存的闪卡编辑？'))return;setOpen(false);setState(undefined);setDraft(undefined);if(version.current){version.current=0;onClosed?.()}}
 return <><button type="button" onClick={launch}>编辑、发布闪卡</button>{open&&createPortal(<div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget)close()}}>
 <section role="dialog" aria-label="编辑与发布闪卡" aria-modal="true" className="modal experiment-modal artifact-detail-modal studio-flashcard-detail">
 <div className="modal-head"><div><h2>编辑与发布闪卡</h2><small>整理稿与原生成回执分别保存，仅发布确认的版本。</small></div><button type="button" disabled={busy} aria-label="关闭闪卡发布" onClick={close}>×</button></div>
 {notice&&<p role="alert">{notice} <button type="button" disabled={busy} onClick={()=>{if(!dirty||window.confirm('重新读取会覆盖尚未保存的编辑。'))launch()}}>刷新版本</button></p>}
 {!state&&!notice&&<p role="status">正在核对原成果…</p>}
 {state&&draft&&<>
 <fieldset disabled={busy||conflict} style={{border:0,padding:0,minWidth:0}}>
 <label className="field">闪卡标题<input maxLength={120} value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})}/></label>
 <div className="studio-card-stack">{draft.cards.map((card,i)=><div className="notice" key={i}>
 <label className="field">第 {i+1} 张问题<input maxLength={160} value={card.heading} onChange={e=>setDraft({...draft,cards:draft.cards.map((x,n)=>n===i?{...x,heading:e.target.value}:x)})}/></label>
 <label className="field">第 {i+1} 张答案<textarea maxLength={6000} value={card.text} onChange={e=>setDraft({...draft,cards:draft.cards.map((x,n)=>n===i?{...x,text:e.target.value}:x)})}/></label></div>)}</div>
 <div className="actions"><button type="button" className="primary" disabled={!valid||!dirty&&state.revision>0} onClick={()=>void act('draft')}>保存闪卡</button></div>
 <section className="artifact-flash-publish" aria-label="发布闪卡给学生">
 <header className="artifact-flash-publish-heading"><div><b>发布到班级</b><span>{state.revision?'已保存整理稿 V'+state.revision:'需要先确认并保存编辑内容。'}</span></div></header>
 <p className="muted">{state.publication?.active?'当前分享版本 V'+state.publication.version+' · 教师整理稿 V'+state.publication.draftRevision:state.publication?'上一版本已不可见，重新发布需再次选择班级。':'尚未发布。'}</p>
 <div className="artifact-flash-publish-classes">{state.targets.map(target=><label key={target.courseId}><input type="checkbox" checked={chosen.includes(target.courseId)} onChange={e=>setChosen(ids=>e.target.checked?[...ids.filter(id=>state.targets.find(t=>t.courseId===id)?.classId!==target.classId),target.courseId]:ids.filter(id=>id!==target.courseId))}/>{target.className} · {target.courseName}</label>)}</div>
 {!state.targets.length&&<p className="muted">当前没有可分享此成果的教学班。</p>}
 <small>发布前请确认卡片内容有权提供给所选学生。学生只收到教师确认的卡片标题、答案与已授权来源，不会收到原始个人输入、私有记忆或模型回执。班级或原资料权限变化时须重新核对发布。</small>
 <div className="modal-actions">{state.publication?.active&&<button type="button" onClick={()=>{if(window.confirm('撤回后学生将无法查看此发布版本。确定撤回？'))void act('withdraw')}}>取消发布</button>}<button className="primary" type="button" disabled={dirty||!state.revision||!chosen.length} onClick={()=>void act('publish')}>{state.publication?'重新发布':'发布给学生'}</button></div>
 </section></fieldset>
 </>}
 </section></div>,document.body)}</>;
}

type Viewer={me:Me;store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;notify:(s:string)=>void;courseId?:number;query?:string};
export function SchoolSharedFlashcards(props:Viewer){
 return <StudentShares key={JSON.stringify([props.me.school,props.me.role,props.me.userId,props.courseId])} {...props}/>;
}
function StudentShares({me,store,user,setStore,notify,courseId,query=''}:Viewer){
 const [page,setPage]=useState(1),[data,setData]=useState<z.infer<typeof studentFlashcardList>>(),[notice,setNotice]=useState(''),
 [selection,setSelection]=useState<{id:string;version:number}>(),[detail,setDetail]=useState<z.infer<typeof studentFlashcard>>();
 const [search,setSearch]=useState(query);
 useEffect(()=>{const timer=setTimeout(()=>setSearch(query),160);return()=>clearTimeout(timer)},[query]);
 useEffect(()=>{setPage(1);setSelection(undefined);setDetail(undefined);setData(undefined)},[search]);
 useEffect(()=>{
  const c=new AbortController();let flight:AbortController|undefined;let timer:ReturnType<typeof setTimeout>;
  const read=async(clear=false)=>{
   flight?.abort();flight=new AbortController();const signal=AbortSignal.any([c.signal,flight.signal]);clearTimeout(timer);
   if(clear)setDetail(undefined);
   try{
    const rows=await request(sharedFlashcardsPath+'?page='+page+(courseId===undefined?'':'&courseId='+courseId)+'&q='+encodeURIComponent(search.trim().slice(0,200)),studentFlashcardList,me,signal);
    if(signal.aborted)return;setData(rows);
    if(selection){
     const current=rows.items.find(r=>r.id===selection.id&&r.version===selection.version);
     if(!current){setDetail(undefined);setSelection(undefined);setNotice('该分享版本已改变或撤回。');return}
     const output=await request(sharedFlashcardsPath+'/'+selection.id+'?version='+selection.version,studentFlashcard,me,signal);
     if(signal.aborted)return;setDetail(output);
    }
    if(!signal.aborted)setNotice('');
   }catch(e){if(!signal.aborted){setDetail(undefined);setSelection(undefined);setData(undefined);setNotice(message(e))}}
   finally{if(!signal.aborted)timer=setTimeout(()=>void read(),selection?5000:15000)}
  };
  void read(true);
  const focus=()=>void read(true);window.addEventListener('focus',focus);document.addEventListener('visibilitychange',focus);
  return()=>{c.abort();flight?.abort();clearTimeout(timer);window.removeEventListener('focus',focus);document.removeEventListener('visibilitychange',focus)};
 },[me,page,selection,courseId,search]);
 const rows=data?.items;
 const close=()=>{setSelection(undefined);setDetail(undefined)};
 if(courseId!==undefined&&!notice&&!selection&&data&&!rows?.length&&!data.hasMore&&page===1)return null;
 return <section className="table-wrap artifact-table" aria-label="校园教师分享">
 {notice&&<p role="status">{notice}</p>}
 <table><thead><tr><th>分享内容</th><th>类型</th><th>分享教师</th><th>发布时间</th><th>操作</th></tr></thead><tbody>{rows?.map(i=><tr key={i.id}><td>{i.title}</td><td>记忆闪卡</td><td>{i.teacherName}</td><td>{new Date(i.createdAt).toLocaleString('zh-CN')}</td><td><button onClick={()=>setSelection({id:i.id,version:i.version})}>查看与复习</button></td></tr>)}</tbody></table>
 {data&&!rows?.length&&<p className="muted">本页暂无可查看的教师分享闪卡。</p>}
 {data&&data.total>0&&<div className="artifact-pagination"><span className="muted">共 {data.total} 条 · {page}/{Math.max(1,Math.ceil(data.total/20))} 页</span><button disabled={page===1} onClick={()=>{close();setPage(p=>p-1)}}>上一页</button><button disabled={!data.hasMore} onClick={()=>{close();setPage(p=>p+1)}}>下一页</button></div>}
 {selection&&createPortal(<div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget)close()}}><section className="modal experiment-modal artifact-detail-modal studio-flashcard-detail" role="dialog" aria-modal="true" aria-label="教师分享闪卡">
 <div className="modal-head"><h2>{detail?.title??'正在核对教师分享…'}</h2><button aria-label="关闭教师分享" onClick={close}>×</button></div>
 {detail&&<><p>{detail.teacherName} · 发布版本 V{detail.version}</p><StudioArtifactView store={store} user={user} setStore={setStore} notify={notify} key={detail.id+':'+detail.version} publicView preview item={{id:detail.id,sourceId:detail.id,kind:'记忆闪卡',title:detail.title,materials:[],content:'',createdAt:detail.createdAt,studio:{kind:'记忆闪卡',cards:detail.cards}}}/></>}
 </section></div>,document.body)}
 </section>;
}
