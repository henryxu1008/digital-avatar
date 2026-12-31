import {commitSchoolSelf} from './school-self-experiments';
import {useExperimentPage,ExperimentReadStatus,ExperimentPager} from './experiment-reader';
import {readExperimentPage,saveExperimentPage} from './experiment-page';
import {currentProject} from './local-persistence';
import {StoreConflict} from './history-storage';
import {FileText} from 'lucide-react';
import {ExperimentTaskCard} from './experiment-task-card';
import {ExperimentDialogHeader} from './experiment-dialog-header';
import {ExperimentTextSection} from './experiment-text-section';
import {useEffect,useRef,useState} from 'react';
import type {Store,User} from './identity';
import {selfExperimentCatalog,selfExperimentRuns,startSelfExperiment,saveSelfExperiment,discardSelfExperiment,openExperimentClaimInfo} from './self-experiments';
import {openExperimentReward} from './experiments';
import {useDialogKeyboard} from './use-dialog-keyboard';

export function SelfExperimentPanel({store:base,user,setStore,notify,onDirtyChange}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void;onDirtyChange?:(dirty:boolean)=>void}){
 const [query,setQuery]=useState(''),[tab,setTab]=useState<'项目'|'我的记录'>('项目');
 const [selected,setSelected]=useState<string|null>(null),[result,setResult]=useState(''),[baseline,setBaseline]=useState('');
 const [page,setPage]=useState(0);
 const read=useExperimentPage(base,user,{view:tab==='项目'?'catalog':'self',query,page,selfId:selected??undefined},!base.school);
 const store=read.data?.store??base;
 async function commit(next:Store){
  try{
   if(read.partial)await saveExperimentPage(store,next);
   else setStore(next);
   return true;
  }catch(e){notify(e instanceof Error?e.message:'保存失败，请检查浏览器存储空间。');return false}
 }
 const runs=selfExperimentRuns(store,user),catalog=selfExperimentCatalog(store,user);
 const active=runs.find(r=>r.id===selected&&typeof r.result==='string');
 const [opening,setOpening]=useState<string>();
 useEffect(()=>{
  if(!active||opening!==active.id)return;
  setResult(active.result);setBaseline(active.result);setOpening(undefined);
 },[active,opening]);
 const dirty=!!active&&result!==baseline;
 useEffect(()=>{onDirtyChange?.(dirty);return()=>onDirtyChange?.(false)},[dirty,onDirtyChange]);
 const inFlight=useRef<'progress'|'finish'|null>(null);
 const queued=useRef<string|null>(null);
 const [saving,setSaving]=useState<'progress'|'finish'|null>(null);
 const close=()=>{if(inFlight.current)return;if(result!==baseline&&!window.confirm('练习记录尚未保存，确定关闭？'))return;setSelected(null)};
 const dialogRef=useDialogKeyboard(!!active,close);
 const revision=useRef<number|undefined>(undefined),claiming=useRef(false);
 const open=(id:string,value?:string,version?:number)=>{revision.current=version??runs.find(r=>r.id===id)?.revision;setSelected(id);setOpening(value===undefined?id:undefined);setResult(value??'');setBaseline(value??'')};
 async function start(id:string){
  const existing=runs.find(r=>r.templateId===id&&(r.status==='进行中'||r.status==='需补充'));
  if(existing){open(existing.id,existing.result);return}
  if(store.school){
   const expectedRevision=catalog.find(t=>t.id===id)?.schoolOpen?.revision;
   if(!expectedRevision||claiming.current)return;
   claiming.current=true;
   try{
    const ack=await commitSchoolSelf(store.school,{kind:'claim',id,expectedRevision});
    open(ack.id,undefined,ack.revision);
   }catch(e){notify(e instanceof Error?e.message:'无法领取该项目。')}
   finally{claiming.current=false}
   return;
  }
  const next=startSelfExperiment(store,user,id);
  if(next===store){notify('项目已停用或无法开始练习');return}
  if(!await commit(next))return;
  const run=selfExperimentRuns(next,user).find(r=>r.templateId===id&&r.status==='进行中');
  if(run)open(run.id,run.result);
 }
 async function discard(){
  if(!active||!window.confirm('确定放弃这次练习？放弃后本项目不能再次领取，名额不再释放。'))return;
  if(store.school){
   if(!revision.current||inFlight.current)return;
   try{await commitSchoolSelf(store.school,{kind:'discard',id:active.id,expectedRevision:revision.current})}
   catch(e){notify(e instanceof Error?e.message:'无法放弃该练习');return}
  }else{
   const next=discardSelfExperiment(store,user,active.id);
   if(next===store){notify('无法放弃该练习');return}
   if(!await commit(next))return;
  }
  setSelected(null);notify('练习已放弃');
 }
 async function save(complete:boolean){
  if(!active)return;
  // A finish pressed during "save progress" belongs to that same draft.
  // Preserve the explicit action, then re-read and verify our exact save
  // before starting a second transaction. Never auto-retry a peer's edit.
  if(inFlight.current){
   if(inFlight.current==='progress'&&complete&&!queued.current){
    queued.current=result;setSaving('finish');
   }
   return;
  }
  if(store.school&&!revision.current){notify('请重新打开练习记录。');return}
  const next=store.school?undefined:saveSelfExperiment(store,user,active.id,result,complete);
  if(next===store){notify('请填写有效的练习记录');return}
  inFlight.current=complete?'finish':'progress';
  setSaving(inFlight.current);
  try{
   if(store.school){
    const submit=(value:string,finish:boolean)=>commitSchoolSelf(store.school!,{kind:'save',id:active.id,
     expectedRevision:revision.current!,result:value,complete:finish},false);
    revision.current=(await submit(result,complete)).revision;
    if(!complete&&queued.current!==null){
     inFlight.current='finish';
     revision.current=(await submit(queued.current,true)).revision;
     complete=true;
    }
    window.dispatchEvent(new Event('school-experiments'));
   }else if(!next||!await commit(next))return;
   if(next&&!complete&&queued.current!==null&&read.partial){
    inFlight.current='finish';
    const expected=next.selfExperimentRuns?.find(r=>r.id===active.id);
    const fresh=await readExperimentPage(currentProject(),user,{view:'detail',selfId:active.id});
    const current=fresh.store.selfExperimentRuns[0];
    if(!expected||!current||current.updatedAt!==expected.updatedAt||current.result!==expected.result||
     current.status!==expected.status||fresh.state.sequence!==read.data!.state.sequence+1)throw new StoreConflict();
    const finished=saveSelfExperiment(fresh.store,user,active.id,queued.current,true);
    if(finished===fresh.store)throw new StoreConflict();
    await saveExperimentPage(fresh.store,finished);
    complete=true;
   }
   setBaseline(result.trim());notify(complete?(active.rewardPoints?'已提交平台终验':'自主练习已完成'):'练习进度已保存');
   if(complete)setSelected(null);
   else setResult(value=>value===result?value.trim():value);
  }catch(e){notify(e instanceof Error?e.message:'保存失败，请检查浏览器存储空间。')}
  finally{queued.current=null;inFlight.current=null;setSaving(null)}
 }
 const matches=(text:string)=>text.toLowerCase().includes(query.trim().toLowerCase());
 const visible=catalog.filter(t=>matches(t.title+' '+t.references)),records=runs.filter(r=>matches(r.title+' '+r.references));
 return <div className="self-experiment-panel">
  <div className="course-list-toolbar">
   <div className="experiment-toolbar-title"><h2>{user.role==='教师端'?'自主实验':'自主练习'} <span>{read.data?.count??(tab==='项目'?visible.length:records.length)}</span></h2>
    <p>领取开放的官方项目，保存练习进度并查看验收结果。</p></div>
   <div className="course-filters">
    <select aria-label="自主实验视图" value={tab} onChange={e=>{setPage(0);setTab(e.target.value as '项目'|'我的记录')}}>
     <option value="项目">项目 · {read.data?.catalogCount??catalog.length}</option><option value="我的记录">我的记录 · {read.data?.ownCount??runs.length}</option>
    </select>
    <input aria-label="搜索自主练习" placeholder="搜索项目名称或资料" value={query} onChange={e=>{setPage(0);setQuery(e.target.value)}}/>
   </div>
  </div>
  {(tab==="项目"?visible.length:records.length)>0&&(tab==="项目"?<div className="experiment-library-grid">{visible.map(t=>{const claim=openExperimentClaimInfo(store,t,user.id),own=claim.own;return <ExperimentTaskCard key={t.id} kind="官方项目" status={own?.status|| (claim.full?'名额已满':'可领取')} title={t.title} summary={t.references} reward={'完成奖励 '+openExperimentReward(t)+' 积分 · 已领取 '+claim.used+(claim.limit?'/'+claim.limit:' 人')}><button className="primary" disabled={!!own&&own.status!=='进行中'&&own.status!=='需补充'||!own&&claim.full} onClick={()=>start(t.id)}>{own?.status==='待平台终验'?'等待终验':own?.status==='已完成'?'已完成':own?.status==='已放弃'?'已放弃':own?'继续练习':claim.full?'名额已满':'领取并开始'}</button></ExperimentTaskCard>})}</div>:<div className="experiment-library-grid">{records.map(r=><ExperimentTaskCard key={r.id} kind="自主练习" status={r.status} title={r.title} meta={"更新于 "+new Date(r.updatedAt).toLocaleString("zh-CN")}><button onClick={()=>open(r.id,r.result)}>{r.status==='进行中'||r.status==='需补充'?'继续练习':'查看记录'}</button></ExperimentTaskCard>)}</div>)} {!(tab==='项目'?visible.length:records.length)&&<section className="experiment-empty"><span className="experiment-empty-icon" aria-hidden="true"><FileText size={20}/></span><h3>{query?'没有匹配的练习':tab==='项目'?'暂无开放的官方项目':'暂无练习记录'}</h3><p>{query?'试试其他关键词。':tab==='项目'?'平台开放官方实验后可在这里开始自主练习。':'从项目列表开始练习后，记录会显示在这里。'}</p>

  {query?<button className="primary" onClick={()=>setQuery('')}>清除搜索</button>:tab==='我的记录'?<button className="primary" onClick={()=>setTab('项目')}>查看项目</button>:null}</section>}
 <ExperimentReadStatus read={read}/>
 <ExperimentPager page={read.data} change={setPage}/>
 {active&&<div className="overlay" onClick={close}><div className="modal experiment-modal experiment-dialog" ref={dialogRef} role="dialog" aria-modal="true" aria-label="自主练习记录" onClick={e=>e.stopPropagation()}>
 <ExperimentDialogHeader title={active.title} subtitle={"自主练习 · "+active.status} onClose={close}/>
 <div className="experiment-dialog-body experiment-dialog-grid">
  <main className="experiment-dialog-main">
   <ExperimentTextSection title="实验指导" text={active.guide}/>
   <ExperimentTextSection title="自查标准" text={active.acceptance}/>
   <label className="field">练习记录<textarea data-dialog-initial-focus aria-label="练习记录" maxLength={10000} readOnly={saving==='finish'||active.status==='已完成'||active.status==='已放弃'||active.status==='待平台终验'} value={result} onChange={e=>setResult(e.target.value)}/></label>
  </main>
  <aside className="experiment-dialog-aside">
   <ExperimentTextSection title="参考资料" text={active.references}/>
   <p className="experiment-dialog-note">完成奖励 {active.rewardPoints||0} 积分。{active.rewardPoints?'平台终验通过后发放一次。':'本次不发放积分。'}</p>
   {active.feedback&&<ExperimentTextSection title="平台意见" text={active.feedback}/>}
  </aside>
 </div>
 <div className="modal-actions experiment-dialog-actions"><button onClick={close}>关闭</button>{(active.status==='进行中'||active.status==='需补充')&&<>{active.status==='进行中'&&!active.reviews?.length&&<button disabled={!!saving} className="self-discard" onClick={discard}>放弃练习</button>}<button disabled={!!saving||result===baseline} onClick={()=>save(false)}>保存进度</button><button className="primary" disabled={saving==='finish'||!result.trim()} onClick={()=>save(true)}>{active.rewardPoints?'提交平台终验':'完成练习'}</button></>}</div>
 </div></div>}
 </div>;
}
