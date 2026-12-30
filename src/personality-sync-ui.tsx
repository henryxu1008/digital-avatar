import {useState} from 'react';
import {formatMessage,translate as tr,useLanguage} from './i18n';
import type {Store,User} from './identity';
import type {AvatarPersonality} from './avatar-personality';
import {personalitySnapshot,productPersonality,samePersonality} from './avatar-personality';
import {personalityProducts,personalityRisk,syncAvatarPersonality,rollbackAvatarPersonality,personalityRollbackIssue,cancelPersonalityReview} from './avatar-personality-sync';
import {PersonalitySummary} from './product-personality-preview';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {withdrawProductPersonality} from './training-commerce';
export function PersonalitySyncDialog({store,user,avatarId,soul,onClose,commit,onSaved}:{store:Store;user:User;avatarId:number;soul:AvatarPersonality;onClose:()=>void;commit:(s:Store,label:string)=>boolean|Promise<boolean>;onSaved:(s:Store)=>void}){
 const avatar=store.personal[user.id]?.avatars.find(a=>a.id===avatarId);
 const products=personalityProducts(store,user.id,avatarId),base=personalitySnapshot(avatar||{}),candidate=personalitySnapshot(soul),risk=personalityRisk(store,soul);
 const needsReview=(p:typeof products[number])=>!samePersonality(productPersonality(store,user.id,p),candidate)&&!(p.personalityRevision?.status==='待审核'&&samePersonality(p.personalityRevision.candidate,candidate));
 const [ids,setIds]=useState(()=>products.filter(needsReview).map(p=>p.id)),[failed,setFailed]=useState(false);
 const ref=useDialogKeyboard(true,onClose),changed=products.filter(p=>ids.includes(p.id)&&needsReview(p)),avatarChanged=!samePersonality(base,candidate);
 async function save(){
  if(changed.some(p=>p.personalityRevision?.status==='待审核')&&!window.confirm('所选商品已有待审人格变更。继续后将替换待审版本，线上版本保持不变。是否继续？'))return;
  const next=syncAvatarPersonality(store,user,avatarId,soul,changed.map(p=>p.id),base.version);
  if(next===store){setFailed(true);return}
  if(await commit(next,changed.length?tr('人格已保存，所选商品变更已提交审核'):tr('人格已保存'))){onSaved(next);onClose()}
 }
 return <div className="overlay" onClick={onClose}><div ref={ref} className="modal training-modal" role="dialog" aria-modal="true" aria-label="确认人格变更" onClick={e=>e.stopPropagation()}>
 <div className="modal-head"><h2>确认人格变更</h2><button onClick={onClose} aria-label="关闭">×</button></div>
 <p>保存后分身人格立即更新。所选已发布商品的人格变更将提交师生商品审核。</p>
 <p className="muted">审核通过前，商品继续使用原人格。未勾选商品和已送审版本保持不变。</p>
 <h3>{formatMessage('personalityPublished',{count:products.length})}</h3>
 {products.length?<><button disabled={!products.some(needsReview)} onClick={()=>setIds(ids.length===products.filter(needsReview).length?[]:products.filter(needsReview).map(p=>p.id))}>{ids.length===products.filter(needsReview).length?'取消全选':'选择需变更商品'}</button>
 <div className="personality-sync-list">{products.map(p=><label key={p.id}>
  <input type="checkbox" disabled={!needsReview(p)} checked={ids.includes(p.id)}
   onChange={e=>setIds(old=>e.target.checked?[...old,p.id]:old.filter(id=>id!==p.id))}/>
  <span>{p.name}<small>{productPersonality(store,user.id,p).version}
   {p.personalityRevision?formatMessage('personalityRevision',{status:tr(p.personalityRevision.status)}):!needsReview(p)?' · 已一致':''}
  </small></span>
 </label>)}</div></>:<p className="muted">暂无已发布商品。</p>}
 <p className="muted">{formatMessage('personalitySelected',{count:changed.length})}</p>
 <details className="personality-preview"><summary>查看本次人格配置</summary><PersonalitySummary personality={candidate}/></details>
 {products.some(p=>p.personalityRevision?.status==='待审核')&&<p className="muted">已有待审变更可在下方人格审核记录中撤回。再次提交会替换对应的待审版本。</p>}
 {risk&&<p role="alert">人格内容触发平台安全规则，请修改后保存。</p>}
 {failed&&<p role="alert">未保存，请检查安全规则及最新商品状态。</p>}
 <div className="modal-actions"><button onClick={onClose}>返回修改</button><button className="primary" disabled={risk||!avatarChanged&&!changed.length} onClick={save}>{changed.length?'保存并提交商品审核':'确认保存人格'}</button></div>
 </div></div>;
}
export function PersonalityHistory({store,user,avatarId,commit,onRestored,onLoadDraft,dirty}:{store:Store;user:User;avatarId:number;commit:(s:Store,label:string)=>boolean;onRestored:(s:Store)=>void;onLoadDraft:(p:AvatarPersonality)=>void;dirty:boolean}){
 const language=useLanguage();
 const date=(value:string)=>new Date(value).toLocaleString(language==='en'?'en-US':'zh-CN');
 const changes=(store.personalityChanges||[]).filter(c=>c.ownerId===user.id&&c.avatarId===avatarId);
 const revisions=(store.personal[user.id]?.trainingProducts||[]).filter(p=>p.avatarId===avatarId&&p.personalityRevision);
 const history=(store.personal[user.id]?.trainingProducts||[]).filter(p=>p.avatarId===avatarId&&p.personalityRevisionHistory?.length);
 const reviews=(store.personalityReviews||[]).filter(r=>r.ownerId===user.id&&r.avatarId===avatarId);
 if(!changes.length&&!reviews.length&&!revisions.length&&!history.length)return null;
 return <details className="personality-preview"><summary>人格同步与复核记录</summary>
 {revisions.map(p=>{
  const revision=p.personalityRevision!;
  return <div key={p.id}>
   <p>{p.name} · {formatMessage('personalityChange',{status:tr(revision.status)})}</p>
   {revision.note&&<p>{revision.note}</p>}
   {revision.status==='待审核'&&<button onClick={()=>{
    if(window.confirm('撤回此商品的人格变更？'))commit(withdrawProductPersonality(store,user,p.id,revision.submittedAt),tr('已撤回人格变更'));
   }}>撤回变更</button>}
  </div>;
 })}
 {history.map(p=><details key={p.id}>
  <summary>{p.name} · 人格审核历史</summary>
  {p.personalityRevisionHistory!.map((r,i)=><div key={r.reviewedAt+':'+i}>
   <p>{tr(r.status)} · {date(r.reviewedAt)}{r.note?' · '+r.note:''}</p>
   <details><summary>查看当时配置</summary><PersonalitySummary personality={r.candidate}/></details>
  </div>)}
 </details>)}
 {changes.map(c=>{
  const issue=c.rolledBackAt?undefined:personalityRollbackIssue(store,user,c.id);
  return <div key={c.id}>
   <p>{date(c.time)} · {c.before.version} → {c.after.version} · {formatMessage('personalityServices',{count:c.products.length})}{c.rolledBackAt?' · 已回退':''}</p>
   {!c.rolledBackAt&&<>
    <button disabled={!!issue} onClick={()=>{
     const prompt=dirty?tr('当前未保存的人格修改将被替换。回退此版本及本次同步的服务人格？'):tr('回退此版本及本次同步的服务人格？');
     if(!window.confirm(prompt))return;
     const next=rollbackAvatarPersonality(store,user,c.id);
     if(commit(next,tr('人格版本已回退')))onRestored(next);
    }}>回退此版本</button>
    {issue&&<small className="muted"> {tr(issue)}</small>}
   </>}
  </div>;
 })}
 {reviews.map(r=><div key={r.id}>
  <p>旧版人格复核 · {tr(r.status)} · {date(r.createdAt)}{r.reviewNote?' · '+r.reviewNote:''}</p>
  {r.status==='待处理'&&<p className="muted">旧版申请可撤回，随后在商品流程重新提交。</p>}
  <details><summary>查看提交内容</summary><PersonalitySummary personality={r.candidate}/></details>
  <div className="actions">
   <button onClick={()=>{
    if(dirty&&!window.confirm('载入提交内容将替换当前未保存的人格修改，是否继续？'))return;
    const {identity,values,style,boundaries}=r.candidate;
    onLoadDraft({identity,values,style,boundaries});
   }}>载入编辑</button>
   {r.status==='待处理'&&<button onClick={()=>{
    if(window.confirm('撤回此复核申请？已发布服务保持原版本。'))commit(cancelPersonalityReview(store,user,r.id),tr('已撤回复核申请'));
   }}>撤回复核</button>}
  </div>
 </div>)}
 <p className="muted">分身或关联服务已发生后续变更时，旧版本无法直接回退。</p></details>;
}
