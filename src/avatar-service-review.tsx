import {marketEnabled} from './service-market-route';
import {marketWorkspace} from './market-workspace-data';
import {asProduct,publishOffer} from './upstream-publication';
import {ProductPages,useProductPage} from './product-pages';
import {useEffect,useRef,useState} from 'react';
import type {Avatar,Store,User} from './identity';
import {skillsFor} from './student-skills';
import {isInstructionSkill} from './grsai-skill-text';
import {avatarBlocked} from './avatar-moderation';
import {productsFor,saveTrainingProduct,changeTrainingProduct,updatePublishedKnowledgeGrants,trainingDraftSaveIssue,trainingPublishIssue,trainingRemovalIssue} from './training-commerce';
import type {TrainingProduct,TrainingProductInput} from './training-commerce';
import {ServicePolicyFields,blankPolicy} from './service-policy-fields';
import {ProductKnowledgePicker,confirmPublicKnowledgeRelease} from './product-knowledge-picker';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {pointRateLabel} from './model-point-pricing';
import {hasPricedModels} from './model-point-pricing';
import {enabledServiceCategories,validTokenRate,usesModelRates,validMarkupMultiplier} from './service-policy';
import './avatar-service-review.css';

export function avatarServices(store:Store,user:User,id:number){
 if(marketEnabled){
  const key=store.personal[user.id]?.avatars?.find(a=>a.id===id)?.school?.avatarId;
  const catalog=marketWorkspace(store)?.state;
  return key&&catalog?.actor?.sub===user.id?(catalog.mine??[]).filter(p=>p.audience==='public'&&p.avatarId===key).map(asProduct):[];
 }
 return productsFor(store,user).filter(p=>p.avatarId===id&&p.policy?.courseId===undefined);
}
type ServiceProps={onSubmit?:(a:Avatar,productId?:string)=>void;store:Store;user:User;avatar:Avatar;onClose:()=>void;onConfigure:()=>void;commit:(s:Store,label:string)=>boolean};

export function AvatarServiceWorkspace(props:ServiceProps){
 const {store,user,avatar,onClose,onConfigure,commit}=props;
 const products=avatarServices(store,user,avatar.id);
 const [query,setQuery]=useState(''),[status,setStatus]=useState('全部'),[page,setPage]=useState(1);
 const {page:meta,pending,failed}=useProductPage(store,marketEnabled?undefined:{kind:'avatar',avatarId:avatar.id,page,query,status});
 const [editor,setEditor]=useState<string|null>(null);
 const [knowledgeProduct,setKnowledgeProduct]=useState<TrainingProduct|null>(null);
 if(failed)return <p role="alert">目录读取失败，请重试。</p>;
 if(!marketEnabled&&editor===null&&!pending&&!products.length&&!query&&status==='全部'&&page===1)
  return <AvatarServiceReview {...props}/>;
 if(editor!==null)return <AvatarServiceReview {...props} productId={editor==='new'?undefined:editor} onBack={products.length?()=>setEditor(null):undefined}/>;
 return <><AvatarServiceList {...props} products={products} onEdit={id=>marketEnabled?props.onSubmit?.(avatar,id==='new'?undefined:id):setEditor(id)} onKnowledge={setKnowledgeProduct} page={page} total={meta?.total} onPage={setPage}
  query={query} setQuery={v=>{setQuery(v);setPage(1)}} status={status} setStatus={v=>{setStatus(v);setPage(1)}}/>{knowledgeProduct&&<PublishedKnowledgeEditor key={knowledgeProduct.id+':'+knowledgeProduct.updatedAt} store={store} user={user} product={knowledgeProduct} commit={commit} onClose={()=>setKnowledgeProduct(null)}/>}</>;
}

function AvatarServiceList({store,user,avatar,onClose,commit,products,onEdit,onKnowledge,page,total,onPage,query,setQuery,status,setStatus}:ServiceProps&{
 page:number;total?:number;onPage:(page:number)=>void;query:string;setQuery:(v:string)=>void;status:string;setStatus:(v:string)=>void;products:TrainingProduct[];onKnowledge:(p:TrainingProduct)=>void;onEdit:(id:string)=>void}){
 const dialog=useDialogKeyboard(true,onClose),[error,setError]=useState('');
 const shown=products.filter(p=>(status==='全部'||p.status===status)&&[p.name,p.description,p.policy?.category||''].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 function act(p:TrainingProduct,action:'withdraw'|'unpublish'|'remove'){
  const reason=action==='withdraw'?'撤回后可编辑并重新提交。':action==='unpublish'?'下架后将停止新的服务调用，历史记录保留。':'删除后无法恢复。';
  if(!window.confirm(reason+' 确定继续？'))return;
  if(marketEnabled){
   const offer=marketWorkspace(store)?.state.mine?.find(r=>r.id===p.id);
   if(!offer||action==='remove'){setError('当前状态无法执行此操作，请刷新后重试。');return}
   void publishOffer(store,user.id,offer,'withdraw').then(()=>setError(''),e=>setError(e instanceof Error?e.message:'服务未更新'));
   return;
  }
  const next=changeTrainingProduct(store,user,p.id,action);
  if(next===store){setError(trainingRemovalIssue(store,user,p.id)||'当前状态无法执行此操作，请刷新后重试。');return}
  if(commit(next,action==='withdraw'?'已撤回至草稿':action==='unpublish'?'服务已下架':'服务已删除'))setError('');
 }
 return <div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}><div ref={dialog} className="modal avatar-review-dialog avatar-service-list" role="dialog" aria-modal="true" aria-label="分身服务与审核">
  <div className="modal-head"><div><h2>服务与审核</h2><p className="muted">关联分身 · {avatar.name}</p></div><button aria-label="关闭服务列表" onClick={onClose}>×</button></div>
  <p className="muted">每项公开服务独立审核。已发布服务可下架，待审核服务可撤回修改。</p>
  {((total??products.length)>4||!!query||status!=='全部')&&<div className="avatar-service-list-filters"><input aria-label="搜索服务" placeholder="搜索服务名称或分类" value={query} onChange={e=>setQuery(e.target.value)}/><select aria-label="筛选服务状态" value={status} onChange={e=>setStatus(e.target.value)}>{['全部','草稿','待审核','审核未通过','已发布','已下架'].map(s=><option key={s}>{s}</option>)}</select></div>}
  <div className="avatar-service-list-items" tabIndex={0} aria-label="分身服务列表">{shown.map(p=>{
   const removal=marketEnabled?'历史服务保留审核记录':trainingRemovalIssue(store,user,p.id),issue=!marketEnabled&&p.status==='已发布'?trainingPublishIssue(store,user,p,true):undefined;
   return <article key={p.id}><div className="avatar-service-list-title"><b>{p.name}</b><span>{issue?'暂停使用':p.status}</span></div>
    <p>{p.description||'暂无服务说明'}</p><small>{p.policy?.category||'未分类'} · {p.policy?pointRateLabel(p.policy):'请更新计费规则'}</small>
    <small className="avatar-service-list-date">{marketEnabled?'挂载版本 · '+marketWorkspace(store)?.state.mine?.find(r=>r.id===p.id)?.mountRevision:'技能 · '+(skillsFor(store,user).find(k=>k.id===p.skillId)?.name||'未配置')}　更新于 {new Date(p.updatedAt).toLocaleString('zh-CN',{hour12:false})}</small>
    {p.reviewNote&&<p className="muted">处理意见 · {p.reviewNote}</p>}{issue&&<p role="alert">{issue}</p>}
    <div className="actions">
     {['草稿','审核未通过','已下架'].includes(p.status)&&<><button onClick={()=>onEdit(p.id)}>编辑</button>{removal?<small>{removal}</small>:<button onClick={()=>act(p,'remove')}>删除</button>}</>}
     {!marketEnabled&&p.status==='已发布'&&<button onClick={()=>onKnowledge(p)}>知识授权</button>}
     {p.status==='待审核'&&<button onClick={()=>act(p,'withdraw')}>撤回审核</button>}
     {p.status==='已发布'&&<button onClick={()=>act(p,'unpublish')}>下架服务</button>}
    </div>
   </article>
  })}{!shown.length&&<p className="muted">{products.length?'没有匹配的服务。':'暂无服务，可创建新服务。'} {(query||status!=='全部')&&<button onClick={()=>{setQuery('');setStatus('全部')}}>清除筛选</button>}</p>}</div>
  {total!==undefined&&<ProductPages page={page} total={total} onPage={onPage}/>}
 {error&&<p role="alert" className="consult-error">{error}</p>}
  <div className="modal-actions"><button onClick={onClose}>关闭</button><button className="primary" disabled={avatarBlocked(store,user.id,avatar.id)} onClick={()=>onEdit('new')}>创建新服务</button></div>
 </div></div>;
}

function PublishedKnowledgeEditor({store,user,product,commit,onClose}:{store:Store;user:User;product:TrainingProduct;commit:(s:Store,label:string)=>boolean;onClose:()=>void}){
 const [grants,setGrants]=useState(product.knowledgeGrants||[]),[error,setError]=useState('');
 const dialog=useDialogKeyboard(true,onClose);
 const save=()=>{
  const next=updatePublishedKnowledgeGrants(store,user,product.id,grants);
  if(next===store){setError('知识库授权未能保存，请检查资料状态及公开内容后重试。');return}
  if(commit(next,'已更新知识授权，服务保持在线'))onClose();
 };
 return <div className="overlay"><div ref={dialog} className="modal avatar-review-dialog avatar-knowledge-grants-dialog" role="dialog" aria-modal="true" aria-label="管理已发布服务的知识授权" onClick={e=>e.stopPropagation()}>
  <div className="modal-head"><div><h2>知识授权</h2><p className="muted">{product.name} · 服务保持在线</p></div><button aria-label="关闭知识授权" onClick={onClose}>×</button></div>
  <p className="muted">授权整个知识库后，当前和之后新增的启用资料都会自动参与访客检索；日常增改无需下架或重新发布。</p>
  <ProductKnowledgePicker store={store} user={user} product={{...product,knowledgeGrants:grants}} onChange={setGrants}/>
  {error&&<p role="alert" className="consult-error">{error}</p>}
  <div className="modal-actions"><button onClick={onClose}>取消</button><button className="primary" onClick={save}>保存授权</button></div>
 </div></div>;
}

function AvatarServiceReview({store,user,avatar,onClose,onConfigure,commit,productId,onBack}:ServiceProps&{productId?:string;onBack?:()=>void}){
 const products=avatarServices(store,user,avatar.id),target=products.find(p=>p.id===productId);
 const available=skillsFor(store,user).filter(k=>k.enabled&&k.avatarIds.includes(avatar.id)&&isInstructionSkill(k));
 const blocked=avatarBlocked(store,user.id,avatar.id);
 const [version]=useState(target?.updatedAt);
 const [draft,setDraft]=useState<TrainingProductInput>(()=>{
  if(target)return {id:target.id,name:target.name,description:target.description,avatarId:avatar.id,skillId:target.skillId,price:target.price,knowledgeGrants:target.knowledgeGrants,consultationEnabled:target.consultationEnabled!==false,policy:{...(target.policy||blankPolicy(store)),courseId:undefined,freeCourseIds:[]}};
  let name=avatar.name;for(let i=1;productsFor(store,user).some(p=>p.name===name);i++)name=avatar.name.slice(0,65)+' 服务 '+i;
  return {name,description:avatar.intro,avatarId:avatar.id,consultationEnabled:true,skillId:available.length===1?available[0].id:'',price:'',policy:{...blankPolicy(store),pricingMode:'markup',multiplier:'1.1',inputRate:'',outputRate:''}};
 });
 const [error,setError]=useState('');
 const errorRef=useRef<HTMLParagraphElement>(null);
 useEffect(()=>{if(error)errorRef.current?.focus()},[error]);
 const [initial]=useState(()=>JSON.stringify(draft));
 const policy=draft.policy||blankPolicy(store);
 const missing=[
  ...(!draft.name.trim()?['服务名称']:[]),
  ...(!draft.description.trim()?['服务说明']:[]),
  ...(!available.some(k=>k.id===draft.skillId)?['关联技能']:[]),
  ...(!enabledServiceCategories(store).includes(policy.category)?['业务分类']:[]),
  ...(usesModelRates(policy)?[...(!hasPricedModels(store)?['平台模型费率']:[]),...(policy.pricingMode==='markup'&&!validMarkupMultiplier(policy.multiplier)?['有效费率倍数']:[])]:
   !validTokenRate(policy.inputRate)||!validTokenRate(policy.outputRate)?['提问和回答费率']:[])
 ];
 const close=()=>{if(JSON.stringify(draft)!==initial&&!window.confirm('放弃尚未保存的服务修改？'))return;(onBack||onClose)()};
 const dialog=useDialogKeyboard(true,close);
 const patch=(value:Partial<TrainingProductInput>)=>{setError('');setDraft(d=>({...d,...value}))};
 function save(submit:boolean,configure=false){
  if(productId&&(!target||target.updatedAt!==version)){setError('服务已在其他页面更新，请返回列表后重新打开。');return}
  const normalizedPolicy={...policy,...(usesModelRates(policy)?{inputRate:'',outputRate:''}:{}),courseId:undefined,freeCourseIds:[]};
  const value={...draft,avatarId:avatar.id,skillId:configure?'':draft.skillId,price:normalizedPolicy.inputRate,policy:normalizedPolicy};
  const issue=trainingDraftSaveIssue(store,user,value);
  if(issue){setError(issue);return}
  if(submit){
   if(missing.length){setError('提交前请完善：'+missing.join('、')+'。');return}
   const publishIssue=trainingPublishIssue(store,user,{...value,id:value.id||'preview',status:'草稿',updatedAt:new Date().toISOString()});
   if(publishIssue){setError(publishIssue);return}
   if(!confirmPublicKnowledgeRelease(value))return;
  }
  const saved=saveTrainingProduct(store,user,value,true);
  if(saved===store){setError('草稿保存失败，请检查服务配置。');return}
  const product=productsFor(saved,user).find(p=>value.id?p.id===value.id:!productsFor(store,user).some(old=>old.id===p.id));
  const next=submit&&product?changeTrainingProduct(saved,user,product.id,'submit'):saved;
  if(submit&&(!product||next===saved)){setError('提交失败，请检查服务配置后重试。');return}
  if(commit(next,submit?'已提交审核，审核通过后发布至资源广场':'服务草稿已保存')){
   if(configure)onConfigure();else onClose();
  }
 }
 return <div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget)close()}}>
  <div ref={dialog} className="modal avatar-review-dialog avatar-service-editor" role="dialog" aria-modal="true" aria-label={target?'编辑智能服务':'提交智能服务审核'}>
   <div className="modal-head"><div><h2>{target?'编辑智能服务':'提交智能服务审核'}</h2><p className="muted">关联分身 · {avatar.name}</p></div><button type="button" aria-label="关闭审核窗口" onClick={close}>×</button></div>
   <form noValidate onSubmit={e=>{e.preventDefault();save(true)}}>
    <div className="avatar-service-editor-body">
     <div className="service-editor-intro"><strong>将分身发布为资源广场商品</strong><p>技能决定分身能完成的任务，知识资料可选。配置计费后提交审核，通过后才会出现在资源广场。</p></div>
     {target?.status==='审核未通过'&&<p className="notice">上次审核未通过 · {target.reviewNote||'请检查服务配置后重新提交。'}</p>}
     <div className="service-editor-columns">
      <div className="service-editor-column">
       <section className="service-editor-section"><h3><span>01</span> 服务内容</h3><p className="service-editor-hint">告诉使用者这个服务能做什么，并选择已挂载的技能。</p>
        <label className="field">服务名称<input aria-label="服务名称" data-dialog-initial-focus maxLength={80} value={draft.name} onChange={e=>patch({name:e.target.value})}/></label>
        <label className="field">关联技能<select aria-label="关联技能" aria-describedby="service-skill-help" value={draft.skillId} onChange={e=>patch({skillId:e.target.value})}><option value="">选择已挂载的指令技能</option>{available.map(k=><option key={k.id} value={k.id}>{k.name}</option>)}</select><small id="service-skill-help">技能提供执行任务的指令，例如分析案例或生成练习。</small></label>
        {!available.length&&<div className="service-editor-warning"><p>当前分身尚未挂载可用的指令技能。保存草稿后可配置技能，再从「服务与审核」继续编辑。</p><button type="button" disabled={blocked} onClick={()=>save(false,true)}>保存草稿并配置技能</button></div>}
        <label className="field">服务与交付说明<textarea aria-label="服务与交付说明" aria-describedby="service-description-help" maxLength={1000} rows={5} value={draft.description} onChange={e=>patch({description:e.target.value})} placeholder="说明适用场景、需要提供的内容及预期结果"/><small id="service-description-help">会展示在资源广场，最多 1000 字。</small></label>
       </section>
       <div className="service-editor-knowledge"><ProductKnowledgePicker store={store} user={user} product={draft} onChange={knowledgeGrants=>patch({knowledgeGrants})}/></div>
      </div>
      <div className="service-editor-column">
       <section className="service-editor-section"><h3><span>02</span> 发布与计费</h3><p className="service-editor-hint">分类帮助用户在资源广场查找服务，费率决定每轮对话的积分消耗。</p>
        <ServicePolicyFields store={store} user={user} value={draft.policy||blankPolicy(store)} publicOnly friendlyPricing onChange={policy=>patch({policy:{...policy,courseId:undefined,freeCourseIds:[]}})}/>
        <label className="source"><input type="checkbox" checked={draft.consultationEnabled===true} onChange={e=>patch({consultationEnabled:e.target.checked})}/><span>开放服务咨询<br/><small>其他用户可在资源广场和分享页提交联系方式及咨询需求，记录进入线索管理。</small></span></label>
       </section>
      </div>
     </div>
    </div>
    {error&&<p ref={errorRef} tabIndex={-1} role="alert" className="consult-error service-editor-error">{error}</p>}
    {blocked?<p className="service-editor-readiness" role="alert">该分身已被限制对外发布。</p>:<p className="service-editor-readiness" aria-live="polite">{missing.length?'提交前待完善 · '+missing.join('、'):'基础信息已填写，可提交审核。'}</p>}
    <div className="modal-actions"><button type="button" onClick={close}>{onBack?'返回服务列表':'取消'}</button><button type="button" disabled={blocked} onClick={()=>save(false)}>保存草稿</button><button type="submit" className="primary" disabled={blocked||!available.length}>提交审核</button></div>
   </form>
  </div>
 </div>;
}
