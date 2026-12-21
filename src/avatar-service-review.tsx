import {useEffect,useRef,useState} from 'react';
import type {Avatar,Store,User} from './identity';
import {skillsFor} from './student-skills';
import {isInstructionSkill} from './grsai-skill-text';
import {avatarBlocked} from './avatar-moderation';
import {productsFor,saveTrainingProduct,changeTrainingProduct,trainingDraftSaveIssue,trainingPublishIssue,trainingRemovalIssue} from './training-commerce';
import type {TrainingProduct,TrainingProductInput} from './training-commerce';
import {ServicePolicyFields,blankPolicy} from './service-policy-fields';
import {ProductKnowledgePicker} from './product-knowledge-picker';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {pointRateLabel} from './model-point-pricing';
import './avatar-service-review.css';

export function avatarServices(store:Store,user:User,id:number){
 return productsFor(store,user).filter(p=>p.avatarId===id&&p.policy?.courseId===undefined);
}
type ServiceProps={store:Store;user:User;avatar:Avatar;onClose:()=>void;onConfigure:()=>void;commit:(s:Store,label:string)=>boolean};

export function AvatarServiceWorkspace(props:ServiceProps){
 const {store,user,avatar,onClose,onConfigure,commit}=props;
 const products=avatarServices(store,user,avatar.id);
 const [editor,setEditor]=useState<string|null>(()=>products.length?null:'new');
 if(editor!==null)return <AvatarServiceReview {...props} productId={editor==='new'?undefined:editor} onBack={products.length?()=>setEditor(null):undefined}/>;
 return <AvatarServiceList {...props} products={products} onEdit={setEditor}/>;
}

function AvatarServiceList({store,user,avatar,onClose,commit,products,onEdit}:ServiceProps&{products:TrainingProduct[];onEdit:(id:string)=>void}){
 const dialog=useDialogKeyboard(true,onClose),[error,setError]=useState('');
 const [query,setQuery]=useState(''),[status,setStatus]=useState('全部');
 const shown=products.filter(p=>(status==='全部'||p.status===status)&&[p.name,p.description,p.policy?.category||''].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 function act(p:TrainingProduct,action:'withdraw'|'unpublish'|'remove'){
  const reason=action==='withdraw'?'撤回后可编辑并重新提交。':action==='unpublish'?'下架后将停止新的服务调用，历史记录保留。':'删除后无法恢复。';
  if(!window.confirm(reason+' 确定继续？'))return;
  const next=changeTrainingProduct(store,user,p.id,action);
  if(next===store){setError(trainingRemovalIssue(store,user,p.id)||'当前状态无法执行此操作，请刷新后重试。');return}
  if(commit(next,action==='withdraw'?'已撤回至草稿':action==='unpublish'?'服务已下架':'服务已删除'))setError('');
 }
 return <div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}><div ref={dialog} className="modal avatar-review-dialog avatar-service-list" role="dialog" aria-modal="true" aria-label="分身服务与审核">
  <div className="modal-head"><div><h2>服务与审核</h2><p className="muted">关联分身 · {avatar.name}</p></div><button aria-label="关闭服务列表" onClick={onClose}>×</button></div>
  <p className="muted">每项公开服务独立审核。已发布服务可下架，待审核服务可撤回修改。</p>
  {products.length>4&&<div className="avatar-service-list-filters"><input aria-label="搜索服务" placeholder="搜索服务名称或分类" value={query} onChange={e=>setQuery(e.target.value)}/><select aria-label="筛选服务状态" value={status} onChange={e=>setStatus(e.target.value)}>{['全部','草稿','待审核','审核未通过','已发布','已下架'].map(s=><option key={s}>{s}</option>)}</select></div>}
  <div className="avatar-service-list-items">{shown.map(p=>{
   const removal=trainingRemovalIssue(store,user,p.id),issue=p.status==='已发布'?trainingPublishIssue(store,user,p,true):undefined;
   return <article key={p.id}><div className="avatar-service-list-title"><b>{p.name}</b><span>{issue?'暂停使用':p.status}</span></div>
    <p>{p.description||'暂无服务说明'}</p><small>{p.policy?.category||'未分类'} · {p.policy?pointRateLabel(p.policy):'请更新计费规则'}</small>
    <small className="avatar-service-list-date">技能 · {skillsFor(store,user).find(k=>k.id===p.skillId)?.name||'未配置'}　更新于 {new Date(p.updatedAt).toLocaleString('zh-CN',{hour12:false})}</small>
    {p.reviewNote&&<p className="muted">处理意见 · {p.reviewNote}</p>}{issue&&<p role="alert">{issue}</p>}
    <div className="actions">
     {['草稿','审核未通过','已下架'].includes(p.status)&&<><button onClick={()=>onEdit(p.id)}>编辑</button>{removal?<small>{removal}</small>:<button onClick={()=>act(p,'remove')}>删除</button>}</>}
     {p.status==='待审核'&&<button onClick={()=>act(p,'withdraw')}>撤回审核</button>}
     {p.status==='已发布'&&<button onClick={()=>act(p,'unpublish')}>下架服务</button>}
    </div>
   </article>
  })}{!shown.length&&<p className="muted">{products.length?'没有匹配的服务。':'暂无服务，可创建新服务。'} {(query||status!=='全部')&&<button onClick={()=>{setQuery('');setStatus('全部')}}>清除筛选</button>}</p>}</div>
  {error&&<p role="alert" className="consult-error">{error}</p>}
  <div className="modal-actions"><button onClick={onClose}>关闭</button><button className="primary" disabled={avatarBlocked(store,user.id,avatar.id)} onClick={()=>onEdit('new')}>创建新服务</button></div>
 </div></div>;
}

function AvatarServiceReview({store,user,avatar,onClose,onConfigure,commit,productId,onBack}:ServiceProps&{productId?:string;onBack?:()=>void}){
 const products=avatarServices(store,user,avatar.id),target=products.find(p=>p.id===productId);
 const available=skillsFor(store,user).filter(k=>k.enabled&&k.avatarIds.includes(avatar.id)&&isInstructionSkill(k));
 const blocked=avatarBlocked(store,user.id,avatar.id);
 const [version]=useState(target?.updatedAt);
 const [draft,setDraft]=useState<TrainingProductInput>(()=>{
  if(target)return {id:target.id,name:target.name,description:target.description,avatarId:avatar.id,skillId:target.skillId,price:target.price,knowledgeGrants:target.knowledgeGrants,policy:{...(target.policy||blankPolicy(store)),courseId:undefined,freeCourseIds:[]}};
  let name=avatar.name;for(let i=1;productsFor(store,user).some(p=>p.name===name);i++)name=avatar.name.slice(0,65)+' 服务 '+i;
  return {name,description:avatar.intro,avatarId:avatar.id,skillId:available.length===1?available[0].id:'',price:'',policy:blankPolicy(store)};
 });
 const [error,setError]=useState('');
 const errorRef=useRef<HTMLParagraphElement>(null);
 useEffect(()=>{if(error)errorRef.current?.focus()},[error]);
 const [initial]=useState(()=>JSON.stringify(draft));
 const close=()=>{if(JSON.stringify(draft)!==initial&&!window.confirm('放弃尚未保存的服务修改？'))return;(onBack||onClose)()};
 const dialog=useDialogKeyboard(true,close);
 const patch=(value:Partial<TrainingProductInput>)=>{setError('');setDraft(d=>({...d,...value}))};
 function save(submit:boolean){
  if(productId&&(!target||target.updatedAt!==version)){setError('服务已在其他页面更新，请返回列表后重新打开。');return}
  const value={...draft,avatarId:avatar.id,price:draft.policy?.inputRate||'',policy:{...(draft.policy||blankPolicy(store)),courseId:undefined,freeCourseIds:[]}};
  const issue=trainingDraftSaveIssue(store,user,value);
  if(issue){setError(issue);return}
  if(submit){
   const publishIssue=trainingPublishIssue(store,user,{...value,id:value.id||'preview',status:'草稿',updatedAt:new Date().toISOString()});
   if(publishIssue){setError(publishIssue);return}
  }
  const saved=saveTrainingProduct(store,user,value,true);
  if(saved===store){setError('草稿保存失败，请检查服务配置。');return}
  const product=productsFor(saved,user).find(p=>value.id?p.id===value.id:!productsFor(store,user).some(old=>old.id===p.id));
  const next=submit&&product?changeTrainingProduct(saved,user,product.id,'submit'):saved;
  if(submit&&(!product||next===saved)){setError('提交失败，请检查服务配置后重试。');return}
  if(commit(next,submit?'已提交审核，审核通过后发布至资源广场':'服务草稿已保存'))onClose();
 }
 return <div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget)close()}}>
  <div ref={dialog} className="modal avatar-review-dialog" role="dialog" aria-modal="true" aria-label="提交智能服务审核">
   <div className="modal-head"><div><h2>{target?'编辑智能服务':'提交智能服务审核'}</h2><p className="muted">关联分身 · {avatar.name}</p></div><button aria-label="关闭审核窗口" onClick={close}>×</button></div>
    <form onSubmit={e=>{e.preventDefault();save(true)}}>
     {target?.status==='审核未通过'&&<p className="notice">上次审核未通过 · {target.reviewNote||'请检查服务配置后重新提交。'}</p>}
     <p className="muted">将分身封装为公开智能服务。请选择技能、计费规则和可授权资料，管理员审核通过后发布。</p>
     <label className="field">服务名称<input data-dialog-initial-focus maxLength={80} value={draft.name} onChange={e=>patch({name:e.target.value})}/></label>
     <label className="field">关联技能<select value={draft.skillId} onChange={e=>patch({skillId:e.target.value})}><option value="">选择已挂载的指令技能</option>{available.map(k=><option key={k.id} value={k.id}>{k.name}</option>)}</select></label>
     {!available.length&&<div className="notice"><p>请先在分身配置中挂载可用的指令技能。</p><button type="button" onClick={()=>{if(JSON.stringify(draft)!==initial&&!window.confirm('放弃尚未保存的服务修改并前往配置？'))return;onConfigure()}}>前往配置</button></div>}
     <ServicePolicyFields store={store} user={user} value={draft.policy||blankPolicy(store)} publicOnly onChange={policy=>patch({policy:{...policy,courseId:undefined,freeCourseIds:[]}})}/>
     <ProductKnowledgePicker store={store} user={user} product={draft} onChange={knowledgeGrants=>patch({knowledgeGrants})}/>
     <label className="field">服务与交付说明<textarea maxLength={1000} value={draft.description} onChange={e=>patch({description:e.target.value})} placeholder="说明服务用途、输入要求和预期成果"/></label>
     {blocked&&<p role="alert">该分身已被限制对外发布。</p>}
     {error&&<p ref={errorRef} tabIndex={-1} role="alert" className="consult-error">{error}</p>}
     <div className="modal-actions"><button type="button" onClick={close}>{onBack?'返回服务列表':'取消'}</button><button type="button" disabled={blocked} onClick={()=>save(false)}>保存草稿</button><button type="submit" className="primary" disabled={blocked||!available.length}>提交审核</button></div>
    </form>
  </div>
 </div>;
}
