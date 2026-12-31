import {useEffect,useRef,useState} from 'react';
import {z} from 'zod';
import type {Me} from '../shared/teaching-api';
import {rosterProposalList,rosterProposalReceipt,rosterProposalInput,type RosterProposalInput} from '../shared/roster-proposals';
import {actorKey,request,errorMessage,TeachingError} from './remote-teaching/client';
import {useCommandJournal} from './remote-teaching/command-journal';
import {useDialogKeyboard} from './use-dialog-keyboard';
import './class-roster-proposals.css';
type List=z.infer<typeof rosterProposalList>;
type Attempt={id:string;body:RosterProposalInput};
const journalSchema={parse(value:unknown){
 return z.strictObject({stamp:z.uuid(),draft:z.never().optional(),attempt:z.strictObject({id:z.uuid(),body:rosterProposalInput})}).optional().parse(value);
}};
const labels:Record<List['items'][number]['status'],string>={
 pending:'已提交 · 待审核',approved:'已批准 · 等待学校名单同步',effective:'已生效 · 学校名单已确认',rejected:'已驳回',stale:'已失效 · 名单或权限发生变化'
};
export const rosterPermission=(me:Me)=>me.role==='教师端'||me.role==='管理端'&&me.permissions?.includes('courses:read')&&me.permissions.includes('roster:review');
export function SchoolRosterProposals({me,classId,className,closed,onClose}:{me:Me;classId:string;className:string;closed:boolean;onClose:()=>void}){
 const teacher=me.role==='教师端';
 const path=(teacher?'/courses/'+classId.slice('course:'.length):'/classes/'+encodeURIComponent(classId))+'/roster-proposals';
 const journal=useCommandJournal<never,Attempt>(JSON.stringify(['roster-proposal',actorKey(me),classId]),journalSchema);
 const [list,setList]=useState<List>(),[message,setMessage]=useState(''),[input,setInput]=useState(''),[reasons,setReasons]=useState<Record<string,string>>({});
 const [busy,setBusy]=useState(false);
 const modal=useDialogKeyboard(true,()=>{if(!busy)onClose()});
 const writing=useRef(false),controller=useRef<AbortController|undefined>(undefined);
 const identity=useRef(me);identity.current=me;
 async function load(after?:string){
  controller.current?.abort();
  const current=controller.current=new AbortController();
  setList(undefined);
  try{const result=await request(path+(after?'?after='+encodeURIComponent(after):''),rosterProposalList,identity.current,current.signal);if(!current.signal.aborted)setList(result)}
  catch(error){if(!current.signal.aborted)setMessage(errorMessage(error))}
 }
 useEffect(()=>{
  void load();
  const events=['online','focus','school-refresh'];
  const refresh=()=>void load();
  for(const event of events)window.addEventListener(event,refresh);
  return ()=>{controller.current?.abort();for(const event of events)window.removeEventListener(event,refresh)};
 },[path,me]);
 async function send(attempt:Attempt,fresh:boolean){
  if(writing.current||journal.blocked||!journal.ready||!list||!rosterPermission(me))return;
  if(!rosterProposalInput.safeParse(attempt.body).success){setMessage('请检查学生账号格式、名单数量或审核原因。');return}
  writing.current=true;setBusy(true);setMessage('');
  try{
   if(fresh&&!await journal.persist(undefined,attempt)){setMessage('请求未发送，无法保存恢复记录。');return}
   const receipt=await request(path,rosterProposalReceipt,me,undefined,{id:attempt.id,command:{kind:'rosterProposal',body:attempt.body}});
   if(receipt.requestId!==attempt.id||attempt.body.kind==='review'&&receipt.id!==attempt.body.id)throw Error('mismatched receipt');
   if(!await journal.persist()){setMessage('服务已确认，但无法清除恢复记录；请刷新核对。');return}
   setInput('');setReasons({});
   setMessage('服务已确认请求。请以下方学校记录为准；审核通过不会直接修改学生名单。');
   await load();
  }catch(error){
   if(error instanceof TeachingError&&[400,409,422].includes(error.status)){
    await journal.persist();
    setMessage(errorMessage(error)+' 请核对最新记录后重新操作。');
    await load();
   }else{
    setMessage(errorMessage(error)+' 请求结果未确认；请使用原请求核对重试，不要重新提交。');
    await load();
   }
  }finally{writing.current=false;setBusy(false)}
 }
 const attempt=journal.entry?.attempt,locked=busy||journal.saving||!journal.ready||journal.blocked||!!attempt||!list;
 const ids=[...new Set(input.split(/[\n,，;；\s]+/).map(s=>s.trim()).filter(Boolean))];
 function propose(){if(!locked&&list&&ids.length&&!closed)void send({id:crypto.randomUUID(),body:{kind:'propose',expectedRevision:list.revision,studentIds:ids}},true)}
 function review(id:string,approve:boolean){const reason=reasons[id]?.trim();if(!locked&&list&&reason)void send({id:crypto.randomUUID(),body:{kind:'review',id,expectedRevision:list.revision,approve,reason}},true)}
 return <div className="overlay class-workspace-overlay" onMouseDown={e=>{if(e.target===e.currentTarget&&!busy)onClose()}}>
  <div className="modal class-workspace-dialog roster-proposals-dialog" ref={modal} role="dialog" aria-modal="true" aria-label="学生名单申请">
   <header><div><h2>学生名单申请</h2><p>{className}</p></div><button type="button" aria-label="关闭" onClick={onClose} disabled={busy}>×</button></header>
   <p>提交或批准申请均不会直接增加班级成员，只有学校权威名单同步确认后才会显示生效。</p>
   {teacher&&<section className="roster-proposal-form"><h3>新增学生申请</h3><label>学生账号（每行一个或用逗号分隔）<textarea aria-label="学生账号" rows={3} value={input} onChange={e=>setInput(e.target.value)} disabled={locked||closed}/></label>
    {closed&&<p>该课程已结束，暂不能提交新增名单申请。</p>}
    <button type="button" className="primary" onClick={propose} disabled={locked||closed||!ids.length}>提交新增学生申请</button>
   </section>}
   {message&&<p role="status">{message}</p>}
   {journal.blocked&&<p role="alert">无法读写请求恢复记录，请刷新页面后核对，暂不能提交。</p>}
   {attempt&&<section className="roster-proposal-form"><p>存在结果未确认的请求。系统保留原请求编号，不会创建新的申请。</p><button type="button" onClick={()=>void send(attempt,false)} disabled={busy||journal.blocked||!journal.ready||!list}>使用原请求核对重试</button></section>}
   <section className="roster-proposals-list">
    <div className="roster-proposals-heading"><h3>学校申请记录</h3><button type="button" onClick={()=>void load()} disabled={busy}>刷新记录</button></div>
    {!list?<p>正在核对或暂无法读取学校申请记录。</p>:list.items.length===0?<p>暂无名单申请。</p>:list.items.map(item=><article key={item.id} className="roster-proposal-item">
     <strong>{labels[item.status]}</strong><p>申请学生账号：{item.studentIds.join('、')}</p>
     {item.reason&&<p>审核说明：{item.reason}</p>}
     {!teacher&&item.status==='pending'&&<div className="roster-proposal-form"><label>审核原因（必填）<textarea aria-label="审核原因" rows={2} maxLength={500} value={reasons[item.id]??''} onChange={e=>setReasons({...reasons,[item.id]:e.target.value})} disabled={locked}/></label>
     <div className="roster-proposal-actions"><button type="button" onClick={()=>review(item.id,false)} disabled={locked||!reasons[item.id]?.trim()}>驳回申请</button><button type="button" className="primary" onClick={()=>review(item.id,true)} disabled={locked||!reasons[item.id]?.trim()}>批准申请</button></div></div>}
    </article>)}
    {list?.next&&<button type="button" onClick={()=>void load(list.next)} disabled={busy}>下一页</button>}
   </section>
  </div>
 </div>
}
