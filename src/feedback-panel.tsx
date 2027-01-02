import {canManageAdminPage} from './admin-roles';
import {useSchoolCases,useAppealOrigins} from './school-cases';
import {useState} from 'react';
import type {Store,User} from './identity';
import {isFull} from './identity';
import {feedbackFor,submitFeedback,respondFeedback} from './feedback-cases';
import type {FeedbackCase} from './feedback-cases';

export function FeedbackPanel({store:base,user,setStore,notify}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void}){
 const [kind,setKind]=useState<FeedbackCase['kind']>('反馈'),[subject,setSubject]=useState(''),[content,setContent]=useState(''),[work,setWork]=useState(''),[filter,setFilter]=useState('全部'),[selected,setSelected]=useState(''),[reply,setReply]=useState('');
 const {store,commit}=useSchoolCases(base,user,'appeal',selected,notify);
 const admin=canManageAdminPage(store,user,'申诉管理'),rows=feedbackFor(store,user);
 const sources=useAppealOrigins(base,user,kind==='申诉'?undefined:'');
 const current=rows.find(c=>c.id===selected),works=base.school?sources?.works??[]:(store.communityWorks||[]).filter(w=>w.ownerId===user.id);
 async function submit(){const next=submitFeedback(store,user,{id:crypto.randomUUID(),kind,subject,content,workId:kind==='申诉'?work:undefined});if(next===store){notify('提交失败，请检查内容及权限');return}if(store.school){if(!await commit(next))return}else setStore(next);setSubject('');setContent('');setWork('');notify('已提交，处理结果可在此查看')}
 async function respond(status:'处理中'|'已答复'){if(!current)return;const next=respondFeedback(store,user,current.id,status,reply);if(next===store){notify('请检查处理内容与权限');return}if(store.school){if(!await commit(next))return}else setStore(next);setReply('');setSelected('');notify('处理结果已保存')}
 return <section className="table-wrap"><h2>{admin?'反馈与申诉受理':'我的反馈与申诉'}</h2>{!store.school&&<p className="muted">记录仅保存在当前浏览器，暂不支持跨设备受理。</p>}
 {!admin&&<form onSubmit={e=>{e.preventDefault();submit()}}><label className="field">类型<select value={kind} onChange={e=>setKind(e.target.value as FeedbackCase['kind'])}><option>反馈</option><option>申诉</option></select></label>
 {kind==='申诉'&&<label className="field">关联本人作品（可选）<select value={work} onChange={e=>setWork(e.target.value)}><option value="">不关联作品</option>{works.map(w=><option key={w.id} value={w.id}>{w.title}</option>)}</select></label>}
 <label className="field">标题<input required maxLength={100} value={subject} onChange={e=>setSubject(e.target.value)}/></label><label className="field">说明<textarea required maxLength={2000} value={content} onChange={e=>setContent(e.target.value)}/></label><button className="primary" disabled={!subject.trim()||!content.trim()}>提交{kind}</button></form>}
 <div className="course-list-toolbar"><h3>{admin?'受理记录':'提交记录'}</h3><select aria-label="处理状态" value={filter} onChange={e=>setFilter(e.target.value)}>{['全部','待处理','处理中','已答复'].map(v=><option key={v}>{v}</option>)}</select></div>
 <div className="feedback-queue-list" tabIndex={0} aria-label="反馈与申诉记录">
 {rows.filter(c=>filter==='全部'||c.status===filter).map(c=><article className="studio-task-row" key={c.id}><div><b>{c.kind} · {c.subject}</b><small>{c.status} · {new Date(c.createdAt).toLocaleString('zh-CN')}{admin?' · '+c.ownerId:''}</small></div><button onClick={()=>{setSelected(c.id);setReply('')}}>查看详情</button></article>)}
 {!rows.some(c=>filter==='全部'||c.status===filter)&&<p className="muted">暂无匹配记录</p>}
 </div>
 {current&&<div className="overlay" onClick={()=>setSelected('')}><div className="modal" role="dialog" aria-modal="true" aria-label="反馈与申诉详情" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>{current.subject}</h2><button onClick={()=>setSelected('')}>关闭</button></div><p>{current.kind} · {current.status}</p><p style={{whiteSpace:'pre-wrap'}}>{current.content}</p>{current.workId&&<p>关联作品：{current.workId}</p>}{current.productId&&(()=>{const p=store.personal[current.ownerId]?.trainingProducts?.find(p=>p.id===current.productId);const version=p?.updatedAt===current.productVersion?p:p?.versions?.find(v=>v.updatedAt===current.productVersion);return <div className="muted"><p>关联服务：{current.productName||version?.name||current.productId} · {current.productVersion}</p><p>原审核意见：{current.reviewNote||version?.reviewNote||'暂无'}</p></div>})()}{current.reply&&<p>处理答复：{current.reply}</p>}
 {admin&&current.status!=='已答复'&&<><label className="field">处理说明<textarea maxLength={2000} value={reply} onChange={e=>setReply(e.target.value)}/></label><div className="modal-actions"><button disabled={!reply.trim()} onClick={()=>respond('处理中')}>标记处理中</button><button className="primary" disabled={!reply.trim()} onClick={()=>respond('已答复')}>答复并完成</button></div></>}</div></div>}
 </section>
}
