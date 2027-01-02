import {useEffect,useRef,useState,type Dispatch,type SetStateAction} from 'react';
import type {z} from 'zod';
import type {Me} from '../shared/teaching-api.ts';
import {conversationModelsSchema,conversationReceiptSchema,roomsPath} from '../shared/conversation-api.ts';
import {personalKind,personalSpec,personalCommand,personalDetail,personalList,personalStudioPath,type PersonalSpec} from '../shared/personal-studio.ts';
import {actorKey,request,TeachingError} from './remote-teaching/client';
import {schoolCommand} from './school-conversations';
import type {Store,User} from './identity';
import {StudioArtifactView} from './studio-workbench';
import {studioKindLabel} from './studio-tasks';
import {SchoolFlashcardEditor} from './school-flashcards';
import {SchoolFlashcardDownload} from './school-flashcard-download';
import equal from 'fast-deep-equal';

const changed=()=>window.dispatchEvent(new Event('personal-studio-changed'));
type PersonalModel=z.infer<typeof conversationModelsSchema>['items'][number];
const sameModel=(a:PersonalModel,b:PersonalModel)=>a.modelId===b.modelId&&a.revision===b.revision&&a.model===b.model&&a.inputRate===b.inputRate&&a.outputRate===b.outputRate;
const modelKey=(m:PersonalModel)=>m.modelId+':'+m.revision;
class PersonalModelChanged extends Error{
 constructor(readonly items:PersonalModel[]){super('所选模型已撤销或配置已变更，请重新选择并确认。')}
}
// Each dialog has its own displayed model selection. Auto-select only an
// unambiguous first list. A changed selection is never silently replaced.
export function usePersonalStudioModels(me:Me|undefined,active:boolean){
 const actor=me?actorKey(me):undefined;
 const [items,setItems]=useState<PersonalModel[]>([]),[chosen,setChosen]=useState<PersonalModel>(),[error,setError]=useState(''),[loading,setLoading]=useState(false);
 const pending=useRef<AbortController|null>(null);
 const load=(auto:boolean)=>{
  pending.current?.abort();setChosen(undefined);setItems([]);setError('');
  if(!active||!me){setLoading(false);return}
  const ctrl=new AbortController();pending.current=ctrl;setLoading(true);
  void request(personalStudioPath+'/models',conversationModelsSchema,me,ctrl.signal).then(({items})=>{
   if(ctrl.signal.aborted)return;setItems(items);if(auto&&items.length===1)setChosen(items[0]);
   if(!items.length)setError('暂无可用平台模型。');
  }).catch(e=>{if(!ctrl.signal.aborted)setError(e instanceof Error?e.message:'模型加载失败')})
   .finally(()=>{if(!ctrl.signal.aborted)setLoading(false)});
 };
 useEffect(()=>{load(true);return ()=>pending.current?.abort()},[actor,active]);
 function recover(e:unknown){
  if(!(e instanceof PersonalModelChanged))return false;
  setItems(e.items);setChosen(undefined);setError(e.message);return true;
 }
 return {items,chosen,error,loading,refresh:()=>load(false),recover,select:(key:string)=>{setChosen(items.find(m=>modelKey(m)===key));setError('')}};
}
export function PersonalStudioModelField({models,busy=false}:{models:ReturnType<typeof usePersonalStudioModels>;busy?:boolean}){
 return <><label className="field">模型<select value={models.chosen?modelKey(models.chosen):''} disabled={busy||models.loading} onChange={e=>models.select(e.target.value)}>
  <option value="" disabled>{models.loading?'正在加载模型…':'请选择可用模型'}</option>{models.items.map(m=><option key={modelKey(m)} value={modelKey(m)}>{m.model}</option>)}</select></label>
  {models.chosen&&<small className="muted">每千 token 输入 {models.chosen.inputRate} 积分，输出 {models.chosen.outputRate} 积分。</small>}
  {models.error&&<p role="alert">{models.error} <button type="button" disabled={busy||models.loading} onClick={models.refresh}>刷新模型</button></p>}</>;
}
export async function submitPersonalStudio(me:Me,spec:PersonalSpec,model:PersonalModel,signal?:AbortSignal){
 const body=personalCommand.parse({modelId:model.modelId,revision:model.revision,spec});
 const receipt=await schoolCommand(me,'personal-studio',body,async({key})=>{
  // Existing pending receipts are checked by schoolCommand before this
  // callback: retired model revisions must remain recoverable by old key.
  const {items}=await request(personalStudioPath+'/models',conversationModelsSchema,me,signal);
  if(!items.some(m=>sameModel(m,model)))throw new PersonalModelChanged(items);
  // The exact pin is also authorized by the formal server; no fallback.
  try{return await request(personalStudioPath,conversationReceiptSchema,me,signal,{id:key,command:{kind:'conversation',body}})}
  catch(e){if(signal?.aborted||e instanceof TeachingError&&e.status<500)throw e;
   // A lost acknowledgement does not authorize a second purchase.
   return await request(roomsPath+'/receipts/'+key,conversationReceiptSchema,me,signal).catch(()=>{throw Error('原任务回执尚未确认，请刷新个人使用成果后核对。')});}
 },signal);
 if(!receipt.taskId)throw Error('未收到个人创作任务回执；请核对记录后再试。');
 changed();return receipt;
}
const status={queued:'待生成',running:'生成中',uncertain:'待核对原回执，请勿重复提交',failed:'生成失败',revoked:'授权已失效',completed:'已完成'} as const;
type Viewer={store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;notify:(s:string)=>void};
type Props={me:Me;allowCreate?:boolean;viewer?:Viewer};
export function SchoolPersonalStudioHistory(props:Props){return <PersonalHistory key={JSON.stringify([props.me.school,props.me.userId,props.me.role])} {...props}/>}
function PersonalCreate({me}:{me:Me}){
 const [open,setOpen]=useState(false),[topic,setTopic]=useState(''),[kind,setKind]=useState<PersonalSpec['kind']>('知识卡片与学习笔记'),[count,setCount]=useState('5'),[quizType,setQuizType]=useState<NonNullable<PersonalSpec['quizType']>>('单选题');
 const models=usePersonalStudioModels(me,open),[busy,setBusy]=useState(false),[error,setError]=useState(''),lock=useRef<AbortController|null>(null);
 useEffect(()=>()=>{lock.current?.abort()},[]);
 const batch=kind==='自测题'||kind==='记忆闪卡';
 const spec=personalSpec.safeParse({kind,content:topic,count:batch?Number(count):1,...(kind==='自测题'?{quizType}:{})});
 async function submit(){if(!spec.success||!models.chosen||models.loading||lock.current)return;const ctrl=new AbortController();lock.current=ctrl;setBusy(true);setError('');try{await submitPersonalStudio(me,spec.data,models.chosen,ctrl.signal);if(!ctrl.signal.aborted){setOpen(false);setTopic('');setError('')}}catch(e){if(!ctrl.signal.aborted&&!models.recover(e))setError(e instanceof Error?e.message:'任务未确认')}finally{if(!ctrl.signal.aborted)setBusy(false);lock.current=null}}
 return <><button type="button" onClick={()=>{setError('');setOpen(true)}}>个人创作</button>{open&&<div className="overlay"><section className="modal study-generation-dialog" role="dialog" aria-modal="true" aria-label="个人创作"><div className="modal-head"><h2>个人创作</h2><button aria-label="关闭" disabled={busy} onClick={()=>setOpen(false)}>×</button></div>
 <label className="field">成果类型<select value={kind} onChange={e=>setKind(e.target.value as PersonalSpec['kind'])}>{personalKind.options.map(k=><option key={k} value={k}>{studioKindLabel(k)}</option>)}</select></label>
 <label className="field">个人主题或学习内容<textarea rows={6} minLength={4} maxLength={12000} value={topic} onChange={e=>setTopic(e.target.value)}/></label>
 <small>仅使用个人输入，不绑定课程。</small>{batch&&<label className="field">数量<input type="number" min={1} max={20} value={count} onChange={e=>setCount(e.target.value)}/></label>}{kind==='自测题'&&<label className="field">题型<select value={quizType} onChange={e=>setQuizType(e.target.value as typeof quizType)}>{['单选题','多选题','判断题'].map(q=><option key={q}>{q}</option>)}</select></label>}
 <PersonalStudioModelField models={models} busy={busy}/>
 {error&&<p role="alert">{error}</p>}<div className="modal-actions"><button disabled={busy} onClick={()=>setOpen(false)}>取消</button><button className="primary" disabled={busy||!spec.success||!models.chosen||models.loading} onClick={()=>void submit()}>{busy?'提交中…':'生成'}</button></div>
 </section></div>}</>
}
function PersonalHistory({me,allowCreate=true,viewer}:Props){
 const [data,setData]=useState<z.infer<typeof personalList>>(),[detail,setDetail]=useState<z.infer<typeof personalDetail>>(),[error,setError]=useState(''),[page,setPage]=useState(1),[revision,refresh]=useState(0);
 useEffect(()=>{const f=()=>refresh(n=>n+1);window.addEventListener('personal-studio-changed',f);return ()=>window.removeEventListener('personal-studio-changed',f)},[]);
 useEffect(()=>{setDetail(undefined);setData(undefined);setError('');setPage(1)},[me.school,me.role,me.userId]);
 useEffect(()=>{
  const controller=new AbortController();let timer:ReturnType<typeof setTimeout>;
  const read=async()=>{try{const rows=await request(personalStudioPath+'?page='+page,personalList,me,controller.signal);
   if(controller.signal.aborted)return;setData(rows);setError('');
   if(rows.items.some(i=>['running','queued','uncertain'].includes(i.status)))timer=setTimeout(read,2500);
  }catch(e){if(!controller.signal.aborted){setData(undefined);setDetail(undefined);setError(e instanceof Error?e.message:'读取失败')}}};
  void read();return ()=>{controller.abort();clearTimeout(timer)};
 },[me,page,revision]);
 const selected=useRef<AbortController|null>(null);
 useEffect(()=>()=>selected.current?.abort(),[]);
 async function show(id:string){selected.current?.abort();const ctrl=new AbortController();selected.current=ctrl;try{const row=await request(personalStudioPath+'/'+id,personalDetail,me,ctrl.signal);if(!ctrl.signal.aborted)setDetail(row)}catch(e){if(!ctrl.signal.aborted){setDetail(undefined);setError(e instanceof Error?e.message:'读取失败')}}}
 async function remove(id:string){if(!window.confirm('从个人成果中删除？原用量记录将保留。'))return;
  try{await request(personalStudioPath+'/'+id+'/remove',personalDetail,me,undefined,{id:crypto.randomUUID(),command:{kind:'conversation',body:{}}});setDetail(undefined);changed()}
  catch(e){if(e instanceof TeachingError&&e.status===404){setDetail(undefined);changed()}else setError(e instanceof Error?e.message:'删除未确认')}
 }
 return <section className="studio-personal-artifacts"><h4>个人使用成果</h4>{allowCreate&&<PersonalCreate me={me}/>}
 {error&&<p role="alert">{error} <button type="button" onClick={()=>refresh(n=>n+1)}>刷新</button></p>}
 {data&&!data.items.length&&<p className="muted">暂无个人成果</p>}
 {data?.items.map(i=><div className="studio-task-row" key={i.id}><div><b>{i.title} · {studioKindLabel(i.kind)}</b><small>个人使用 · 不关联课程 · {status[i.status]}</small></div>
 <div className="studio-personal-artifact-actions">{i.status==='completed'&&<button type="button" onClick={()=>void show(i.id)}>查看</button>}{['completed','failed','revoked'].includes(i.status)&&<button className="studio-personal-delete" type="button" onClick={()=>void remove(i.id)}>删除</button>}</div></div>)}
 {(page>1||data?.hasMore)&&<div className="artifact-pagination"><button disabled={page===1} onClick={()=>setPage(page-1)}>上一页</button><button disabled={!data?.hasMore} onClick={()=>setPage(page+1)}>下一页</button></div>}
 {detail?.output&&<div className="overlay" onClick={()=>setDetail(undefined)}><section className="modal experiment-modal" role="dialog" aria-label="个人学习成果" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>{detail.title}</h2><button onClick={()=>setDetail(undefined)} aria-label="关闭个人成果">×</button></div>
 <p>个人使用 · {studioKindLabel(detail.kind)} · 不关联课程</p>
 {viewer?<StudioArtifactView key={detail.id} {...viewer} preview publicView item={{id:detail.id,sourceId:detail.id,kind:detail.kind,title:detail.title,materials:[],content:detail.title,createdAt:detail.createdAt,studio:detail.output}}/>:detail.output.quiz?detail.output.quiz.map((q,i)=><details key={i}><summary>{q.question}</summary><p>{q.options.join(' / ')}</p><b>{q.answer}</b><p>{q.explanation}</p><small>个人输入：{q.evidence}</small></details>):detail.output.cards.map((c,i)=><article className="notice" key={i}><b>{c.heading}</b><p>{c.text}</p>{c.evidence&&<small>个人输入：{c.evidence}</small>}</article>)}
 {detail.kind==='记忆闪卡'&&detail.status==='completed'&&<SchoolFlashcardDownload scope={JSON.stringify([actorKey(me),detail])} notify={viewer?.notify??setError} read={async signal=>{
  const live=await request(personalStudioPath+'/'+detail.id,personalDetail,me,signal);
  if(live.status!=='completed'||live.kind!=='记忆闪卡'||live.output?.kind!=='记忆闪卡'||!equal(live,detail))throw Error('个人闪卡已变化，请重新打开成果。');
  return {id:live.id,sourceId:live.id,kind:live.kind,title:live.title,content:live.title,materials:[],createdAt:live.createdAt,courseName:'个人学习',studio:live.output};
 }}/>}
 {me.role==='教师端'&&detail.kind==='记忆闪卡'&&<SchoolFlashcardEditor me={me} taskId={detail.id} source={{kind:'personal'}} notify={viewer?.notify??(()=>{})}/>}
 </section></div>}</section>;
}
