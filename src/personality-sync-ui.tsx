import {useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Store,User} from './identity';
import type {AvatarPersonality} from './avatar-personality';
import {personalitySnapshot,productPersonality,samePersonality} from './avatar-personality';
import {personalityProducts,personalityRisk,syncAvatarPersonality,rollbackAvatarPersonality,requestPersonalityReview,reviewPersonality,personalityRollbackIssue,personalityReviewIssue,cancelPersonalityReview} from './avatar-personality-sync';
import {canManageAdminPage} from './admin-roles';
import {PersonalitySummary} from './product-personality-preview';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {persistEditorStore} from './local-persistence';

export function PersonalitySyncDialog({store,user,avatarId,soul,onClose,commit,onSaved}:{store:Store;user:User;avatarId:number;soul:AvatarPersonality;onClose:()=>void;commit:(s:Store,label:string)=>boolean;onSaved:(s:Store)=>void}){
 const avatar=store.personal[user.id]?.avatars.find(a=>a.id===avatarId);
 const products=personalityProducts(store,user.id,avatarId),base=personalitySnapshot(avatar||{});
 const [ids,setIds]=useState(()=>products.filter(p=>!samePersonality(productPersonality(store,user.id,p),personalitySnapshot(soul))).map(p=>p.id)),[error,setError]=useState('');
 const candidate=personalitySnapshot(soul),risk=personalityRisk(store,candidate);
 const existingReview=(store.personalityReviews||[]).find(r=>r.ownerId===user.id&&r.avatarId===avatarId&&r.status==='待处理'&&samePersonality(r.candidate,candidate));
 const ref=useDialogKeyboard(true,onClose);
 const changed=products.filter(p=>ids.includes(p.id)&&!samePersonality(productPersonality(store,user.id,p),candidate));
 const avatarChanged=!samePersonality(base,candidate);
 function save(){
  const next=syncAvatarPersonality(store,user,avatarId,soul,ids,base.version);
  if(next===store){setError('未保存，请检查安全规则及最新商品状态。');return}
  if(commit(next,'人格已保存并同步所选商品')){onSaved(next);onClose()}
 }
 function submit(){
  const next=requestPersonalityReview(store,user,avatarId,soul,ids,base.version);
  if(next===store){setError('复核申请已存在或配置已变更，请检查后重试。');return}
  if(commit(next,'已提交内容审核，当前配置保持不变')){onSaved(next);onClose()}
 }
 return <div className="overlay" onClick={onClose}><div ref={ref} className="modal training-modal" role="dialog" aria-modal="true" aria-label="确认人格同步" onClick={e=>e.stopPropagation()}>
 <div className="modal-head"><h2>确认人格同步</h2><button onClick={onClose} aria-label="关闭">×</button></div>
 <p>确认后，分身人格将保存。勾选的已发布商品会从下一轮对话开始使用新版本。</p>
 <p className="muted">未勾选商品和待审核商品保留原版本。历史会话及计费记录保留。</p>
 <h3>关联的已发布商品（{products.length}）</h3>
 {products.length?<><button onClick={()=>setIds(ids.length===products.length?[]:products.map(p=>p.id))}>{ids.length===products.length?'取消全选':'全选'}</button>
 <div className="personality-sync-list">{products.map(p=><label key={p.id}><input type="checkbox" checked={ids.includes(p.id)} onChange={e=>setIds(old=>e.target.checked?[...old,p.id]:old.filter(id=>id!==p.id))}/><span>{p.name}<small>{p.policy?.courseId!==undefined?'课程专属':'公开商品'} · {productPersonality(store,user.id,p).version}</small></span></label>)}</div></>:<p className="muted">暂无已发布商品，可直接保存分身人格。</p>}
 {!!(store.personal[user.id]?.trainingProducts||[]).filter(p=>p.avatarId===avatarId&&p.status==='待审核').length&&<p className="muted">待审核商品继续使用送审时的人格版本。</p>}
 <p className="muted">本次人格版本 · {candidate.version} · 将更新 {changed.length} 件商品</p>
 <details className="personality-preview"><summary>查看本次人格配置</summary><PersonalitySummary personality={candidate}/></details>
 {risk&&<p role="alert" className="consult-error">人格内容触发平台安全规则，暂不能保存或同步。请修改内容，或提交至管理端内容审核复核。</p>}
 {risk&&existingReview&&<p role="status">此版本已提交复核，请在下方人格同步与复核记录中查看或撤回。</p>}
 {error&&<p role="alert">{error}</p>}
 <div className="modal-actions"><button onClick={onClose}>{avatarChanged?'返回修改':'取消'}</button>{risk?<button className="primary" disabled={!!existingReview} onClick={submit}>提交安全复核</button>:<button className="primary" disabled={!avatarChanged&&!changed.length} onClick={save}>{changed.length?'确认保存并同步':'确认保存人格'}</button>}</div>
 </div></div>;
}

export function PersonalityHistory({store,user,avatarId,commit,onRestored,onLoadDraft,dirty}:{store:Store;user:User;avatarId:number;commit:(s:Store,label:string)=>boolean;onRestored:(s:Store)=>void;onLoadDraft:(p:AvatarPersonality)=>void;dirty:boolean}){
 const changes=(store.personalityChanges||[]).filter(c=>c.ownerId===user.id&&c.avatarId===avatarId);
 const reviews=(store.personalityReviews||[]).filter(r=>r.ownerId===user.id&&r.avatarId===avatarId);
 if(!changes.length&&!reviews.length)return null;
 return <details className="personality-preview"><summary>人格同步与复核记录</summary>
 {changes.map(c=><div key={c.id}><p>{new Date(c.time).toLocaleString('zh-CN')} · {c.before.version} → {c.after.version} · {c.products.length} 件商品 {c.rolledBackAt?'· 已回退':''}</p>
 {!c.rolledBackAt&&<><button disabled={!!personalityRollbackIssue(store,user,c.id)} onClick={()=>{if(!window.confirm((dirty?'当前未保存的人格修改将被替换。':'')+'回退此版本及本次同步的商品人格？'))return;const next=rollbackAvatarPersonality(store,user,c.id);if(commit(next,'人格版本已回退'))onRestored(next)}}>回退此版本</button>{personalityRollbackIssue(store,user,c.id)&&<small className="muted"> {personalityRollbackIssue(store,user,c.id)}</small>}</>}</div>)}
 {reviews.map(r=><div key={r.id}><p>安全复核 · {r.status} · {new Date(r.createdAt).toLocaleString('zh-CN')}{r.reviewNote?' · '+r.reviewNote:''}</p><details><summary>查看提交内容</summary><PersonalitySummary personality={r.candidate}/></details><div className="actions"><button onClick={()=>{if(dirty&&!window.confirm('载入提交内容将替换当前未保存的人格修改，是否继续？'))return;const {identity,values,style,boundaries}=r.candidate;onLoadDraft({identity,values,style,boundaries})}}>载入编辑</button>{r.status==='待处理'&&<button onClick={()=>{if(window.confirm('撤回此复核申请？已发布商品保持原版本。'))commit(cancelPersonalityReview(store,user,r.id),'已撤回复核申请')}}>撤回复核</button>}</div></div>)}
 <p className="muted">分身或关联商品已发生后续变更时，旧版本无法直接回退。</p></details>;
}

export function PersonalityReviewQueue({store,user,setStore,notify}:{store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;notify:(m:string)=>void}){
 const [notes,setNotes]=useState<Record<string,string>>({});
 if(!canManageAdminPage(store,user,'内容审核'))return null;
 const rows=store.personalityReviews||[];
 function review(id:string,approved:boolean){
  const next=reviewPersonality(store,user,id,approved,notes[id]||'');
  if(next===store){notify('处理失败，请检查安全规则、版本和审核意见。');return}
  try{persistEditorStore(next,store)}catch{notify('数据已变更或存储失败，未处理复核。请刷新后重试。');return}
  setStore(next);notify(approved?'人格复核已通过并同步':'人格复核已驳回');
 }
 return <section className="table-wrap"><h2>人格安全复核</h2><p className="muted">仅展示师生主动提交的风险配置。规则仍命中时不可批准。</p>
 {!rows.length&&<p className="muted">暂无复核记录。</p>}
 {rows.map(r=><article key={r.id} className="business-record"><div><b>{store.users.find(u=>u.id===r.ownerId)?.name||r.ownerId} · {store.personal[r.ownerId]?.avatars.find(a=>a.id===r.avatarId)?.name||'分身已删除'}</b><p>{r.status} · {new Date(r.createdAt).toLocaleString('zh-CN')}</p>
 <details><summary>查看提交的人格配置</summary><PersonalitySummary personality={r.candidate}/></details>
 <p className="muted">拟同步 {r.products.length} 件商品{r.reviewNote?' · '+r.reviewNote:''}</p>
 {!!r.products.length&&<ul>{r.products.map(p=><li key={p.id}>{store.personal[r.ownerId]?.trainingProducts?.find(x=>x.id===p.id)?.name||p.id}</li>)}</ul>}
 {r.status==='待处理'&&<><label className="field">审核意见<textarea maxLength={1000} value={notes[r.id]||''} onChange={e=>setNotes(v=>({...v,[r.id]:e.target.value}))}/></label>
 {personalityReviewIssue(store,r)&&<p role="status">{personalityReviewIssue(store,r)}</p>}
 <div className="actions"><button disabled={!notes[r.id]?.trim()} onClick={()=>review(r.id,false)}>驳回</button><button className="primary" disabled={!notes[r.id]?.trim()||!!personalityReviewIssue(store,r)} onClick={()=>review(r.id,true)}>通过并同步</button></div></>}</div></article>)}
 </section>;
}
