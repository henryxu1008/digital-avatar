import {marketEnabled} from './service-market-route';
import {useSchoolOfficial} from './school-official-product';
import {serviceProductUsed} from './commerce-index.ts';
import {quoteTokenPoints} from '../shared/token-points.mjs';
import {revokeProductShare} from './service-sharing-client';
import {useEffect,useRef,useState} from 'react';
import {Bot,BookOpen,Layers,MessageSquare,Plus} from 'lucide-react';
import type {Store,User} from './identity';
import type {DiscoverAgent} from './agent-directory';
import {saveOfficialAvatar,platformSkillOptions} from './platform-agents';
import type {PlatformAgentInput} from './platform-agents';
import {removePlatformService,unpublishPlatformService} from './platform-services';
import {enabledServiceCategories,validTokenRate} from './service-policy';
import {ServiceCategorySelect} from './service-category-select';
import {modelDestination,configuredModel,modelConnection,requestModelConnection,isLocalConnection} from './model-connection';
import {hasPricedModels,modelPointRates} from './model-point-pricing';
import {routingFor} from './model-routing';
import {automaticTextModels} from './smart-model-routing';
import {defaultSoul,personalitySnapshot} from './avatar-personality';
import {readOfficialMatches} from './knowledge-reader';
import {officialKnowledgeIssue} from './official-knowledge';
import {officialAvatarUnavailableReason} from './official-avatar-readiness';
import {validModelPointRates} from './model-point-pricing';
import {officialSystemInstruction,officialReferenceContext} from './official-system';
import {contentBlocked} from './content-safety';
import {ManagementPagination,managementPageSlice} from './management-pagination';
import {canManageAdminPage} from './admin-roles';
import {persistEditorStore} from './local-persistence';
import {AvatarEditorFrame,AvatarIdentityFields,AvatarPersonalityFields} from './avatar-editor-fields';
import {OfficialVoiceSelect} from './official-voice-select';
import {OfficialCapabilities} from './official-capabilities-ui';
import {officialMcpIssue,officialAgentLinksIssue} from './official-capabilities';
import {getAdminVoicePresets} from './voice-management';
import {ProductFeedbackAdmin} from './product-feedback-ui';
import './official-management.css';
import {useManagementLeaveGuard} from './use-management-leave-guard';
import type {ManagementLeaveGuard} from './use-management-leave-guard';
import {syncPlatformServices} from './platform-service-sync';
import {serverAvailable,serverChat,serverModel} from './provider-catalog';
import {confirmAction,operationKey,reserveAction} from './school-paid-action';

type Product=NonNullable<Store['platformServices']>[number];
type Draft={id?:string;agent:PlatformAgentInput;description:string;category:string;inputRate:string;outputRate:string;pricingMode:'model'|'product'};
const tabs=['基本信息','人格','能力配置','声音设置','对话测试','发布设置'] as const;
const tabDescriptions=['名称、用途与任务指引','身份、风格与行为边界','模型、知识库、技能与协作能力','选择官方预制音色','验证当前配置的回答','分类与积分费率'];
export function OfficialAvatarPanel({store:base,user,agents,setStore,notify,leaveGuard,onManageMemory}:{store:Store;user:User;agents:DiscoverAgent[];setStore:(s:Store)=>void;notify:(m:string)=>void;leaveGuard?:ManagementLeaveGuard;onManageMemory?:(id:string)=>void}){
 const {store,commit:commitSchool,publishing}=useSchoolOfficial(base,user,notify);
 const revision=useRef(0);
 const [draft,setDraft]=useState<Draft|null>(null),[creating,setCreating]=useState(false),[tab,setTab]=useState(0),[query,setQuery]=useState(''),[status,setStatus]=useState('全部'),[error,setError]=useState(''),[question,setQuestion]=useState(''),[key,setKey]=useState(''),[consent,setConsent]=useState(false),[answer,setAnswer]=useState(''),[busy,setBusy]=useState(false),[estimateInputTokens,setEstimateInputTokens]=useState('1000'),[estimateOutputTokens,setEstimateOutputTokens]=useState('1000');
 const items=store.platformServices||[],categories=enabledServiceCategories(store);
 const sharedServices=import.meta.env.PROD&&import.meta.env.VITE_STATIC_PREVIEW!=='true'||serverAvailable(user.id);
 useEffect(()=>{
  if(!marketEnabled&&import.meta.env.VITE_STATIC_PREVIEW!=='true'&&items.some(p=>p.published))void syncPlatformServices(store,true).catch(()=>{});
 },[sharedServices,user.id]);
 const original=useRef(''),request=useRef<AbortController|null>(null);
 const bodyRef=useRef<HTMLDivElement>(null),errorRef=useRef<HTMLParagraphElement>(null);
 useEffect(()=>{if(bodyRef.current)bodyRef.current.scrollTop=0},[tab]);
 useEffect(()=>{if(error&&errorRef.current){errorRef.current.focus();errorRef.current.scrollIntoView({block:'nearest'})}},[error,tab]);
 const [imageBusy,setImageBusy]=useState(false);
 const [page,setPage]=useState(0);
 useManagementLeaveGuard(!!draft&&(JSON.stringify(draft)!==original.current||busy||imageBusy),leaveGuard,{busy:busy||imageBusy,notify,stop:imageBusy?undefined:()=>request.current?.abort('cancelled')});
 useEffect(()=>()=>request.current?.abort(),[]);
 const open=(p?:Product)=>{
  revision.current=Number(p?.version??0);
  const a=p&&store.platformAgents?.find(x=>x.id===p.agentId),legacy=p&&agents.find(x=>x.id===p.agentId);
  const value:Draft={id:p?.id,agent:a?{...a,personality:a.personality||personalitySnapshot(defaultSoul),knowledgeIds:a.knowledgeIds||[]}:{name:legacy?.name||'',intro:legacy?.intro||'',prompt:'',modelId:0,knowledge:'',skillIds:[],knowledgeIds:[],welcome:legacy?.welcome||'',personality:personalitySnapshot(defaultSoul),image:legacy?.image},description:p?.description||'',category:p?.category||categories[0]||'',inputRate:p?.inputRate||'',outputRate:p?.outputRate||'',pricingMode:p?.pricingMode||(hasPricedModels(store)?'model':'product')};
  original.current=JSON.stringify(value);setDraft(value);setCreating(!p);
  setTab(0);setError('');setAnswer('');setQuestion('');setKey('');setConsent(false);
 };
 const close=()=>{if(busy||imageBusy)return;if(draft&&JSON.stringify(draft)!==original.current&&!window.confirm('关闭配置并放弃未保存的修改？'))return;setDraft(null);setCreating(false);setKey('')};
 const changeTab=(index:number)=>{
  if(draft&&!draft.id&&index!==0){void save(false,index);return}
  if(tab===4&&index!==4){setKey('');setConsent(false)}
  setTab(index);setError('');
 };
 const patch=(v:Partial<Draft>)=>{setError('');setDraft(d=>d?{...d,...v}:d)};
 const agent=(v:Partial<PlatformAgentInput>)=>{setError('');setAnswer('');setConsent(false);if(v.modelId!==undefined)setKey('');setDraft(d=>d?{...d,agent:{...d.agent,...v}}:d)};
 const commit=(next:Store,message:string)=>{
  if(next===store){setError('操作未完成，请检查必填信息、模型、开放范围、分类和费率。');notify('操作未完成，请检查配置和权限');return false}
  try{persistEditorStore(next,store);setStore(next);notify(message);return true}catch(e){setError(e instanceof Error?e.message:'保存失败');notify('保存失败');return false}
 };
 const save=async(publish:boolean,nextTab?:number)=>{
  if(!draft||busy||imageBusy)return;
  const reject=(index:number,message:string)=>{if(tab===4&&index!==4){setKey('');setConsent(false)}setTab(index);setError(message)};
  if(!draft.agent.name.trim()){reject(0,'请填写分身名称。');return}
  if(items.some(p=>p.id!==draft.id&&p.name.trim().toLocaleLowerCase()===draft.agent.name.trim().toLocaleLowerCase())){reject(0,'已有同名官方分身，请使用其他名称。');return}
  if(publish&&(!draft.agent.intro.trim()||!draft.agent.prompt.trim())){reject(0,'请填写用途说明和任务指引。');return}
  if(Object.values(draft.agent.personality||defaultSoul).some(v=>typeof v==='string'&&!v.trim())){reject(1,'请填写完整的人格设定。');return}
  const selectedModel=store.models.find(m=>m.id===draft.agent.modelId&&m.enabled&&(marketEnabled||configuredModel(m)));
  if((publish||draft.agent.modelId)&&!selectedModel){reject(3,'请选择已启用且完成接入配置的对话模型。');return}
  if(officialMcpIssue(store,draft.agent.mcpTools)||officialAgentLinksIssue(store,draft.agent.childAgentIds,store.platformServices?.find(p=>p.id===draft.id)?.agentId)){reject(3,'关联工具或智能体已失效，或存在循环关联，请重新选择。');return}
  if(officialKnowledgeIssue(store,draft.agent.knowledgeIds||[],publish)){reject(3,'关联知识库已失效或不可公开，请取消关联并选择可用知识库。');return}
  if(draft.agent.skillIds.some(id=>!platformSkillOptions(store).some(k=>k.id===id))){reject(3,'关联技能已失效，请取消关联并重新选择。');return}
  if(publish&&(!categories.includes(draft.category)||draft.pricingMode==='model'&&!modelPointRates(store,selectedModel?.id)||draft.pricingMode==='product'&&(!validTokenRate(draft.inputRate)||!validTokenRate(draft.outputRate)))){reject(5,'请选择启用的分类并配置有效费率。使用模型费率时需为所选模型定价。');return}
  if(!publish&&(draft.category&&!categories.includes(draft.category)||draft.pricingMode==='product'&&(!!draft.inputRate&&!validTokenRate(draft.inputRate)||!!draft.outputRate&&!validTokenRate(draft.outputRate)))){reject(5,'请检查分类和费率。费率须大于 0，最多 4 位整数和 4 位小数。');return}
  if(publish&&contentBlocked(store,[draft.agent.name,draft.agent.intro,draft.agent.prompt,draft.agent.welcome,...Object.values(draft.agent.personality||defaultSoul)].join(' '),'公开发布')){reject(0,'配置未通过公开内容安全规则，请检查名称、用途、任务指引及人格设定。');return}
  if(!publish&&items.some(p=>p.id===draft.id&&p.published)&&!window.confirm('保存草稿将下架当前公开版本，继续？'))return;
  if(marketEnabled){
   setBusy(true);
   try{
    const result=await commitSchool(publish?'publish':'draft',draft.id,revision.current,draft);
    revision.current=result.revision;
    notify(publish?'官方分身已提交发布':'官方分身草稿已保存');
    if(!publish&&nextTab!==undefined){
     const continued={...draft,id:result.id};
     original.current=JSON.stringify(continued);setDraft(continued);setTab(nextTab);setError('');setKey('');
    }else{setDraft(null);setCreating(false);setKey('')}
   }catch(e){setError(e instanceof Error?e.message:'保存失败')}
   finally{setBusy(false)}
   return;
  }
  if(publish&&draft.agent.voicePresetId){
   setBusy(true);
   try{const catalog=await getAdminVoicePresets(AbortSignal.timeout(15000));
    if(!catalog.enabled||!catalog.presets.some(p=>p.id===draft.agent.voicePresetId)){reject(2,'所选官方音色已停用或移除，请重新选择或清除。');return}
   }catch{reject(2,'无法验证官方音色，请检查声音服务后重试，或清除音色选择。');return}
   finally{setBusy(false)}
  }
  const next=saveOfficialAvatar(store,user,agents,{id:draft.id,agentId:'',name:draft.agent.name,description:draft.agent.intro,category:draft.category,inputRate:draft.inputRate,outputRate:draft.outputRate,pricingMode:draft.pricingMode},{...draft.agent,personality:personalitySnapshot(draft.agent.personality||defaultSoul)},publish);
  if(next!==store&&sharedServices&&(publish||items.some(p=>p.id===draft.id&&p.published))){
   setBusy(true);
   try{await syncPlatformServices(next)}catch(e){setError(e instanceof Error?e.message:'服务目录同步失败，请重试。');return}
   finally{setBusy(false)}
  }
  if(next!==store&&!sharedServices&&import.meta.env.VITE_STATIC_PREVIEW!=='true'&&(publish||items.some(p=>p.id===draft.id&&p.published))){
   try{await syncPlatformServices(next)}catch{notify('当前为本地预览，服务目录尚未同步到网关。')}
  }
  if(commit(next,publish?'官方分身已发布':'官方分身草稿已保存')){
   if(!publish&&draft.id)revokeProductShare('platform',draft.id,notify);
   if(!publish&&nextTab!==undefined){
    const savedProduct=next.platformServices?.find(p=>p.id===draft.id)||next.platformServices?.find(p=>p.name===draft.agent.name.trim());
    const savedAgent=savedProduct&&next.platformAgents?.find(item=>item.id===savedProduct.agentId);
    if(savedProduct&&savedAgent){const continued:Draft={...draft,id:savedProduct.id,agent:savedAgent,description:savedProduct.description,category:savedProduct.category,inputRate:savedProduct.inputRate,outputRate:savedProduct.outputRate,pricingMode:savedProduct.pricingMode||draft.pricingMode};original.current=JSON.stringify(continued);setDraft(continued);setTab(nextTab);setError('');setKey('');return}
   }
   setDraft(null);setCreating(false);setKey('')
  }
 };
 const unpublish=async(id:string)=>{
  if(!window.confirm('下架后将停止新的资源广场会话，确认下架？'))return;
  if(marketEnabled){await retire(id,'withdraw');return}
  const next=unpublishPlatformService(store,user,id);
  try{if(next!==store&&import.meta.env.VITE_STATIC_PREVIEW!=='true'){if(sharedServices)await syncPlatformServices(next);else try{await syncPlatformServices(next)}catch{notify('当前为本地预览，下架尚未同步到网关。')}}if(commit(next,'已下架'))revokeProductShare('platform',id,notify)}
  catch(e){notify(e instanceof Error?e.message:'服务目录同步失败，请重试。')}
 };
 const retire=async(id:string,operation:'remove'|'withdraw')=>{
  const row=items.find(p=>p.id===id);
  if(!row)return;
  try{await commitSchool(operation,id,Number(row.version));notify(operation==='remove'?'已删除':'已下架')}
  catch(e){notify(e instanceof Error?e.message:'保存失败')}
 };
 const schoolModel=marketEnabled&&base.school?.permissions?.includes('models:manage')&&base.workspaceRevision!==undefined?
  base.models.find(m=>m.enabled&&m.id===draft?.agent.modelId&&!!serverModel(user.id,m)&&
   store.models.some(active=>active.id===m.id&&active.name===m.name)):undefined;
 const test=async()=>{
  if(marketEnabled){
   if(!draft||request.current||!question.trim()||!schoolModel||!base.school||base.workspaceRevision===undefined)return;
   const a=draft.agent;
   if(a.knowledgeIds?.length||a.skillIds.length||a.mcpTools?.length||a.childAgentIds?.length||a.voicePresetId){
    setError('官方商品暂不支持这些挂载，未保存。');return;
   }
   const controller=new AbortController();request.current=controller;
   const timer=window.setTimeout(()=>controller.abort(),60000);
   setBusy(true);setError('');setAnswer('');
   try{
    const system=officialSystemInstruction(store,a,a.intro,question,officialReferenceContext(undefined,a.knowledge));
    const key=operationKey(base.school,'official-trial',[base.workspaceRevision,schoolModel.id,system,question]);
    const id=await reserveAction(key,crypto.randomUUID());
    const result=await serverChat(user.id,schoolModel,system,question,controller.signal,base.workspaceRevision,id);
    await confirmAction(key,id);
    if(!controller.signal.aborted)setAnswer(result.text);
   }catch(e){setError(e instanceof Error?e.message:'模型调用失败')}
   finally{window.clearTimeout(timer);request.current=null;setBusy(false)}
   return;
  }
  if(!draft||request.current)return;const a=draft.agent,m=store.models.find(x=>x.id===a.modelId&&x.enabled&&configuredModel(x)),c=m&&modelConnection(m);
  if(!m||!c||!question.trim()||!isLocalConnection(c)&&(!key.trim()||!consent)){setError('请选择已配置模型，填写问题；云端测试还需密钥及发送授权。');return}
  if(contentBlocked(store,question,'对话输入')){setError('测试问题未通过内容安全规则。');return}
  const controller=new AbortController();request.current=controller;
  const timer=window.setTimeout(()=>controller.abort('timeout'),60000);
  setBusy(true);setError('');setAnswer('');
  try{const hits=await readOfficialMatches(store,a.knowledgeIds||[],question,user,controller.signal);if(controller.signal.aborted)return;const system=officialSystemInstruction(store,a,a.intro,question,officialReferenceContext(hits[0],a.knowledge));
   const result=await requestModelConnection(c,m.name,key.trim(),[{role:'system',content:system},{role:'user',content:question}],controller.signal,true);
   if(controller.signal.aborted)return;
   if(contentBlocked(store,result.text,'对话输出')){setError('模型回复未通过内容安全规则。');return}
   setAnswer(result.text+(hits.length?'\n\n参考来源：'+hits.map(h=>h.label).join('；'):''));
  }catch(e){setError(controller.signal.aborted?(controller.signal.reason==='timeout'?'已停止等待，请检查服务状态后重试。':'已停止等待，服务商可能已处理请求。'):e instanceof Error?e.message:'模型调用失败')}finally{window.clearTimeout(timer);request.current=null;setBusy(false);setKey('');setConsent(false)}
 };
 const listingStatus=(p:Product)=>publishing(p.id)?'发布中':!p.published?'草稿或已下架':officialAvatarUnavailableReason(store,p)?'待修复':'已发布';
 const filtered=items.filter(p=>(status==='全部'||listingStatus(p)===status)&&[p.name,p.description,p.category].join(' ').toLowerCase().includes(query.toLowerCase().trim()));
 const unchanged=!!draft&&JSON.stringify(draft)===original.current;
 const a=draft?.agent,model=store.models.find(m=>m.id===a?.modelId&&m.enabled&&(marketEnabled||configuredModel(m))),connection=!marketEnabled&&model?modelConnection(model):undefined;
 const routing=routingFor(store),pricingModelId=draft?.id?routing.productModels?.[draft.id]:undefined;
 const pricingModel=pricingModelId===undefined?automaticTextModels(store,'general',false,true)[0]:store.models.find(m=>m.id===pricingModelId&&m.enabled&&(marketEnabled||configuredModel(m)));
 const estimateRates=draft?.pricingMode==='model'?modelPointRates(store,pricingModel?.id):draft?{inputRate:draft.inputRate,outputRate:draft.outputRate}:undefined;
 const estimateInput=Number(estimateInputTokens),estimateOutput=Number(estimateOutputTokens);
 const estimatedTurnPoints=estimateRates&&validModelPointRates(estimateRates)?quoteTokenPoints(estimateRates,estimateInput,estimateOutput):undefined;
 const hasValidEstimate=estimatedTurnPoints!==undefined;
 const estimatedInputPoints=hasValidEstimate?estimateInput*Number(estimateRates?.inputRate)/1000:0;
 const estimatedOutputPoints=hasValidEstimate?estimateOutput*Number(estimateRates?.outputRate)/1000:0;
 return <section className="official-panel">
  <div className="official-toolbar"><div><h2>官方智能分身</h2><p>配置人格、知识与技能，完成测试后发布到资源广场。</p></div><button className="primary" onClick={()=>open()}><Plus size={16}/> 创建官方分身</button></div>
  <div className="official-filters"><input aria-label="搜索官方分身" placeholder="搜索名称、用途或分类" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/><select aria-label="分身状态" value={status} onChange={e=>{setStatus(e.target.value);setPage(0)}}>{['全部','已发布','待修复','草稿或已下架'].map(x=><option key={x}>{x}</option>)}</select><small>共 {filtered.length} 个</small></div>
  <div className="official-grid">{managementPageSlice(filtered,page).map(p=>{const a=store.platformAgents?.find(x=>x.id===p.agentId);return <article className="official-card" key={p.id}>
   <div className="official-card-top"><span className="official-icon">{a?.image?<img className="official-avatar-image" src={a.image} alt=""/>:<Bot size={22}/>}</span><span className={'official-status '+(listingStatus(p)==='已发布'?'live':listingStatus(p)==='待修复'?'warning':'')}>{listingStatus(p)}</span></div>
   <h3>{p.name}</h3><p>{p.description||'尚未填写用途说明'}</p><div className="official-meta"><span><BookOpen size={15}/> {a?.knowledgeIds?.length||0} 个知识库</span><span><Layers size={15}/> {a?.skillIds.length||0} 项技能</span></div>{p.published&&officialAvatarUnavailableReason(store,p)&&<p className="official-error" role="status">广场暂不可见 · {officialAvatarUnavailableReason(store,p)}</p>}
   <div className="official-actions"><button onClick={()=>open(p)}>编辑分身</button>{onManageMemory&&<button onClick={()=>onManageMemory(p.id)}>查看记忆</button>}{p.published?<button onClick={()=>void unpublish(p.id)}>下架</button>:serviceProductUsed(store,'platform',p.id)?<small>已有使用记录</small>:<button onClick={()=>{if(window.confirm('删除此未使用的分身商品？'))marketEnabled?void retire(p.id,'remove'):commit(removePlatformService(store,user,p.id),'已删除')}}>删除</button>}</div>
   <details><summary>发布详情与评价</summary><p>{p.category||'未分类'} · {p.pricingMode==='model'?'模型费率':'输入 '+p.inputRate+' / 输出 '+p.outputRate+' 积分 / 1000 Token'}</p><ProductFeedbackAdmin store={store} user={user} setStore={setStore} ownerId="platform" productId={p.id} legacyAgentIds={[p.agentId]}/></details>
  </article>})}</div>
  <ManagementPagination page={page} total={filtered.length} onChange={setPage}/>
  {!filtered.length&&<div className="official-empty"><Bot size={28}/><b>{items.length?'没有匹配的分身':'还没有官方分身'}</b><span>{items.length?'调整搜索条件后重试。':'创建分身并配置能力，发布后师生和访客即可使用。'}</span></div>}
  {draft&&a&&<AvatarEditorFrame title={creating?'创建官方分身':'编辑官方分身'} subtitle="配置分身能力并发布到资源广场" label="官方智能分身配置" steps={tabs.map((name,i)=>({name,description:tabDescriptions[i]}))} active={tab} onStep={changeTab} onClose={close} locked={busy||imageBusy} bodyRef={bodyRef}
   footer={<><span className="official-foot-status">{draft.id?(unchanged?'配置已保存':'有未保存的修改'):'新建配置'}</span><button disabled={busy||imageBusy} onClick={close}>取消</button>{items.some(p=>p.id===draft.id&&p.published)?<button className="primary" disabled={busy||imageBusy||unchanged} onClick={()=>save(true)}>保存并更新</button>:<><button disabled={busy||imageBusy||!!draft.id&&unchanged} onClick={()=>save(false)}>保存草稿</button><button className="primary" disabled={busy||imageBusy} onClick={()=>save(true)}>保存并发布</button></>}</>}>
   {error&&<p ref={errorRef} tabIndex={-1} role="alert" className="official-error">{error}</p>}
   {tab===0&&<><AvatarIdentityFields name={a.name} intro={a.intro} image={a.image} introLabel="用途说明" introRequired nameLimit={80} introLimit={500} onChange={agent} onImage={image=>agent({image})} onBusy={setImageBusy}/>
    <label className="field">任务指引<textarea aria-required="true" maxLength={12000} placeholder="说明分身的任务、处理步骤和输出要求" value={a.prompt} onChange={e=>agent({prompt:e.target.value})}/></label>
    <label className="field">开场白<input maxLength={500} placeholder="用户进入对话时看到的问候语" value={a.welcome} onChange={e=>agent({welcome:e.target.value})}/></label>{creating&&!draft.id&&<p className="official-note">切换到其他配置页时会先保存为未发布草稿，之后可继续配置。</p>}</>}
   {tab===1&&<><AvatarPersonalityFields value={a.personality||defaultSoul} onChange={value=>agent({personality:{...personalitySnapshot(defaultSoul),...value}})}/><p className="official-note">人格设定会用于后续对话，平台安全规则始终有效。</p></>}
   {tab===2&&<>
    <label className="field">对话模型<select aria-required="true" value={a.modelId||""} onChange={e=>agent({modelId:Number(e.target.value)})}><option value="">选择已配置模型</option>{!!a.modelId&&!store.models.some(m=>m.id===a.modelId&&m.enabled&&(marketEnabled||configuredModel(m)))&&<option value={a.modelId} disabled>原模型已失效</option>}{store.models.filter(m=>m.enabled&&(marketEnabled||configuredModel(m))).map(m=><option key={m.id} value={m.id}>{m.provider} · {m.name}</option>)}</select></label>
    {!store.models.some(m=>m.enabled&&(marketEnabled||configuredModel(m)))&&<p className="official-note" role="status">暂无可用模型，请先在模型管理中完成接入并启用。</p>}
    <OfficialCapabilities store={store} agent={a} selfId={store.platformServices?.find(p=>p.id===draft.id)?.agentId} onChange={agent}/></>}
   {tab===3&&<OfficialVoiceSelect value={a.voicePresetId} onChange={voicePresetId=>agent({voicePresetId})}/>}
   {tab===4&&<><p className="muted">测试将使用当前未保存的配置。云端调用可能产生服务商费用，临时密钥不会保存。</p><label className="field">测试问题<textarea disabled={busy} value={question} maxLength={2000} onChange={e=>{setQuestion(e.target.value);setConsent(false);setAnswer('');setError('')}}/></label>
    {connection&&<p className="muted">请求地址 · {modelDestination(connection,model?.name||'')}</p>}{!connection&&!schoolModel&&<p className="muted">{marketEnabled?'校内试调需使用已授权的模型服务。':'请先在能力配置中选择已接入的模型。'}</p>}{connection&&!isLocalConnection(connection)&&<><label className="field">临时 API Key<input type="password" autoComplete="off" disabled={busy} value={key} onChange={e=>{setKey(e.target.value);setConsent(false)}}/></label><label><input type="checkbox" disabled={busy} checked={consent} onChange={e=>setConsent(e.target.checked)}/> 同意将问题、人格、技能及命中的知识资料发送至所选模型服务</label></>}
    <div className="official-actions"><button className="primary" disabled={busy||!question.trim()||(marketEnabled?!schoolModel:!connection||!isLocalConnection(connection)&&(!key.trim()||!consent))} onClick={()=>void test()}><MessageSquare size={16}/> {busy?'测试中…':'运行对话测试'}</button>{busy&&<button onClick={()=>request.current?.abort('cancelled')}>停止等待</button>}</div>{answer&&<pre className="official-answer">{answer}</pre>}</>}
   {tab===5&&<><ServiceCategorySelect store={store} value={draft.category} label="广场分类" onChange={category=>patch({category})}/>
    <label className="field">计费方式<select value={draft.pricingMode} onChange={e=>patch({pricingMode:e.target.value as Draft['pricingMode']})}><option value="product">分身商品单独定价</option><option value="model" disabled={!hasPricedModels(store)}>使用模型积分费率</option></select></label>
    {draft.pricingMode==='product'&&(['inputRate','outputRate'] as const).map((k,i)=><label className="field" key={k}>{i?'输出':'输入'}费率（积分 / 1000 Token）<input inputMode="decimal" value={draft[k]} onChange={e=>patch({[k]:e.target.value})}/></label>)}
    {draft.pricingMode==='product'&&<p className="official-note">输入与输出费率均须大于 0，最多 4 位整数和 4 位小数。</p>}
    {draft.pricingMode==='model'&&<p className="official-note">{pricingModel?validModelPointRates(estimateRates)?'当前计费模型「'+pricingModel.name+'」费率：输入 '+estimateRates?.inputRate+' / 输出 '+estimateRates?.outputRate+' 积分 / 1000 Token。按官方服务路由预估；单独绑定模型时优先使用绑定模型。':'当前计费模型「'+pricingModel.name+'」没有有效的已保存费率，请检查模型管理。':'没有找到已启用且配置积分费率的官方文本模型。请确认模型已启用并完成积分定价。'}</p>}
    <section className="official-cost-estimate" aria-label="单轮费用预估"><div><b>单轮费用预估</b><small>输入估算值后，按当前费率即时计算</small></div><div className="official-estimate-inputs"><label>输入 Token<input aria-label="预估输入 Token 数" inputMode="numeric" min="0" step="100" type="number" value={estimateInputTokens} onChange={e=>setEstimateInputTokens(e.target.value)}/></label><label>输出 Token<input aria-label="预估输出 Token 数" inputMode="numeric" min="0" step="100" type="number" value={estimateOutputTokens} onChange={e=>setEstimateOutputTokens(e.target.value)}/></label></div>{hasValidEstimate?<p>预计扣费 <strong>{estimatedTurnPoints.toFixed(4)} 积分</strong><span>输入 {estimatedInputPoints.toFixed(4)} + 输出 {estimatedOutputPoints.toFixed(4)}</span></p>:<p className="official-note">先选择已设置积分费率的模型，或填写有效的商品费率。</p>}<small>这是按预估 Token 计算的参考值；发布后的实际扣费按模型返回的 Token 数结算，不会在保存或发布时扣费。</small></section>
    <p className="muted">发布后资源广场可见，历史账单保留。</p></>}
  </AvatarEditorFrame>}
 </section>
}
