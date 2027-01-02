import {serviceProductUsed} from './commerce-index.ts';
import {revokeProductShare} from './service-sharing-client';
import {ProductFeedbackAdmin} from './product-feedback-ui';
import {useRef,useState} from 'react';
import {useDialogKeyboard} from './use-dialog-keyboard';
import type {Store,User} from './identity';
import type {DiscoverAgent} from './agent-directory';
import {unpublishPlatformService,removePlatformService} from './platform-services';
import {enabledServiceCategories,validTokenRate} from './service-policy';
import {ServiceCategorySelect} from './service-category-select';
import {savePlatformProductWithAgent,platformSkillOptions} from './platform-agents';
import type {PlatformAgentInput} from './platform-agents';
import {configuredModel} from './model-connection';
import {hasPricedModels} from './model-point-pricing';
export function PlatformServicePanel({store,user,agents,setStore,notify}:{store:Store;user:User;agents:DiscoverAgent[];setStore:(s:Store)=>void;notify:(m:string)=>void}){
 const categories=enabledServiceCategories(store);
 const blank=()=>({id:'',agentId:'',name:'',description:'',category:categories[0]||'',inputRate:'',outputRate:'',pricingMode:(hasPricedModels(store)?'model':'product') as 'model'|'product'});
 const [draft,setDraft]=useState<ReturnType<typeof blank>|null>(null);
 const [agentDraft,setAgentDraft]=useState<PlatformAgentInput|null>(null);
 const [query,setQuery]=useState(''),[status,setStatus]=useState('全部'),[limit,setLimit]=useState(20),[error,setError]=useState('');
 const items=(store.platformServices||[]),filtered=items.filter(p=>(status==='全部'||(p.published?'已发布':'未发布')===status)&&[p.name,p.description,p.category].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const newAgent=():PlatformAgentInput=>({name:'',intro:'',prompt:'',modelId:store.models.find(m=>m.enabled&&configuredModel(m))?.id||0,knowledge:'',skillIds:[],welcome:''});
 const agentPatch=(v:Partial<PlatformAgentInput>)=>{setError('');setAgentDraft(a=>a?{...a,...v}:a)};
 const original=useRef(''),agentOrigin=useRef<{id:string;config:string}|null>(null),form=useRef<HTMLFormElement>(null);
 const open=(value:ReturnType<typeof blank>)=>{original.current=JSON.stringify(value);agentOrigin.current=null;setAgentDraft(null);setError('');setDraft(value)};
 const close=()=>{if(draft&&(JSON.stringify(draft)!==original.current||agentDraft)&&!window.confirm('放弃尚未保存的平台服务修改？'))return;setDraft(null);setAgentDraft(null)};
 const dialogRef=useDialogKeyboard(!!draft,close);
 const patch=(v:Partial<ReturnType<typeof blank>>)=>{setError('');setDraft(d=>d?{...d,...v}:d)};
 const commit=(s:Store)=>{if(s===store){setError('保存失败。请检查名称是否填写或重复、智能体名称、分类、启用模型和费率，或内容是否符合公开规则。');notify('操作未完成');return false}setStore(s);notify('平台服务已更新');return true};
 const save=(publish:boolean)=>{if(!draft||publish&&!form.current?.reportValidity())return;if(!publish&&store.platformServices?.some(p=>p.id===draft.id&&p.published)&&!window.confirm('保存草稿将下架当前公开版本，继续？'))return;const {id,...rest}=draft;const reuse=!!agentDraft&&!!agentOrigin.current&&JSON.stringify(agentDraft)===agentOrigin.current.config;const product={...rest,id:id||undefined,agentId:reuse?agentOrigin.current!.id:rest.agentId};if(commit(savePlatformProductWithAgent(store,user,agents,product,reuse?undefined:agentDraft||undefined,publish))){setDraft(null);setAgentDraft(null)}};
 return <section className="training-table"><div className="course-list-toolbar"><h2>平台服务</h2><button className="primary" onClick={()=>open(blank())}>新建平台服务</button></div>
 {items.length>0&&<div className="course-filters"><input aria-label="搜索平台服务" placeholder="搜索名称、说明或分类" value={query} onChange={e=>{setQuery(e.target.value);setLimit(20)}}/><select aria-label="平台服务状态" value={status} onChange={e=>{setStatus(e.target.value);setLimit(20)}}>{['全部','已发布','未发布'].map(x=><option key={x}>{x}</option>)}</select></div>}
 {!(store.platformServices||[]).length&&<p className="muted">暂无平台服务。配置智能体和费率后即可发布至资源广场。</p>}
 {items.length>0&&!filtered.length&&<p className="muted">没有匹配的服务。 <button type="button" onClick={()=>{setQuery('');setStatus('全部')}}>清除筛选</button></p>}
 {filtered.slice(0,limit).map(p=><article className="training-table" key={p.id}><div className="course-list-toolbar"><span>{p.name} · {p.published?'已发布':'草稿或已下架'} · {p.category} · {p.pricingMode==='model'?'使用模型积分费率':'输入 '+p.inputRate+' / 输出 '+p.outputRate+' 积分 / 1000 Token'}</span><div className="actions"><button onClick={()=>open({id:p.id,agentId:p.agentId,name:p.name,description:p.description,category:p.category,inputRate:p.inputRate,outputRate:p.outputRate,pricingMode:p.pricingMode||'product'})}>编辑</button>{p.published?<button onClick={()=>{if(window.confirm('下架后将无法开启新会话，确定下架？')&&commit(unpublishPlatformService(store,user,p.id)))revokeProductShare('platform',p.id,notify)}}>下架</button>:serviceProductUsed(store,'platform',p.id)?<small className="muted">已有计量记录，保留服务</small>:<button onClick={()=>{if(window.confirm('确定删除未使用的平台服务？'))commit(removePlatformService(store,user,p.id))}}>删除</button>}</div></div><details><summary>服务详情与评价</summary><p>{p.description}</p><ProductFeedbackAdmin store={store} user={user} setStore={setStore} ownerId="platform" productId={p.id} legacyAgentIds={[p.agentId]}/></details></article>)}
 {filtered.length>limit&&<button onClick={()=>setLimit(n=>n+20)}>显示更多</button>}
 {draft&&<div className="overlay" onClick={close}><div ref={dialogRef} className="modal" role="dialog" aria-modal="true" aria-label="平台服务配置" onClick={e=>e.stopPropagation()}><h2>平台服务配置</h2><form ref={form} onSubmit={e=>{e.preventDefault();save(true)}}>
 {!store.models.some(m=>m.enabled&&configuredModel(m))&&<p role="alert">暂无已完成接入的启用模型，请先在模型管理完成配置，发布前需选择可用模型。</p>}
 <label className="field">智能体<select aria-label="智能体" required value={agentDraft?'__new':draft.agentId} onChange={e=>{const id=e.target.value;agentOrigin.current=null;setAgentDraft(id==='__new'?newAgent():null);patch({agentId:id==='__new'?'':id})}}><option value="">选择平台智能体</option><option value="__new">新建平台智能体</option>{agents.filter(a=>!a.ownerId&&a.courseId===undefined&&(!store.platformAgents?.some(c=>c.id===a.id)||(store.platformServices||[]).some(p=>p.agentId===a.id)||draft.agentId===a.id)).map(a=><option key={a.id} value={a.id}>{a.name}{store.platformAgents?.some(c=>c.id===a.id&&(!c.intro.trim()||!c.prompt.trim()||!store.models.some(m=>m.id===c.modelId&&m.enabled&&configuredModel(m))))?'（配置未完成）':''}</option>)}</select></label>
 {!agentDraft&&draft.agentId&&store.platformAgents?.some(a=>a.id===draft.agentId)&&<button type="button" onClick={()=>{const a=store.platformAgents!.find(a=>a.id===draft.agentId)!;const {id,...config}=a;agentOrigin.current={id,config:JSON.stringify(config)};setAgentDraft(config);patch({agentId:''})}}>调整智能体配置</button>}
 {agentDraft&&<fieldset className="platform-agent-fields"><legend>智能体配置</legend><p className="muted">保存调整将创建新的智能体配置，原配置保留给其他服务。模型和技能配置当前保存在此浏览器。</p>
  <label className="field">智能体名称<input required maxLength={80} value={agentDraft.name} onChange={e=>agentPatch({name:e.target.value})}/></label>
  <label className="field">用途说明<input required maxLength={500} value={agentDraft.intro} onChange={e=>agentPatch({intro:e.target.value})}/></label>
  <label className="field">系统提示词<textarea required maxLength={12000} value={agentDraft.prompt} onChange={e=>agentPatch({prompt:e.target.value})}/></label>
  <label className="field">模型<select aria-label="模型" required value={store.models.some(m=>m.id===agentDraft.modelId&&m.enabled&&configuredModel(m))?agentDraft.modelId:''} onChange={e=>agentPatch({modelId:Number(e.target.value)})}><option value="">选择已配置的启用模型</option>{store.models.filter(m=>m.enabled&&configuredModel(m)).map(m=><option key={m.id} value={m.id}>{m.provider} · {m.name}</option>)}</select></label>
  <label className="field">知识资料（可选）<textarea maxLength={20000} value={agentDraft.knowledge} onChange={e=>agentPatch({knowledge:e.target.value})}/></label>
  <label className="field">技能（可选）<select aria-label="技能（可选）" value={agentDraft.skillIds[0]||''} onChange={e=>agentPatch({skillIds:e.target.value?[e.target.value]:[]})}><option value="">不挂载</option>{platformSkillOptions(store).map(k=><option key={k.id} value={k.id}>{k.name}</option>)}</select></label>
  <label className="field">开场白（可选）<input maxLength={500} value={agentDraft.welcome} onChange={e=>agentPatch({welcome:e.target.value})}/></label>
 </fieldset>}
 <label className="field">服务名称<input required maxLength={80} value={draft.name} onChange={e=>patch({name:e.target.value})}/></label>
 <label className="field">服务说明<textarea required maxLength={1000} value={draft.description} onChange={e=>patch({description:e.target.value})}/></label>
 <ServiceCategorySelect store={store} value={draft.category} onChange={category=>patch({category})}/>
 {!categories.length&&<p role="alert">暂无启用分类，请先在分类设置中启用或添加分类后再发布。</p>}
 <label className="field">计费方式<select value={draft.pricingMode} onChange={e=>patch({pricingMode:e.target.value as 'model'|'product'})}><option value="product">服务单独定价</option><option value="model" disabled={!hasPricedModels(store)}>使用模型积分费率</option></select></label>
 {!hasPricedModels(store)&&<p className="muted">暂无已启用且配置积分费率的文本模型。请先在模型目录完成配置。</p>}
 {draft.pricingMode==='model'?<p className="muted">按每轮实际调用模型的积分费率结算。</p>:<>{(['inputRate','outputRate'] as const).map(k=><label className="field" key={k}>{k==='inputRate'?'输入':'输出'}费率（积分 / 1000 Token）<input required inputMode="decimal" aria-invalid={!!draft[k]&&!validTokenRate(draft[k])} value={draft[k]} onChange={e=>patch({[k]:e.target.value})}/></label>)}
 {(draft.inputRate&&!validTokenRate(draft.inputRate)||draft.outputRate&&!validTokenRate(draft.outputRate))&&<p role="alert">费率须大于 0，最多 4 位整数和 4 位小数。</p>}</>}
 {error&&<p role="alert">{error}</p>}
 <p className="muted">草稿只需服务名称。已填写的费率须有效，发布前请补齐全部必填项。</p>
 <div className="modal-actions"><button type="button" onClick={close}>取消</button><button type="button" onClick={()=>save(false)}>{items.some(p=>p.id===draft.id&&p.published)?'保存为草稿并下架':'保存草稿'}</button><button className="primary">{items.some(p=>p.id===draft.id&&p.published)?'保存并更新':'保存并发布'}</button></div></form></div></div>}</section>;
}
