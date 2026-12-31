import {serviceConsultationOpen} from './service-consultation-default.ts';
import {useState,type RefObject} from 'react';
import {BookOpen,ChevronDown,ClipboardCheck,FileText,ScanEye,X} from 'lucide-react';
import {learningModes,type Store,type User} from './identity';
import type {TrainingProduct} from './training-commerce';
import {pointRateLabel} from './model-point-pricing';
import {productKnowledgeOptions,productKnowledgeBaseOptions,productMountedKnowledge} from './product-knowledge';
import {courseAssistantSettings,courseAssistantGuidance} from './training-commerce';
import {PersonalitySummary} from './product-personality-preview';
import {productPersonality} from './avatar-personality';
import {ProductFeedbackAdmin} from './product-feedback-ui';
import {skillsFor} from './student-skills';
import {ModelTestResponse} from './model-test-response';
import {skillAssetContent} from './skill-asset-storage';
import {skillReferenceLabel} from './skill-reference-label';
import {KnowledgeDocumentButton} from './knowledge-document-preview';
import './service-review-dialog.css';

import {marketWorkspace} from './market-workspace-data';
import {audienceLabel} from './upstream-publication';

function reviewVersionDate(value:string){
 const date=new Date(value);
 return Number.isNaN(date.getTime())?'版本时间未知':new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(date);
}

export function ServiceReviewDialog({store,user,owner,product,setStore,dialogRef,stale,submitting,issue,note,setNote,onClose,onReview,onUnpublish}:{
 store:Store;user:User;owner:User;product:TrainingProduct;setStore:(s:Store)=>void;
 dialogRef:RefObject<HTMLDivElement|null>;stale:boolean;submitting?:boolean;issue?:string;note:string;setNote:(s:string)=>void;
 onClose:()=>void;onReview:(approved:boolean)=>void;onUnpublish:()=>void;
}){
 const [tab,setTab]=useState('服务概览');
 const offer=marketWorkspace(store)?.state.reviews?.find(p=>p.id===product.id);
 const label=offer?.state==='publishing'?'发布中':product.status;
 const pending=label==='待审核';
 const avatar=store.personal[owner.id]?.avatars.find(a=>a.id===product.avatarId);
 const skill=skillsFor(store,owner).find(k=>k.id===product.skillId);
 const grants=product.knowledgeGrants||[];
 const knowledge=grants.length?productKnowledgeOptions(store,owner,product):[];
 const mounted=product.knowledgeMountSnapshot??productMountedKnowledge(store,owner,product);
 const hasKnowledge=!!(grants.length||mounted.length);
 const courseId=product.policy?.courseId;
 const courseSettings=courseId!==undefined?courseAssistantSettings(store,courseId,product):undefined;
 const tabs=offer?['服务概览']:['服务概览','技能指令','人格配置',...(hasKnowledge?['知识资料']:[]),...(courseSettings?['课程设置']:[]),...(!pending?['服务评价']:[])];
 const references=product.skillSnapshot?.packageText?.references||[];
 const renderKnowledgeFile=(g:(typeof grants)[number])=>{
  if(g.entryId==='*'){
   const base=productKnowledgeBaseOptions(store,owner,product).find(item=>item.id===g.baseId);
   return <div className="review-knowledge-file" key={g.baseId+':*'}><span className="review-knowledge-file-icon"><BookOpen size={20}/></span><div className="review-knowledge-file-copy"><b>{base?.name||'知识库不可用'}</b><div className="review-knowledge-meta"><span className={'review-knowledge-status'+(base&&base.kind!=='不可用于公开服务'?'':' invalid')}>{base&&base.kind!=='不可用于公开服务'?'整库自动同步':'知识库不可用'}</span><span>当前及后续新增启用资料会参与检索</span></div></div></div>;
  }
  const current=knowledge.find(o=>o.baseId===g.baseId&&o.entryId===g.entryId),valid=!!current&&(!g.publicReleaseConfirmedAt||current.updatedAt===g.updatedAt);
  return <div className="review-knowledge-file" key={g.baseId+':'+g.entryId}>
   <span className="review-knowledge-file-icon"><FileText size={20}/></span>
   <div className="review-knowledge-file-copy"><b>{current?.entry.title||'资料不可用'}</b>
    <div className="review-knowledge-meta"><span className={valid?'review-knowledge-status':'review-knowledge-status invalid'}>{valid?(g.publicReleaseConfirmedAt?'申请公开':'已授权'):'版本已失效'}</span>
     {valid&&<span>{g.publicReleaseConfirmedAt?'公开授权版本 · '+reviewVersionDate(g.updatedAt):'跟随知识库当前版本'}</span>}</div>
   </div>
   {valid&&current&&<div className="review-knowledge-action"><KnowledgeDocumentButton store={store} entry={current.entry} label="查看授权文本"/></div>}
  </div>;
 };
 return <div className="overlay service-review-overlay" onClick={onClose}>
  <div ref={dialogRef} className="service-review-dialog" role="dialog" aria-modal="true" aria-label={pending?'服务审核':'服务详情'} onClick={e=>e.stopPropagation()}>
   <header className="service-review-dialog-head"><span className="service-review-dialog-icon"><ClipboardCheck size={22}/></span>
    <div className="service-review-heading-copy"><small>{pending?'服务审核':'服务详情'}</small><h2>{product.name}</h2></div>
    <span className={'service-review-badge '+(pending?'pending':product.status==='已发布'?'published':'inactive')}>{label}</span>
    <button type="button" className="service-review-dialog-close" aria-label="关闭审核" onClick={onClose}><X size={19}/></button>
   </header>
   <div className="service-review-dialog-body">
    <main className="service-review-dialog-main">
     <div className="service-review-dialog-tabs" aria-label="审核内容">{tabs.map(t=><button type="button" key={t} aria-pressed={tab===t} className={tab===t?'active':''} onClick={()=>setTab(t)}>{t}</button>)}</div>
     <div className="service-review-dialog-content">
      {tab==='服务概览'&&<><h4>服务介绍</h4><p className="service-review-description">{product.description||'暂无介绍'}</p>
       <h4>关联配置</h4><dl className="service-review-facts">{[
        ['服务作者',owner.name],['业务分类',product.policy?.category||'未配置'],
        ['关联分身',offer?.avatarName||avatar?.name||'已失效'],[offer?'挂载资源':'关联技能',offer?offer.resources?.join('、')||'无':product.skillSnapshot?.name||skill?.name||'已失效'],
        ['发布范围',offer?audienceLabel[offer.audience]+(offer.courseId?' · '+offer.courseId:'')+(offer.allowOpen?' · 允许开放平台调用':''):product.policy?.courseId===undefined?'公开服务':'课程专属'],
        ['服务咨询',serviceConsultationOpen(product)?'开放':'关闭'],
        ['计费方式',offer&&product.policy?offer.model+' · '+pointRateLabel(product.policy):product.policy?pointRateLabel(product.policy):product.price+' 积分（旧版）'],
        ['最近更新',new Date(product.updatedAt).toLocaleString('zh-CN',{hour12:false})]
       ].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
       {!offer&&<><h4 className="service-review-capability-title">本服务关联能力</h4>
       <div className="service-review-capabilities">
        <button type="button" onClick={()=>setTab('技能指令')}><b>技能指令</b><span>{product.skillSnapshot?.name||skill?.name||'关联失效'} · {references.length} 份参考文件</span></button>
        <button type="button" onClick={()=>setTab('人格配置')}><b>人格配置</b><span>{product.personality?'已固定审核版本':'使用当前分身配置'}</span></button>
        {hasKnowledge?<button type="button" onClick={()=>setTab('知识资料')}><b>知识资料</b><span>{mounted.length} 个挂载知识库 · {grants.length} 项授权</span></button>:<div><b>知识资料</b><span>未挂载、未授权</span></div>}
        {courseSettings&&<button type="button" onClick={()=>setTab('课程设置')}><b>课程设置</b><span>欢迎语与学习场景</span></button>}
       </div></>}
       {!offer&&!!(avatar?.mcpTools?.length||avatar?.childAgentIds?.length)&&<p className="service-review-scope-note">分身另有 {avatar?.mcpTools?.length||0} 项 MCP 工具、{avatar?.childAgentIds?.length||0} 个子分身配置。当前服务未发布这些能力。</p>}
       {product.reviewNote&&<><h4>最近处理意见</h4><p>{product.reviewNote}</p></>}
      </>}
      {tab==='技能指令'&&(product.skillSnapshot?<><h4>{product.skillSnapshot.name}</h4><p className="service-review-muted">版本 {product.skillSnapshot.version}</p><div className="service-review-instruction"><ModelTestResponse text={product.skillSnapshot.packageText?.instruction||product.skillSnapshot.instruction}/></div>
       {references.length>0&&<><h4 className="service-review-capability-title">参考文件 · {references.length} 份</h4>{references.map((f,index)=>{const content=skillAssetContent(f.content);return <details className="service-review-resource" key={f.path}><summary>{skillReferenceLabel(f.path,content,index)}</summary><small>原始文件路径 · {f.path}</small><ModelTestResponse text={content}/></details>})}</>}
      </>:<p>旧版服务尚未固定技能版本，请核对当前关联技能。</p>)}
      {tab==='人格配置'&&<><div className="service-review-section-heading"><h4>人格配置</h4><small>审核版本</small></div><PersonalitySummary personality={productPersonality(store,owner.id,product)}/></>}
      {tab==='知识资料'&&<section className="review-knowledge-section"><div className="review-knowledge-heading"><span className="review-knowledge-heading-icon"><BookOpen size={19}/></span><div><h4>知识资料</h4>
       <p>{product.knowledgeMountSnapshot?'核对提交时挂载的知识库及授权资料。':'旧版服务显示当前挂载信息，授权资料供审核核对。'}</p></div></div>
       <div className="review-knowledge-list">{mounted.map(b=>{const items=grants.filter(g=>g.baseId===b.id);return <details className="service-review-library review-knowledge-library" key={b.id}>
        <summary><span className="review-knowledge-library-icon"><BookOpen size={18}/></span><span className="review-knowledge-library-copy"><b>{b.name}</b><small>知识库 · {items.filter(g=>g.entryId!=='*').length} 项单条授权{items.some(g=>g.entryId==='*')?' · 整库自动同步':''}</small></span><ChevronDown className="review-knowledge-chevron" size={18}/></summary>
        <div className="review-knowledge-files">{items.length?items.map(renderKnowledgeFile):<p className="service-review-scope-note">本次提交未授权资料。</p>}</div>
       </details>})}
       {grants.filter(g=>!mounted.some(b=>b.id===g.baseId)).map(renderKnowledgeFile)}</div>
       {!mounted.length&&!grants.length&&<p className="service-review-scope-note">本次提交没有挂载或授权知识资料。</p>}
       {grants.length>0&&<p className="review-knowledge-footnote"><ScanEye size={15}/> 仅已授权且版本有效的资料可预览并参与服务对话。</p>}
      </section>}
      {tab==='课程设置'&&courseSettings&&courseId!==undefined&&<><h4>课程助教设置</h4><dl className="service-review-facts">
       {[['欢迎语',courseSettings.welcome],['思考模式',courseSettings.thinking?'开启':'关闭'],['联网搜索',courseSettings.search?'允许（受课程策略限制）':'关闭']].map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
       </dl><h4 className="service-review-capability-title">学习场景指导</h4>{learningModes.map(mode=><details className="service-review-resource" key={mode}><summary>{mode}</summary><p>{courseAssistantGuidance(store,courseId,product,mode)}</p></details>)}</>}
      {tab==='服务评价'&&<ProductFeedbackAdmin store={store} user={user} setStore={setStore} ownerId={owner.id} productId={product.id} legacyAgentIds={['personal-'+product.avatarId,'shared-'+owner.id+'-'+product.avatarId]}/>}
     </div>
    </main>
    <div className="service-review-dialog-aside"><h4>{pending?'审核处理':'发布管理'}</h4>
     {stale&&<p className="service-review-warning" role="alert">商品版本已变化，请关闭后重新查看。</p>}
     {pending&&issue&&<p className="service-review-warning" role="alert">{issue}，仅可驳回。</p>}
     {pending?<><p className="service-review-muted">核对服务内容与关联配置后，可直接审核发布。驳回时须填写修改意见。</p>
      <label className="field">审核意见（发布时选填）<textarea maxLength={1000} value={note} onChange={e=>setNote(e.target.value)} placeholder="填写审核意见或需要修改的内容"/></label></>:
      <><p className="service-review-muted">当前状态 · {label}</p>{product.status==='已发布'&&<label className="field">下架原因<textarea maxLength={1000} value={note} onChange={e=>setNote(e.target.value)} placeholder="填写下架原因"/></label>}</>}
    </div>
   </div>
   <footer className="service-review-dialog-footer"><button type="button" onClick={onClose}>{pending?'取消':'关闭'}</button>
    {pending?<><button type="button" disabled={!note.trim()||stale||submitting} onClick={()=>onReview(false)}>驳回</button>
     <button type="button" className="primary" disabled={!!issue||stale||submitting} onClick={()=>onReview(true)}>审核发布</button></>:
     product.status==='已发布'&&<button type="button" disabled={!note.trim()||stale||submitting} onClick={onUnpublish}>下架服务</button>}
   </footer>
  </div>
 </div>;
}
