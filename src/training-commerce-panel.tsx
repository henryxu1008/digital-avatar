import {useSchoolCases,useAppealOrigins} from './school-cases';
import {marketEnabled} from './service-market-route';
import {marketWorkspace} from './market-workspace-data';
import {asProduct,avatarKey,modelKey,offerDraft,offerIssue,publishOffer,type OfferDraft} from './upstream-publication';
import {useProductPage,ProductPages} from './product-pages';
import {serviceConsultationOpen} from './service-consultation-default.ts';
import {ServiceReviewsDialog} from './service-reviews-dialog';
import {Layers3} from 'lucide-react';
import './service-detail-dialog.css';
import {revokeProductShare} from './service-sharing-client';
import {isInstructionSkill} from './grsai-skill-text';
import {pointRateLabel} from './model-point-pricing';
import {ProductKnowledgePicker,ProductKnowledgeSummary,confirmPublicKnowledgeRelease} from './product-knowledge-picker';
import {ProductPersonalityPreview,PersonalitySummary} from './product-personality-preview';
import {productPersonality} from './avatar-personality';
import {AssistantFields,PublishedAssistantEditor} from './course-assistant-settings';

import {CourseServicePreview} from './course-service-preview';
import {ServicePolicyFields,blankPolicy} from './service-policy-fields';
import {useRef,useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import {useDialogKeyboard} from './use-dialog-keyboard';
import type {Store,User} from './identity';
import {skillsFor} from './student-skills';
import {courseAssistantSettings,productsFor,saveTrainingProduct,changeTrainingProduct,validCapability,trainingPublishIssue,trainingRemovalIssue,trainingDraftSaveIssue} from './training-commerce';
import type {TrainingProductInput,TrainingProduct} from './training-commerce';
import {productKnowledgeIssue} from './product-knowledge';
import {activeUser,courseIds} from './identity';
import {avatarBlocked} from './avatar-moderation';
import {submitFeedback,feedbackFor} from './feedback-cases';
type Props={store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;notify:(s:string)=>void;page:string;navigate:(p:string)=>void;initialAvatarKey?:string;initialEditId?:string;initialCourseId?:number;initialDetail?:string;initialStatus?:string};
const blank=():TrainingProductInput=>({name:'',description:'',avatarId:0,skillId:'',price:'',policy:blankPolicy()});
const date=(v:string)=>new Date(v).toLocaleString('zh-CN',{hour12:false});
function HistoricalProductAppeal({store,user,setStore,notify,productId,version,submit}:{submit?:(content:string)=>Promise<boolean>;store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;notify:(m:string)=>void;productId:string;version:string}){
 const [text,setText]=useState(''),[open,setOpen]=useState(false);
 const existing=feedbackFor(store,user).find(c=>c.productId===productId&&c.productVersion===version);
 if(existing)return <p className="muted">历史申诉 · {existing.status}{existing.reply?' · '+existing.reply:''}</p>;
 if(!open)return <button type="button" onClick={()=>setOpen(true)}>申诉该次审核</button>;
 return <form onSubmit={async e=>{e.preventDefault();if(submit){if(await submit(text)){setOpen(false);setText('');notify('历史申诉已提交')}return}const next=submitFeedback(store,user,{id:crypto.randomUUID(),kind:'申诉',subject:'历史服务审核申诉',content:text,productId,productVersion:version});if(next===store){notify('申诉未提交，请检查内容');return}setStore(next);setOpen(false);setText('');notify('历史申诉已提交')}}><label className="field">申诉说明<textarea required maxLength={2000} value={text} onChange={e=>setText(e.target.value)}/></label><button disabled={!text.trim()}>提交申诉</button><button type="button" onClick={()=>{if(text.trim()&&!window.confirm('放弃申诉说明？'))return;setOpen(false);setText('')}}>取消</button></form>;
}
export function TrainingCommerce({store,user,setStore,notify,page,navigate,initialCourseId,initialAvatarKey,initialEditId,initialDetail,initialStatus}:Props){
 const state=marketWorkspace(store)?.state;
 const mine=state?.actor?.sub===user.id?state.mine??[]:[];
 const original=initialEditId?mine.find(p=>p.id===initialEditId&&p.audience==='public'):undefined;
 const offer=(p:TrainingProduct)=>mine.find(x=>x.id===p.id);
 const products=marketEnabled?mine.map(asProduct):productsFor(store,user),avatars=store.personal[user.id]?.avatars||[],skills=skillsFor(store,user);
 const [query,setQuery]=useState(''),[filter,setFilter]=useState(initialStatus||'全部'),[draft,setDraft]=useState<OfferDraft|null>(()=>marketEnabled&&initialAvatarKey&&initialCourseId===undefined?
  initialEditId?original?{...offerDraft(original),publication:'public',avatarKey:initialAvatarKey}:null:
  {...blank(),publication:'public',avatarKey:initialAvatarKey,policy:{...blankPolicy(store),pricingMode:'product'}}:null),[detail,setDetail]=useState(initialDetail||''),[confirm,setConfirm]=useState(''),[assistantId,setAssistantId]=useState('');
 const [appealOpen,setAppealOpen]=useState(false),[appealText,setAppealText]=useState('');
 const [number,setNumber]=useState(1);
 const {page:meta,failed}=useProductPage(store,marketEnabled?undefined:{kind:'owner',page:number,status:filter,query,courseId:initialCourseId,id:detail||draft?.id});
 const [reviewProduct,setReviewProduct]=useState('');
 const draftStart=useRef(JSON.stringify(draft));
 const [saving,setSaving]=useState(false);
 const openDraft=(value:OfferDraft)=>{const normalized={...value,consultationEnabled:value.consultationEnabled??true,policy:value.policy||blankPolicy(store)};draftStart.current=JSON.stringify(normalized);setDraft(normalized)};
 const closeDraft=()=>{if(draft&&JSON.stringify(draft)!==draftStart.current&&!window.confirm('放弃尚未保存的服务修改？'))return;setDraft(null)};
 const productPage=page==='技能商品',selected=products.find(x=>x.id===detail);
 const remoteCases=useSchoolCases(store,user,'appeal','',notify);
 const history=useAppealOrigins(store,user,detail);
 const selectedOffer=selected&&offer(selected);
 const appealVersion=selectedOffer?String(selectedOffer.version):selected?.updatedAt;
 const appeal=selected&&feedbackFor(remoteCases.store,user).find(c=>c.productId===selected.id&&c.productVersion===appealVersion);
 const reviewing=useRef<string|undefined>(undefined);
 const submitReview=async(version:string,content:string)=>{
  if(!selected||!content.trim())return false;
  return remoteCases.commit({...remoteCases.store,feedbackCases:[{id:crypto.randomUUID(),ownerId:user.id,kind:'申诉',
   productId:selected.id,productVersion:version,subject:('服务审核申诉 · '+selected.name).slice(0,100),
   status:'待处理',content,createdAt:new Date().toISOString()}]});
 };
 const versions=marketEnabled&&selected?history?.reviews.map(v=>({...selected,updatedAt:v.updatedAt,version:v.version,
  name:v.name,description:v.description,status:'审核未通过' as const,reviewNote:v.reason??undefined,
  price:v.price??'',policy:undefined})):selected?.versions;
 const closeDetail=()=>{if(appealOpen&&appealText.trim()&&!window.confirm('放弃尚未提交的申诉？'))return;setAppealOpen(false);setAppealText('');setDetail('')};
 async function submitAppeal(){if(!selected)return;
  if(marketEnabled){
   if(!appealVersion||reviewing.current!==selected.id+'/'+appealVersion){notify('记录已在其他设备更新，请刷新后核对。');return}
   if(await submitReview(appealVersion,appealText)){setAppealOpen(false);setAppealText('');notify('申诉已提交，处理结果可在反馈与申诉查看')}
   return;
  }
  const next=submitFeedback(store,user,{id:crypto.randomUUID(),kind:'申诉',subject:('服务审核申诉 · '+selected.name).slice(0,100),content:appealText,productId:selected.id,productVersion:selected.updatedAt});if(next===store){notify('申诉未提交，请检查审核记录及内容');return}setStore(next);setAppealOpen(false);setAppealText('');notify('申诉已提交，处理结果可在反馈与申诉查看')}
 const dialogRef=useDialogKeyboard(!!(draft||confirm||selected),()=>{if(draft)closeDraft();else if(confirm)setConfirm('');else closeDetail()});
 const actor=activeUser(store,user.id),courseAuthorized=initialCourseId===undefined||!!actor&&actor.role==='教师端'&&courseIds(store,actor).includes(initialCourseId);
 const scopedProducts=products.filter(x=>initialCourseId===undefined||x.policy?.courseId===initialCourseId);
 const publishedCourseProduct=initialCourseId===undefined?undefined:scopedProducts.find(x=>x.status==='已发布');
 const eligible=marketEnabled?!!state?.avatars?.length&&!!state.models?.length:avatars.some(a=>!avatarBlocked(store,user.id,a.id)&&skills.some(k=>isInstructionSkill(k)&&validCapability(store,user,{avatarId:a.id,skillId:k.id})));
 const commit=(next:Store,msg:string)=>{if(next===store){notify('未保存，请检查权限、关联技能或当前状态');return false}setStore(next);notify(msg);return true};
 const patch=(d:Partial<OfferDraft>)=>setDraft(v=>v?{...v,...d}:v);
 const knowledgePaused=(p:TrainingProduct)=>!marketEnabled&&['已发布','待审核'].includes(p.status)&&!!productKnowledgeIssue(store,user,p);
 const recoverKnowledge=(p:TrainingProduct)=>{
  const action=p.status==='已发布'?'unpublish':'withdraw';
  if(!window.confirm((action==='unpublish'?'下架':'撤回')+'后可重新选择知识资料，确定继续？'))return;
  const next=changeTrainingProduct(store,user,p.id,action);
  if(!commit(next,action==='unpublish'?'服务已下架，可重新配置':'服务已撤回至草稿'))return;
  if(action==='unpublish'&&p.policy?.courseId===undefined)revokeProductShare(user.id,p.id,notify);
  const updated=productsFor(next,user).find(x=>x.id===p.id);if(updated){setDetail('');setFilter('全部');openDraft(updated)}
 };
 async function update(action:'withdraw'|'submit',x?:TrainingProduct,d?:OfferDraft){
  if(saving||!state)return;
  const p=x?offer(x):d?.id?mine.find(r=>r.id===d.id):undefined;
  if((x||d?.id)&&!p){notify('原服务已变化，请核对服务列表。');return}
  if(action==='submit'){
   const value=d??offerDraft(p!);
   const issue=offerIssue(state,value);
   if(issue){notify(issue);return}
   if(!d&&x?.status==='审核未通过'&&!window.confirm('将按当前配置重新提交审核，继续？'))return;
  }
  if(action==='submit'&&d?.publication==='public'&&!window.confirm('确认公开发布申请？审核通过后，访客可使用所选分身及当前全部挂载资料。请先核对公开授权。'))return;
  setSaving(true);
  try{
   await publishOffer(store,user.id,p,action,undefined,d);
   setDraft(null);setFilter('全部');setQuery('');
   notify(action==='submit'?'已提交审核':'服务已下架');
  }catch(e){notify(e instanceof Error?e.message:'请核对服务状态。')}
  finally{setSaving(false)}
 }
 const draftError=draft?marketEnabled?offerIssue(state,draft):trainingDraftSaveIssue(store,user,{...draft,price:draft.policy?draft.policy.inputRate:draft.price}):undefined;
 const editing=mine.find(p=>p.id===draft?.id);
 const scope=draft?.policy?.courseId!==undefined?'仅课程 '+draft.policy.courseId:editing?.audience==='campus'?'仅校内':'公开服务';
 const statusOptions=['草稿','待审核','审核未通过','已发布','已下架'];
 const counts=meta?.counts;
 const statusCount=(status:string)=>counts?counts[status]??0:scopedProducts.filter(x=>x.status===status).length;
 const total=counts?Object.values(counts).reduce((a,b)=>a+b,0):scopedProducts.length;
 const visibleProducts=scopedProducts.filter(x=>(!meta||meta.keys.includes('service:'+user.id+':'+x.id))&&(filter==='全部'||x.status===filter)&&[x.name,x.id,offer(x)?.avatarName||avatars.find(a=>a.id===x.avatarId)?.name].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 return <div className="training-commerce">
 <div className="heading"><div><h1>智能服务</h1><p>{initialCourseId!==undefined?'课程专属服务由本人的分身与已挂载技能提供。':'管理从本人分身提交的智能服务。'}</p></div>{productPage&&initialCourseId!==undefined&&eligible&&courseAuthorized&&!publishedCourseProduct&&<button className="primary" onClick={()=>openDraft({...blank(),policy:{...blankPolicy(store),...(marketEnabled?{pricingMode:'product' as const}:{}),courseId:initialCourseId}})}>＋ 创建课程专属服务</button>}</div>
 {productPage&&publishedCourseProduct&&<p className="notice">本课程已有已发布服务「{publishedCourseProduct.name}」。如需更换，请先下架原服务。</p>}
 {productPage&&!courseAuthorized&&<p role="alert">课程授权已失效，请返回课程列表。</p>}
 {productPage&&initialCourseId!==undefined&&<p className="notice">当前课程 · {store.courses.find(c=>c.id===initialCourseId)?.name||'授权已失效'}。列表仅展示本课程专属服务。</p>}
 <div className="training-boundary">{marketEnabled?'使用正式服务目录和审核结果。课程专属服务仅供授权用户使用。':'教学模拟 · 不提供真实支付。公开服务经管理员审核后进入资源广场；课程专属服务仅供授权学生使用。'}</div>
 {!marketEnabled&&productPage&&initialCourseId===undefined&&!total&&<div className="training-boundary">公开服务从「我的分身」提交审核。 <button onClick={()=>navigate('我的分身')}>前往我的分身</button></div>}
 {!marketEnabled&&productPage&&initialCourseId!==undefined&&!eligible&&<div className="training-boundary">创建服务前，请先创建本人分身，并挂载有效技能。 <button onClick={()=>navigate('我的分身')}>前往我的分身</button> <button onClick={()=>navigate('技能库')}>前往技能库</button></div>}
 <div className="training-metrics">{([['全部商品',total],['草稿',statusCount('草稿')],['已发布',statusCount('已发布')],['待审核',statusCount('待审核')]]).map(([name,value])=><div className="metric" key={name}><span>{name==='全部商品'?'全部服务':name}</span><strong>{value}</strong></div>)}</div>
 <section className="training-table"><div className="course-list-toolbar"><h2>服务列表</h2><div className="course-filters"><select aria-label="筛选状态" value={filter} onChange={e=>{setFilter(e.target.value);setNumber(1)}}><option>全部</option>{statusOptions.map(x=><option key={x}>{x}</option>)}</select><input aria-label="搜索服务" placeholder="搜索服务或分身" value={query} onChange={e=>{setQuery(e.target.value);setNumber(1)}}/></div></div>
 <div className="table-wrap"><table><thead><tr><th>智能服务</th><th>关联分身 / 技能</th><th>计费规则</th><th>状态</th><th>操作</th></tr></thead><tbody>{visibleProducts.map(x=><tr key={x.id}><td><b>{x.name}</b></td><td>{offer(x)?.avatarName||avatars.find(a=>a.id===x.avatarId)?.name||'分身已失效'}<small className="training-sub">{marketEnabled?offer(x)?.resources?.join('、')||'无挂载资源':skills.find(k=>k.id===x.skillId)?.name||'技能已失效'}</small></td><td>{x.policy?x.policy.category+' · '+pointRateLabel(x.policy):'旧版固定价格 · 请编辑'}</td><td><span className="status">{offer(x)?.state==='publishing'?'发布中':knowledgePaused(x)&&x.status==='已发布'?'暂停使用':x.status}</span>{!marketEnabled&&trainingPublishIssue(store,user,x,x.status==='已发布')&&<small className="training-sub">{trainingPublishIssue(store,user,x,x.status==='已发布')}</small>}</td><td><div className="actions">{!marketEnabled&&x.policy?.courseId===undefined&&(x.status==='已发布'||x.status==='已下架'||(store.productFeedback||[]).some(r=>r.ownerId===user.id&&r.productId===x.id))&&<button type="button" onClick={()=>setReviewProduct(x.id)}>查看评价</button>}{(x.status!=='草稿'||!!x.versions?.length)&&<button onClick={()=>setDetail(x.id)}>详情</button>}{!marketEnabled&&x.status==='已发布'&&!knowledgePaused(x)&&x.policy?.courseId!==undefined&&<button onClick={()=>setAssistantId(x.id)}>助教设置</button>}{!marketEnabled&&x.status==='已发布'&&!knowledgePaused(x)&&x.policy?.courseId!==undefined&&<CourseServicePreview setStore={setStore} store={store} user={user} courseId={x.policy.courseId} productId={x.id}/ >}{['草稿','审核未通过','已下架'].includes(x.status)&&<><button onClick={()=>openDraft(marketEnabled?offerDraft(offer(x)!):{...x})}>编辑</button><button className="primary" disabled={!courseAuthorized||saving||!marketEnabled&&!!trainingPublishIssue(store,user,x)} title={marketEnabled?undefined:trainingPublishIssue(store,user,x)} onClick={()=>{if(marketEnabled){void update('submit',x);return}if(x.status==='审核未通过'&&!window.confirm('将按当前配置重新提交审核，继续？'))return;if(!confirmPublicKnowledgeRelease(x))return;commit(changeTrainingProduct(store,user,x.id,'submit'),x.policy?.courseId!==undefined?'课程专属服务已发布':'本地送审记录已保存')}}>{!marketEnabled&&x.policy?.courseId!==undefined?'发布至课程':'提交审核'}</button></>}{knowledgePaused(x)?<button onClick={()=>recoverKnowledge(x)}>{x.status==='已发布'?'下架并修改':'撤回并修改'}</button>:x.status==='待审核'?<button disabled={saving} onClick={()=>{if(marketEnabled){if(window.confirm('撤回后该版本将下架，确认继续？'))void update('withdraw',x);return}if(window.confirm('撤回后将返回草稿，确定撤回？'))commit(changeTrainingProduct(store,user,x.id,'withdraw'),'已撤回至草稿')}}>撤回</button>:x.status==='已发布'?<button disabled={saving} onClick={()=>{if(!window.confirm('下架后将停止新的服务调用，历史记录保留。确定下架？'))return;if(marketEnabled){void update('withdraw',x);return}if(commit(changeTrainingProduct(store,user,x.id,'unpublish'),'服务已下架')&&x.policy?.courseId===undefined)revokeProductShare(user.id,x.id,notify)}}>下架</button>:marketEnabled?null:trainingRemovalIssue(store,user,x.id)?<small className="training-sub">{trainingRemovalIssue(store,user,x.id)}</small>:<button onClick={()=>setConfirm(x.id)}>删除</button>}</div></td></tr>)} </tbody></table>{!visibleProducts.length&&<div className="training-empty"><b>{query||filter!=='全部'?'暂无匹配记录':'暂无智能服务'}</b><p>{query||filter!=='全部'?'请调整筛选条件。':marketEnabled?'暂无提交审核的正式服务。':'先将技能挂载到本人分身，再创建智能服务。'}</p>{(query||filter!=='全部')&&<button onClick={()=>{setQuery('');setFilter('全部')}}>清除筛选</button>}</div>}</div></section>
 {(failed||marketEnabled&&!state)&&<p role="alert">目录读取失败，请重试。</p>}
 {meta&&<ProductPages page={number} total={meta.total} onPage={setNumber}/>}
 {draft&&<div className="overlay" onClick={closeDraft}><div ref={dialogRef} className="modal training-modal" role="dialog" aria-modal="true" aria-label={draft.id?'编辑智能服务':'新建智能服务'} onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>{draft.id?'编辑智能服务':'新建智能服务'}</h2><button onClick={closeDraft} aria-label="关闭">×</button></div><form noValidate onSubmit={e=>{e.preventDefault();if(marketEnabled){void update('submit',undefined,draft);return}if(commit(saveTrainingProduct(store,user,{...draft,price:draft.policy?draft.policy.inputRate:draft.price,assistantSettings:draft.policy?.courseId!==undefined?courseAssistantSettings(store,draft.policy.courseId,draft):undefined},true),'服务草稿已保存')){setDraft(null);setQuery('');setFilter('草稿')}}}>
 <label className="field">服务名称<input required maxLength={80} value={draft.name} onChange={e=>patch({name:e.target.value})}/></label><div className="training-form-grid"><label className="field">关联分身<select aria-label="关联分身" required value={marketEnabled?draft.avatarKey||'':draft.avatarId||''} onChange={e=>{if(marketEnabled){patch({avatarKey:e.target.value,modelKey:''});return}const avatarId=Number(e.target.value);if(draft.knowledgeGrants?.length&&!window.confirm('切换分身将清除当前服务的知识资料授权，继续？'))return;patch({avatarId,skillId:'',knowledgeGrants:[]})}}><option value="">选择本人分身</option>{(marketEnabled?(state?.avatars??[]).map(a=>({id:avatarKey(a),name:a.name+' · 分身 v'+a.avatarRevision+' · 全部挂载 v'+a.mountRevision})):avatars.filter(a=>!avatarBlocked(store,user.id,a.id))).map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label><label className="field">{marketEnabled?'调用模型':'关联技能'}<select aria-label={marketEnabled?'调用模型':'关联技能'} required value={marketEnabled?draft.modelKey||'':draft.skillId} onChange={e=>patch(marketEnabled?{modelKey:e.target.value}:{skillId:e.target.value})}><option value="">{marketEnabled?'选择可用模型':'选择已挂载技能'}</option>{(marketEnabled?(state?.models??[]).map(m=>({id:modelKey(m),name:m.model+' · v'+m.revision})):skills.filter(k=>isInstructionSkill(k)&&validCapability(store,user,{avatarId:draft.avatarId,skillId:k.id}))).map(k=><option key={k.id} value={k.id}>{k.name}</option>)}</select></label></div>{!marketEnabled&&draft.avatarId>0&&<ProductPersonalityPreview setStore={setStore} key={draft.avatarId+':'+draft.skillId} store={store} user={user} product={draft}/>}<ServicePolicyFields store={store} user={user} lockedCourseId={marketEnabled?draft.policy?.courseId:initialCourseId} publicOnly={marketEnabled&&draft.policy?.courseId===undefined&&(draft.publication==='public'||mine.find(p=>p.id===draft.id)?.audience==='public')} friendlyPricing={!marketEnabled&&draft.policy?.courseId===undefined} value={draft.policy||blankPolicy(store)} onChange={policy=>patch({policy,price:policy.inputRate,assistantSettings:policy.courseId!==undefined&&policy.courseId!==draft.policy?.courseId?courseAssistantSettings(store,policy.courseId):draft.assistantSettings})}/> {!marketEnabled&&draft.policy?.courseId===undefined&&<label className="source"><input type="checkbox" checked={draft.consultationEnabled===true} onChange={e=>patch({consultationEnabled:e.target.checked})}/>开放服务咨询（审核发布后在资源广场展示）</label>}{!marketEnabled&&<ProductKnowledgePicker store={store} user={user} product={draft} onChange={knowledgeGrants=>patch({knowledgeGrants})}/>}<label className="field">服务与交付说明<textarea required maxLength={1000} value={draft.description} onChange={e=>patch({description:e.target.value})} placeholder="说明服务内容、任务输入及预期交付成果"/></label>{!marketEnabled&&draft.policy?.courseId!==undefined&&<AssistantFields store={store} courseId={draft.policy.courseId} value={courseAssistantSettings(store,draft.policy.courseId,draft)} onChange={assistantSettings=>patch({assistantSettings})}/> }{!marketEnabled&&draft.avatarId&&!skills.some(k=>isInstructionSkill(k)&&validCapability(store,user,{avatarId:draft.avatarId,skillId:k.id}))&&<p className="muted">该分身暂无可发布的指令技能，请先在技能库创建并挂载。</p>}{draftError&&<p role="alert">{draftError}</p>}<p className="muted">{marketEnabled?scope+(editing?.allowOpen?' · 允许开放平台调用':'')+'。服务会使用所选分身及其全部挂载资料，提交前请核对授权。':draft.policy?.courseId!==undefined?'保存草稿后，返回列表发布至课程。仅授权学生可使用。':'草稿可先填写名称并保存。提交审核前需补齐分身、技能、费率和服务说明。'}</p><div className="modal-actions"><button type="button" onClick={closeDraft}>取消</button><button className="primary" type="submit" disabled={saving||!!draftError||!!draft.id&&JSON.stringify(draft)===draftStart.current}>{marketEnabled?'提交审核':'保存草稿'}</button></div></form></div></div>}
 {assistantId&&products.find(x=>x.id===assistantId)?.policy?.courseId!==undefined&&<PublishedAssistantEditor key={assistantId} store={store} user={user} product={products.find(x=>x.id===assistantId)!} onSave={next=>commit(next,'课程 AI 助教设置已保存')} onClose={()=>setAssistantId('')}/>}
 {confirm&&<div className="overlay" onClick={()=>setConfirm('')}><div ref={dialogRef} className="modal" role="dialog" aria-modal="true" aria-label="删除智能服务" onClick={e=>e.stopPropagation()}><h2>删除智能服务</h2><p>确定删除「{products.find(x=>x.id===confirm)?.name}」？已有使用记录或审核申诉的服务不可删除。</p><div className="modal-actions"><button onClick={()=>setConfirm('')}>取消</button><button onClick={()=>{if(commit(changeTrainingProduct(store,user,confirm,'remove'),'服务已删除'))setConfirm('')}}>确认删除</button></div></div></div>}
 {reviewProduct&&products.find(p=>p.id===reviewProduct)&&<ServiceReviewsDialog store={store} ownerId={user.id} productId={reviewProduct} name={products.find(p=>p.id===reviewProduct)!.name} onClose={()=>setReviewProduct('')}/>}
 {selected&&<div className="overlay" onClick={closeDetail}>
  <div ref={dialogRef} className="modal training-modal service-detail-dialog" role="dialog" aria-modal="true" aria-label="服务详情" onClick={e=>e.stopPropagation()}>
   <header className="service-detail-header">
    <span className="service-detail-icon" aria-hidden="true"><Layers3 size={22}/></span>
    <div><span className="service-detail-kicker">智能服务 · 服务详情</span><h2>{selected.name}</h2></div>
    <button type="button" className="service-detail-close" onClick={closeDetail} aria-label="关闭详情">×</button>
   </header>
   <div className="service-detail-body">
    <div className="service-detail-status"><span className={'service-detail-badge '+(selected.status==='已发布'&&!knowledgePaused(selected)?'is-live':'')}>{offer(selected)?.state==='publishing'?'发布中':knowledgePaused(selected)&&selected.status==='已发布'?'暂停使用':selected.status}</span><span>更新于 {date(selected.updatedAt)}</span></div>
    <section className="service-detail-section"><h3>服务与交付说明</h3><p className="training-description">{selected.description||'暂无服务说明'}</p></section>
    <section className="service-detail-section"><h3>服务配置</h3>
     <div className="service-detail-grid">
      <div><small>关联分身</small><strong>{offer(selected)?.avatarName||avatars.find(a=>a.id===selected.avatarId)?.name||'已失效'}</strong></div>
      <div><small>{marketEnabled?'挂载资源':'关联技能'}</small><strong>{marketEnabled?offer(selected)?.resources?.join('、')||'无':skills.find(k=>k.id===selected.skillId)?.name||'已失效'}</strong></div>
      <div><small>计费规则</small><strong>{selected.policy?pointRateLabel(selected.policy):selected.price+' 积分（旧版）'}</strong></div>
      <div><small>咨询服务</small><strong>{serviceConsultationOpen(selected)?'已开放':'未开放'}</strong></div>
     </div>
    </section>
    {!marketEnabled&&<section className="service-detail-section service-detail-accordions"><h3>授权与版本</h3>
     <ProductKnowledgeSummary store={store} user={user} product={selected}/>
     <details><summary>服务技能版本</summary><div className="service-detail-expanded">{selected.skillSnapshot?<><p>{selected.skillSnapshot.name} · 版本 {selected.skillSnapshot.version}</p><pre>{selected.skillSnapshot.instruction}</pre></>:<p>尚未固定技能版本，提交时将保存当前指令。</p>}</div></details>
     <details><summary>服务人格版本</summary><div className="service-detail-expanded"><PersonalitySummary personality={productPersonality(store,user.id,selected)}/>{!selected.personality&&<p>旧版服务显示当前分身人格，重新提交后固定版本。</p>}</div></details>
     {!!versions?.length&&<details><summary>历史配置 · {versions.length} 份</summary><div className="service-detail-expanded">{versions.map((v,i)=><div className="service-detail-history" key={v.updatedAt+':'+i}><strong>{v.name}</strong><p>{date(v.updatedAt)} · {v.status}</p><p>{v.policy?pointRateLabel(v.policy):v.price+' 积分'}</p>{v.reviewNote&&<p>审核意见 · {v.reviewNote}</p>}{v.status==='审核未通过'&&<HistoricalProductAppeal store={remoteCases.store} user={user} setStore={setStore} notify={notify} productId={selected.id} version={'version' in v?String(v.version):v.updatedAt} submit={'version' in v?content=>submitReview(String(v.version),content):undefined}/>}</div>)}</div></details>}
    </section>}
    {knowledgePaused(selected)&&<div className="product-knowledge-warning"><p>授权资料已变更或不可用，请重新选择后提交发布。</p><button onClick={()=>recoverKnowledge(selected)}>{selected.status==='已发布'?'下架并修改':'撤回并修改'}</button></div>}
    {selected.reviewNote&&<section className="service-detail-section"><h3>最近审核意见</h3><p>{selected.reviewNote}</p></section>}
    {selected.status==='审核未通过'&&(appeal?<p className="muted">审核申诉 · {appeal.status}{appeal.reply?' · '+appeal.reply:''}</p>:appealOpen?<form onSubmit={e=>{e.preventDefault();submitAppeal()}}><label className="field">申诉说明<textarea required maxLength={2000} value={appealText} onChange={e=>setAppealText(e.target.value)}/></label><div className="modal-actions"><button type="button" onClick={()=>{if(!appealText.trim()||window.confirm('放弃申诉说明？')){setAppealOpen(false);setAppealText('')}}}>取消</button><button className="primary" disabled={!appealText.trim()}>提交申诉</button></div></form>:<button type="button" onClick={()=>{reviewing.current=selected.id+'/'+appealVersion;setAppealOpen(true)}}>申诉审核结果</button>)}
   </div>
   <footer className="service-detail-footer"><button type="button" onClick={closeDetail}>关闭</button></footer>
  </div>
 </div>}

 </div>
}
