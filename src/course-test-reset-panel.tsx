import {useState} from 'react';
import type {Store,User} from './identity';
import {activeUser,isFull} from './identity';
import {courseResetSummary,hasCourseTestData,resetCourseTestData} from './course-test-reset';
import {portableProject,replacementBaseline,replaceProject,isCurrentStore} from './local-persistence';
import {backupBlob,missingChatFiles} from './project-archive';
import {removeAnswerDraft} from './assignment-drafts';
import './course-test-reset.css';

export function CourseTestResetPanel({store,user,setStore,notify}:{store:Store;user:User;setStore:React.Dispatch<React.SetStateAction<Store>>;notify:(s:string)=>void}){
 const [confirming,setConfirming]=useState(false),[phrase,setPhrase]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const actor=activeUser(store,user.id),summary=courseResetSummary(store);
 if(!actor||!isFull(actor))return <p role="alert">仅完整管理权限的管理员可重置课程。</p>;
 async function backup(){
  let file:Blob;
  try{file=await backupBlob(store,false,n=>setError(missingChatFiles(n)))}
  catch{setError('保存失败或数据已在其他页面变更，请刷新后重新检查。');return}
  const url=URL.createObjectURL(file);
  const a=document.createElement('a');a.href=url;a.download='digital-avatar-before-course-reset.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 async function reset(){
  if(busy||phrase!=='重置课程')return;
  setBusy(true);setError('');
  try{
   // The administrator does not mount other accounts' private catalogs.
   // Reset the complete original under the same guard as a backup restore.
   const baseline=await replacementBaseline();
   const original=await portableProject(store);
   if(!isCurrentStore(store))throw Error();
   const next=resetCourseTestData(original,user,phrase);
   if(next===original){setError('权限或确认内容无效。');setBusy(false);return}
   setStore(await replaceProject(baseline,next,true));
  }catch{setError('保存失败或数据已在其他页面变更，请刷新后重新检查。');setBusy(false);return}
  for(const w of store.works)try{removeAnswerDraft(localStorage,w.studentId,w)}catch{}
  const assets=[...store.courses,...(store.archivedCourses||[]),...(store.archivedDemoCourses||[])].flatMap(c=>Object.values(c.materialAssets||{})).filter(a=>!a.demo);
  const unique=[...new Map(assets.map(a=>[a.id,a])).values()];
  const results=await Promise.allSettled(unique.map(async asset=>{const {discardCourseFile}=await import('./course-files');await discardCourseFile(asset)}));
  setBusy(false);setConfirming(false);setPhrase('');
  notify(results.some(r=>r.status==='rejected')?'课程已重置，部分本地文件未能清理。':'课程测试数据已重置。');
 }
 return <section className="table-wrap course-reset-panel">
  <h2>课程测试数据</h2><p className="muted">仅作用于当前浏览器的网站数据。重置后无法在页面撤销。</p>
  <div className="metrics">{[['课程',summary.courses],['归档课程',summary.archived],['资料',summary.materials],['作业与测验',summary.works],['题库 / 作答',summary.questions+' / '+summary.attempts],['课程问答',summary.qa],['课程对话',summary.chats],['实验安排',summary.experiments],['个人课程成果等',summary.personal]].map(([label,count])=><div className="metric" key={label}><small>{label}</small><strong>{count}</strong></div>)}</div>
  <h3>清理范围</h3><p>清空课程及归档、教材资料、作业测验、题库、课程问答、实验安排与记录、课程相关笔记、产物、对话和记忆。关联课程的已发布或待审核服务将下架。</p>
  <h3>保留数据</h3><p>登录账号、组织、班级及学生名单、个人独立资源、服务订单、积分余额与账本、操作审计。</p>
  <p className="muted">可先导出 JSON 快照。快照含账号及业务信息，请妥善保管；对话及媒体附件随快照导出，课程资料原件请另行保存。</p>
  {!confirming?<div className="actions"><button onClick={backup}>导出 JSON 快照</button><button className="danger" disabled={!hasCourseTestData(store)} onClick={()=>{setConfirming(true);setError('')}}>重置课程数据</button></div>:
   <div role="group" aria-label="确认重置课程"><h3>确认重置</h3><p>此操作会影响当前浏览器中所有账号的课程数据。请输入「重置课程」继续。</p>
    <input aria-label="输入重置课程确认" value={phrase} onChange={e=>setPhrase(e.target.value)} placeholder="重置课程" autoComplete="off"/>
    <div className="actions"><button disabled={busy} onClick={()=>{setConfirming(false);setPhrase('');setError('')}}>取消</button><button className="danger" disabled={busy||phrase!=='重置课程'} onClick={reset}>{busy?'清理中…':'确认重置'}</button></div></div>}
  {error&&<p role="alert">{error}</p>}
 </section>;
}
