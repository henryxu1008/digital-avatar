import {useEffect,useRef,useState} from 'react';
import {Bot,BookOpen,Layers,MessageSquare,Plus} from 'lucide-react';
import type {Store,User} from './identity';
import type {DiscoverAgent} from './agent-directory';
import {saveOfficialAvatar,platformSkillOptions} from './platform-agents';
import type {PlatformAgentInput} from './platform-agents';
import {removePlatformService,unpublishPlatformService} from './platform-services';
import {enabledServiceCategories,validTokenRate} from './service-policy';
import {modelDestination,configuredModel,modelConnection,requestModelConnection,isLocalConnection} from './model-connection';
import {hasPricedModels} from './model-point-pricing';
import {defaultSoul,personalitySnapshot} from './avatar-personality';
import {officialKnowledgeIssue,officialKnowledgeMatch,testOfficialKnowledge} from './official-knowledge';
import {officialAvatarUnavailableReason} from './official-avatar-readiness';
import {validModelPointRates} from './model-point-pricing';
import {officialSystemInstruction,officialReferenceContext} from './official-system';
import {contentBlocked} from './content-safety';
import {ManagementPagination,managementPageSlice} from './management-pagination';
import {canManageAdminPage} from './admin-roles';
import {persistEditorStore} from './local-persistence';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {ProductFeedbackAdmin} from './product-feedback-ui';
import './official-management.css';
import {useManagementLeaveGuard} from './use-management-leave-guard';
import type {ManagementLeaveGuard} from './use-management-leave-guard';

type Product=NonNullable<Store['platformServices']>[number];
type Draft={id?:string;agent:PlatformAgentInput;description:string;category:string;inputRate:string;outputRate:string;pricingMode:'model'|'product'};
const tabs=['基本信息','人格工程','能力配置','对话测试','发布设置'] as const;
const tabDescriptions=['名称、用途与任务指引','身份、风格与行为边界','模型、知识库与技能','验证当前配置的回答','分类与积分费率'];
export function OfficialAvatarPanel({store,user,agents,setStore,notify,leaveGuard}:{store:Store;user:User;agents:DiscoverAgent[];setStore:(s:Store)=>void;notify:(m:string)=>void;leaveGuard?:ManagementLeaveGuard}){
 const [draft,setDraft]=useState<Draft|null>(null),[tab,setTab]=useState(0),[query,setQuery]=useState(''),[status,setStatus]=useState('全部'),[error,setError]=useState(''),[question,setQuestion]=useState(''),[key,setKey]=useState(''),[consent,setConsent]=useState(false),[answer,setAnswer]=useState(''),[busy,setBusy]=useState(false);
 const items=store.platformServices||[],categories=enabledServiceCategories(store);
 const original=useRef(''),request=useRef<AbortController|null>(null);
 const bodyRef=useRef<HTMLDivElement>(null),errorRef=useRef<HTMLParagraphElement>(null);
 useEffect(()=>{if(bodyRef.current)bodyRef.current.scrollTop=0},[tab]);
 useEffect(()=>{if(error&&errorRef.current){errorRef.current.focus();errorRef.current.scrollIntoView({block:'nearest'})}},[error,tab]);
 const [imageBusy,setImageBusy]=useState(false);
 const [page,setPage]=useState(0);
 const [knowledgeQuery,setKnowledgeQuery]=useState(''),[skillQuery,setSkillQuery]=useState('');
 useManagementLeaveGuard(!!draft&&(JSON.stringify(draft)!==original.current||busy||imageBusy),leaveGuard,{busy:busy||imageBusy,notify,stop:imageBusy?undefined:()=>request.current?.abort('cancelled')});
 useEffect(()=>()=>request.current?.abort(),[]);
 const open=(p?:Product)=>{
  const a=p&&store.platformAgents?.find(x=>x.id===p.agentId),legacy=p&&agents.find(x=>x.id===p.agentId);
  const value:Draft={id:p?.id,agent:a?{...a,personality:a.personality||personalitySnapshot(defaultSoul),knowledgeIds:a.knowledgeIds||[]}:{name:legacy?.name||'',intro:legacy?.intro||'',prompt:'',modelId:0,knowledge:'',skillIds:[],knowledgeIds:[],welcome:legacy?.welcome||'',personality:personalitySnapshot(defaultSoul),image:legacy?.image},description:p?.description||'',category:p?.category||categories[0]||'',inputRate:p?.inputRate||'',outputRate:p?.outputRate||'',pricingMode:p?.pricingMode||(hasPricedModels(store)?'model':'product')};
  original.current=JSON.stringify(value);setDraft(value);
  setTab(0);setError('');setAnswer('');setQuestion('');setKey('');setConsent(false);setKnowledgeQuery('');setSkillQuery('');
 };
 const close=()=>{if(busy||imageBusy)return;if(draft&&JSON.stringify(draft)!==original.current&&!window.confirm('关闭配置并放弃未保存的修改？'))return;setDraft(null);setKey('')};
 const changeTab=(index:number)=>{
  if(tab===3&&index!==3){setKey('');setConsent(false)}
  setTab(index);setError('');
 };
 const dialog=useDialogKeyboard(!!draft,close);
 const patch=(v:Partial<Draft>)=>{setError('');setDraft(d=>d?{...d,...v}:d)};
 const agent=(v:Partial<PlatformAgentInput>)=>{setError('');setAnswer('');setConsent(false);if(v.modelId!==undefined)setKey('');setDraft(d=>d?{...d,agent:{...d.agent,...v}}:d)};
 const commit=(next:Store,message:string)=>{
  if(next===store){setError('操作未完成，请检查必填信息、模型、开放范围、分类和费率。');notify('操作未完成，请检查配置和权限');return false}
  try{persistEditorStore(next,store);setStore(next);notify(message);return true}catch(e){setError(e instanceof Error?e.message:'保存失败');notify('保存失败');return false}
 };
 const save=(publish:boolean)=>{
  if(!draft||busy||imageBusy)return;
  const reject=(index:number,message:string)=>{changeTab(index);setError(message)};
  if(!draft.agent.name.trim()){reject(0,'请填写分身名称。');return}
  if(items.some(p=>p.id!==draft.id&&p.name.trim().toLocaleLowerCase()===draft.agent.name.trim().toLocaleLowerCase())){reject(0,'已有同名官方分身，请使用其他名称。');return}
  if(publish&&(!draft.agent.intro.trim()||!draft.agent.prompt.trim())){reject(0,'请填写用途说明和任务指引。');return}
  if(Object.values(draft.agent.personality||defaultSoul).some(v=>typeof v==='string'&&!v.trim())){reject(1,'请填写完整的人格设定。');return}
  const selectedModel=store.models.find(m=>m.id===draft.agent.modelId&&m.enabled&&configuredModel(m));
  if((publish||draft.agent.modelId)&&!selectedModel){reject(2,'请选择已启用且完成接入配置的对话模型。');return}
  if(officialKnowledgeIssue(store,draft.agent.knowledgeIds||[],publish)){reject(2,'关联知识库已失效或不可公开，请取消关联并选择可用知识库。');return}
  if(draft.agent.skillIds.some(id=>!platformSkillOptions(store).some(k=>k.id===id))){reject(2,'关联技能已失效，请取消关联并重新选择。');return}
  if(publish&&(!categories.includes(draft.category)||draft.pricingMode==='model'&&!validModelPointRates(selectedModel?.pointRates)||draft.pricingMode==='product'&&(!validTokenRate(draft.inputRate)||!validTokenRate(draft.outputRate)))){reject(4,'请选择启用的分类并配置有效费率。使用模型费率时需为所选模型定价。');return}
  if(!publish&&(draft.category&&!categories.includes(draft.category)||draft.pricingMode==='product'&&(!!draft.inputRate&&!validTokenRate(draft.inputRate)||!!draft.outputRate&&!validTokenRate(draft.outputRate)))){reject(4,'请检查分类和费率。费率须大于 0，最多 4 位整数和 4 位小数。');return}
  if(publish&&contentBlocked(store,[draft.agent.name,draft.agent.intro,draft.agent.prompt,draft.agent.welcome,...Object.values(draft.agent.personality||defaultSoul)].join(' '),'公开发布')){reject(0,'配置未通过公开内容安全规则，请检查名称、用途、任务指引及人格设定。');return}
  if(!publish&&items.some(p=>p.id===draft.id&&p.published)&&!window.confirm('保存草稿将下架当前公开版本，继续？'))return;
  const next=saveOfficialAvatar(store,user,agents,{id:draft.id,agentId:'',name:draft.agent.name,description:draft.agent.intro,category:draft.category,inputRate:draft.inputRate,outputRate:draft.outputRate,pricingMode:draft.pricingMode},{...draft.agent,personality:personalitySnapshot(draft.agent.personality||defaultSoul)},publish);
  if(commit(next,publish?'官方分身已发布':'官方分身草稿已保存')){setDraft(null);setKey('')}
 };
 const test=async()=>{
  if(!draft||request.current)return;const a=draft.agent,m=store.models.find(x=>x.id===a.modelId&&x.enabled&&configuredModel(x)),c=m&&modelConnection(m);
  if(!m||!c||!question.trim()||!isLocalConnection(c)&&(!key.trim()||!consent)){setError('请选择已配置模型，填写问题；云端测试还需密钥及发送授权。');return}
  if(contentBlocked(store,question,'对话输入')){setError('测试问题未通过内容安全规则。');return}
  const controller=new AbortController();request.current=controller;
  const timer=window.setTimeout(()=>controller.abort('timeout'),60000);
  setBusy(true);setError('');setAnswer('');
  try{const hits=canManageAdminPage(store,user,'知识库治理')?testOfficialKnowledge(store,user,a.knowledgeIds||[],question):officialKnowledgeMatch(store,a.knowledgeIds||[],question);const system=officialSystemInstruction(store,a,a.intro,question,officialReferenceContext(hits[0],a.knowledge));
   const result=await requestModelConnection(c,m.name,key.trim(),[{role:'system',content:system},{role:'user',content:question}],controller.signal,true);
   if(controller.signal.aborted)return;
   if(contentBlocked(store,result.text,'对话输出')){setError('模型回复未通过内容安全规则。');return}
   setAnswer(result.text+(hits.length?'\n\n参考来源：'+hits.map(h=>h.label).join('；'):''));
  }catch(e){setError(controller.signal.aborted?(controller.signal.reason==='timeout'?'已停止等待，请检查服务状态后重试。':'已停止等待，服务商可能已处理请求。'):e instanceof Error?e.message:'模型调用失败')}finally{window.clearTimeout(timer);request.current=null;setBusy(false);setKey('');setConsent(false)}
 };
 const listingStatus=(p:Product)=>!p.published?'草稿或已下架':officialAvatarUnavailableReason(store,p)?'待修复':'已发布';
 const filtered=items.filter(p=>(status==='全部'||listingStatus(p)===status)&&[p.name,p.description,p.category].join(' ').toLowerCase().includes(query.toLowerCase().trim()));
 const unchanged=!!draft&&JSON.stringify(draft)===original.current;
 const loadImage=async(file?:File)=>{
  if(!file)return;
  if(!['image/png','image/jpeg','image/webp'].includes(file.type)||!file.size||file.size>512000){setError('请选择 500 KB 内的 PNG、JPG 或 WebP 图片。');return}
  setImageBusy(true);setError('');
  try{
   const bitmap=await createImageBitmap(file);if(!bitmap.width||!bitmap.height){bitmap.close();throw new Error('图片尺寸无效。')}bitmap.close();
   const image=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(new Error('图片读取失败。'));reader.readAsDataURL(file)});
   agent({image});
  }catch(e){setError(e instanceof Error?e.message:'图片无法读取。')}finally{setImageBusy(false)}
 };
 const a=draft?.agent,model=store.models.find(m=>m.id===a?.modelId&&m.enabled&&configuredModel(m)),connection=model&&modelConnection(model);
 return <section className="official-panel">
  <div className="official-toolbar"><div><h2>官方智能分身</h2><p>配置人格、知识与技能，完成测试后发布到资源广场。</p></div><button className="primary" onClick={()=>open()}><Plus size={16}/> 创建官方分身</button></div>
  <div className="official-filters"><input aria-label="搜索官方分身" placeholder="搜索名称、用途或分类" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/><select aria-label="分身状态" value={status} onChange={e=>{setStatus(e.target.value);setPage(0)}}>{['全部','已发布','待修复','草稿或已下架'].map(x=><option key={x}>{x}</option>)}</select><small>共 {filtered.length} 个</small></div>
  <div className="official-grid">{managementPageSlice(filtered,page).map(p=>{const a=store.platformAgents?.find(x=>x.id===p.agentId);return <article className="official-card" key={p.id}>
   <div className="official-card-top"><span className="official-icon">{a?.image?<img className="official-avatar-image" src={a.image} alt=""/>:<Bot size={22}/>}</span><span className={'official-status '+(listingStatus(p)==='已发布'?'live':listingStatus(p)==='待修复'?'warning':'')}>{listingStatus(p)}</span></div>
   <h3>{p.name}</h3><p>{p.description||'尚未填写用途说明'}</p><div className="official-meta"><span><BookOpen size={15}/> {a?.knowledgeIds?.length||0} 个知识库</span><span><Layers size={15}/> {a?.skillIds.length||0} 项技能</span></div>{p.published&&officialAvatarUnavailableReason(store,p)&&<p className="official-error" role="status">广场暂不可见 · {officialAvatarUnavailableReason(store,p)}</p>}
   <div className="official-actions"><button onClick={()=>open(p)}>编辑分身</button>{p.published?<button onClick={()=>{if(window.confirm('下架后将停止新的资源广场会话，确认下架？'))commit(unpublishPlatformService(store,user,p.id),'已下架')}}>下架</button>:(store.serviceUsage||[]).some(x=>x.ownerId==='platform'&&x.productId===p.id)?<small>已有使用记录</small>:<button onClick={()=>{if(window.confirm('删除此未使用的分身商品？'))commit(removePlatformService(store,user,p.id),'已删除')}}>删除</button>}</div>
   <details><summary>发布详情与评价</summary><p>{p.category||'未分类'} · {p.pricingMode==='model'?'模型费率':'输入 '+p.inputRate+' / 输出 '+p.outputRate+' 积分 / 1000 Token'}</p><ProductFeedbackAdmin store={store} user={user} setStore={setStore} ownerId="platform" productId={p.id} legacyAgentIds={[p.agentId]}/></details>
  </article>})}</div>
  <ManagementPagination page={page} total={filtered.length} onChange={setPage}/>
  {!filtered.length&&<div className="official-empty"><Bot size={28}/><b>{items.length?'没有匹配的分身':'还没有官方分身'}</b><span>{items.length?'调整搜索条件后重试。':'创建分身并配置能力，发布后师生和访客即可使用。'}</span></div>}
  {draft&&a&&<div className="overlay" onClick={close}><div ref={dialog} className="modal official-dialog" role="dialog" aria-modal="true" aria-label="官方智能分身配置" onClick={e=>e.stopPropagation()}>
   <div className="official-dialog-head"><div><h2>{draft.id?'编辑官方分身':'创建官方分身'}</h2><p>配置分身能力并发布到资源广场</p></div><button className="official-close" aria-label="关闭" onClick={close} disabled={busy||imageBusy}>×</button></div>
   <div className="official-dialog-layout">
   <nav className="official-tabs" aria-label="分身配置分区">{tabs.map((t,i)=><button key={t} type="button" aria-label={t} disabled={busy||imageBusy} aria-pressed={tab===i} className={tab===i?'active':''} onClick={()=>changeTab(i)}><span className="official-step" aria-hidden="true">{String(i+1).padStart(2,'0')}</span><span><b>{t}</b><small>{tabDescriptions[i]}</small></span></button>)}</nav>
   <div className="official-dialog-body" ref={bodyRef}>
   <div className="official-section-head"><h3>{tabs[tab]}</h3><p>{tabDescriptions[tab]}</p></div>
   {error&&<p ref={errorRef} tabIndex={-1} role="alert" className="official-error">{error}</p>}
   {tab===0&&<><div className="official-basic-grid"><div><label className="field">分身名称<input aria-required="true" maxLength={80} placeholder="例如：公共经济学学习助手" value={a.name} onChange={e=>agent({name:e.target.value})}/></label>
    <label className="field">用途说明<textarea aria-required="true" maxLength={500} placeholder="简要说明服务对象和主要用途" value={a.intro} onChange={e=>agent({intro:e.target.value})}/></label></div>
    <div className="official-image-field"><span>分身头像</span><div className="official-image-preview">{a.image?<img src={a.image} alt="分身头像预览"/>:<Bot size={28}/>}</div><label className="official-upload">上传头像<input type="file" accept="image/png,image/jpeg,image/webp" disabled={imageBusy||busy} onChange={e=>{const f=e.target.files?.[0];e.target.value='';void loadImage(f)}}/></label>{a.image&&<button type="button" disabled={imageBusy||busy} onClick={()=>agent({image:undefined})}>移除头像</button>}<small>PNG、JPG、WebP，最大 500 KB</small>{imageBusy&&<p role="status">正在读取图片…</p>}</div></div>
    <label className="field">任务指引<textarea aria-required="true" maxLength={12000} placeholder="说明分身的任务、处理步骤和输出要求" value={a.prompt} onChange={e=>agent({prompt:e.target.value})}/></label>
    <label className="field">开场白<input maxLength={500} placeholder="用户进入对话时看到的问候语" value={a.welcome} onChange={e=>agent({welcome:e.target.value})}/></label></>}
   {tab===1&&<><div className="official-personality-grid">{(['identity','values','style','boundaries'] as const).map((k,i)=><label className="field" key={k}>{['身份设定','价值观','沟通风格','行为边界'][i]}<textarea maxLength={1000} value={(a.personality||defaultSoul)[k]} onChange={e=>agent({personality:{...personalitySnapshot(a.personality||defaultSoul),[k]:e.target.value}})}/></label>)}</div><p className="official-note">人格设定会用于后续对话，平台安全规则始终有效。</p></>}
   {tab===2&&<><label className="field">对话模型<select aria-required="true" value={a.modelId||''} onChange={e=>agent({modelId:Number(e.target.value)})}><option value="">选择已配置模型</option>{!!a.modelId&&!store.models.some(m=>m.id===a.modelId&&m.enabled&&configuredModel(m))&&<option value={a.modelId} disabled>原模型已失效</option>}{store.models.filter(m=>m.enabled&&configuredModel(m)).map(m=><option key={m.id} value={m.id}>{m.provider} · {m.name}</option>)}</select></label>
    {!store.models.some(m=>m.enabled&&configuredModel(m))&&<p className="official-note" role="status">暂无可用模型，请先在管理端的模型管理中完成接入并启用。</p>}
    <h3>官方知识库 · 已选 {a.knowledgeIds?.length||0} / 30</h3>
    <p className="muted">发布时只能使用启用的公开知识库。搜索不会取消已选项。</p>
    <input type="search" aria-label="搜索官方知识库" placeholder="搜索知识库名称" value={knowledgeQuery} onChange={e=>setKnowledgeQuery(e.target.value)}/>
    <div className="official-checks">{(store.officialKnowledge||[]).filter(k=>k.enabled&&(k.visibility==='公开使用'||canManageAdminPage(store,user,'知识库治理'))||a.knowledgeIds?.includes(k.id)).filter(k=>a.knowledgeIds?.includes(k.id)||k.name.toLowerCase().includes(knowledgeQuery.trim().toLowerCase())).map(k=><label key={k.id}>
     <input type="checkbox" checked={a.knowledgeIds?.includes(k.id)||false} disabled={!a.knowledgeIds?.includes(k.id)&&(!k.enabled||k.visibility!=='公开使用'||(a.knowledgeIds?.length||0)>=30)} onChange={e=>agent({knowledgeIds:e.target.checked?[...a.knowledgeIds||[],k.id]:(a.knowledgeIds||[]).filter(id=>id!==k.id)})}/>
     {k.visibility==='内部使用'&&!canManageAdminPage(store,user,'知识库治理')?'内部知识库（无权限，请取消关联）':k.name+' · '+k.visibility}{!k.enabled?'（已停用）':k.visibility!=='公开使用'?'（不可发布）':''}
    </label>)}{(a.knowledgeIds||[]).filter(id=>!store.officialKnowledge?.some(k=>k.id===id)).map(id=><label key={id}><input type="checkbox" checked onChange={()=>agent({knowledgeIds:(a.knowledgeIds||[]).filter(x=>x!==id)})}/>已删除的知识库 · 取消关联</label>)}</div>
    {!(store.officialKnowledge||[]).some(k=>k.enabled&&(k.visibility==='公开使用'||canManageAdminPage(store,user,'知识库治理'))&&k.name.toLowerCase().includes(knowledgeQuery.trim().toLowerCase()))&&!a.knowledgeIds?.length&&<p className="muted">{knowledgeQuery?'没有匹配的知识库。':'暂无可用官方知识库。'}</p>}
    <h3>官方技能 · 已选 {a.skillIds.length}</h3>
    <input type="search" aria-label="搜索官方技能" placeholder="搜索技能名称或用途" value={skillQuery} onChange={e=>setSkillQuery(e.target.value)}/>
    <div className="official-checks">{platformSkillOptions(store).filter(k=>a.skillIds.includes(k.id)||(k.name+' '+k.description).toLowerCase().includes(skillQuery.trim().toLowerCase())).map(k=><label key={k.id}><input type="checkbox" checked={a.skillIds.includes(k.id)} onChange={e=>agent({skillIds:e.target.checked?[...a.skillIds,k.id]:a.skillIds.filter(id=>id!==k.id)})}/>{k.name}</label>)}
    {a.skillIds.filter(id=>!platformSkillOptions(store).some(k=>k.id===id)).map(id=><label key={id}><input type="checkbox" checked onChange={()=>agent({skillIds:a.skillIds.filter(x=>x!==id)})}/>失效技能 · 取消关联</label>)}</div>
    {!platformSkillOptions(store).some(k=>(k.name+' '+k.description).toLowerCase().includes(skillQuery.trim().toLowerCase()))&&!a.skillIds.length&&<p className="muted">{skillQuery?'没有匹配的技能。':'暂无启用的官方技能。'}</p>}</>}
   {tab===3&&<><p className="muted">测试将使用当前未保存的配置。云端调用可能产生服务商费用，临时密钥不会保存。</p><label className="field">测试问题<textarea disabled={busy} value={question} maxLength={2000} onChange={e=>{setQuestion(e.target.value);setConsent(false);setAnswer('');setError('')}}/></label>
    {connection&&<p className="muted">请求地址 · {modelDestination(connection,model?.name||'')}</p>}{!connection&&<p className="muted">请先在能力配置中选择已接入的模型。</p>}{connection&&!isLocalConnection(connection)&&<><label className="field">临时 API Key<input type="password" autoComplete="off" disabled={busy} value={key} onChange={e=>{setKey(e.target.value);setConsent(false)}}/></label><label><input type="checkbox" disabled={busy} checked={consent} onChange={e=>setConsent(e.target.checked)}/> 同意将问题、人格、技能及命中的知识资料发送至所选模型服务</label></>}
    <div className="official-actions"><button className="primary" disabled={busy||!question.trim()||!connection||!isLocalConnection(connection)&&(!key.trim()||!consent)} onClick={()=>void test()}><MessageSquare size={16}/> {busy?'测试中…':'运行对话测试'}</button>{busy&&<button onClick={()=>request.current?.abort('cancelled')}>停止等待</button>}</div>{answer&&<pre className="official-answer">{answer}</pre>}</>}
   {tab===4&&<><label className="field">广场分类<select value={draft.category} onChange={e=>patch({category:e.target.value})}><option value="">选择分类</option>{!!draft.category&&!categories.includes(draft.category)&&<option value={draft.category} disabled>原分类已停用</option>}{categories.map(c=><option key={c}>{c}</option>)}</select></label>
    <label className="field">计费方式<select value={draft.pricingMode} onChange={e=>patch({pricingMode:e.target.value as Draft['pricingMode']})}><option value="product">分身商品单独定价</option><option value="model" disabled={!hasPricedModels(store)}>使用模型积分费率</option></select></label>
    {draft.pricingMode==='product'&&(['inputRate','outputRate'] as const).map((k,i)=><label className="field" key={k}>{i?'输出':'输入'}费率（积分 / 1000 Token）<input inputMode="decimal" value={draft[k]} onChange={e=>patch({[k]:e.target.value})}/></label>)}
    {draft.pricingMode==='product'&&<p className="official-note">输入与输出费率均须大于 0，最多 4 位整数和 4 位小数。</p>}
    {draft.pricingMode==='model'&&<p className="official-note">{validModelPointRates(model?.pointRates)?'当前模型费率：输入 '+model?.pointRates?.inputRate+' / 输出 '+model?.pointRates?.outputRate+' 积分 / 1000 Token':'当前模型尚未配置有效积分费率，请在模型管理中设置或选择单独定价。'}</p>}
    <p className="muted">每轮按实际输入和输出 Token 结算。发布后资源广场可见，历史账单保留。</p></>}
   </div>
   </div>
   <div className="official-dialog-foot"><span className="official-foot-status">{draft.id?(unchanged?'配置已保存':'有未保存的修改'):'新建配置'}</span><button disabled={busy||imageBusy} onClick={close}>取消</button>{items.some(p=>p.id===draft.id&&p.published)?<button className="primary" disabled={busy||imageBusy||unchanged} onClick={()=>save(true)}>保存并更新</button>:<><button disabled={busy||imageBusy||!!draft.id&&unchanged} onClick={()=>save(false)}>保存草稿</button><button className="primary" disabled={busy||imageBusy} onClick={()=>save(true)}>保存并发布</button></>}</div>
  </div></div>}
 </section>
}
