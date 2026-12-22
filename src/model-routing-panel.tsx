import {translate as tr, formatMessage} from './i18n';
import {useEffect,useRef,useState} from 'react';
import {RoutingTabs,RoutingPanel} from './routing-tabs';
import type {RoutingTab} from './routing-tabs';
import type {Store,User} from './identity';
import {routingFor,routingScenes,saveRouting,previewConversationRoute,routingReferenceIssues,pruneRoutingReferences} from './model-routing';
import {smartGroupLabels,automaticTextModels,emptySmartRouting,smartGroups} from './smart-model-routing';
import type {ModelRouting} from './model-routing';
import {configuredModel,isLocalConnection,modelConnection} from './model-connection';
import {canManageAdminPage} from './admin-roles';
import {supportsText} from './model-capabilities';
import './model-routing-panel.css';
import {SmartRoutingEditor} from './smart-routing-editor';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {textFallbacks} from './model-failover';
import {CapabilityRouteEditor} from './capability-route-editor';
import {RoutingUserEditor} from './routing-user-editor';
import {mediaRouteModel,automaticMediaModels} from './capability-routing';
import {mediaTasks,mediaTaskLabels} from './media-billing';
import type {MediaTask} from './media-billing';

const routingSnapshot=(r:ModelRouting)=>JSON.stringify({...r,automaticRouting:!!r.automaticRouting});
type PreviewResult=string|{model:string;location:string;details:string[]};

export function ModelRoutingPanel({store,user,setStore,notify,onModels,leaveGuard}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void;onModels:()=>void;leaveGuard?:{current:(()=>boolean)|null}}){
 const [activeTab,setActiveTab]=useState<RoutingTab>('basic');
 const [previewOpen,setPreviewOpen]=useState(false);const previewDialog=useDialogKeyboard(previewOpen,()=>setPreviewOpen(false));
 const previewResultRef=useRef<HTMLDivElement>(null);
 const [previewSource,setPreviewSource]=useState<'saved'|'draft'>('saved');
 const [draft,setDraft]=useState<ModelRouting>(()=>structuredClone(routingFor(store)));
 const baseline=useRef(routingSnapshot(routingFor(store)));
 const [tab,setTab]=useState<'courses'|'products'>('courses'),[query,setQuery]=useState(''),[filter,setFilter]=useState('all'),[pageNo,setPageNo]=useState(1);
 const [selectedRows,setSelectedRows]=useState<string[]>([]),[bulkModel,setBulkModel]=useState('');
 const [editing,setEditing]=useState<{id:string;name:string;model:number;sensitive:boolean}|null>(null),[backup,setBackup]=useState('');
 const [testUser,setTestUser]=useState(()=>store.users.find(u=>u.status==='启用'&&['学生端','教师端'].includes(u.role))?.id||''),[testCourse,setTestCourse]=useState(''),[testScene,setTestScene]=useState<typeof routingScenes[number]>('课堂答疑'),[result,setResult]=useState<PreviewResult>('');
 const [testText,setTestText]=useState(''),[testImage,setTestImage]=useState(false);
 const [testKind,setTestKind]=useState<'conversation'|MediaTask>('conversation');
 const [testUserQuery,setTestUserQuery]=useState(''),[testCourseQuery,setTestCourseQuery]=useState('');
 const savedSnapshot=JSON.stringify([routingFor(store),store.models,store.courses.map(c=>[c.id,c.classId]),store.classes,store.users]);
 useEffect(()=>{setResult('')},[savedSnapshot,draft,previewSource]);
 useEffect(()=>{if(result&&previewOpen)previewResultRef.current?.scrollIntoView({block:'nearest'})},[result,previewOpen]);
 const savedRouting=routingSnapshot(routingFor(store));
 useEffect(()=>{
  if(savedRouting!==baseline.current&&routingSnapshot(draft)===baseline.current){
   baseline.current=savedRouting;setDraft(structuredClone(routingFor(store)));setSelectedRows([]);setBulkModel('');setBackup('');
  }
 },[savedRouting,draft,store]);
 const dirty=routingSnapshot(draft)!==baseline.current,conflict=savedRouting!==baseline.current;
 const issues=routingReferenceIssues(store,draft),failover=draft.failover||{enabled:false,modelIds:[],timeoutSeconds:30,platformProducts:false};
 const validation=[...issues,...(!draft.automaticRouting&&failover.enabled&&!failover.modelIds.length?['请至少添加一个备用文本模型。']:[]),
  ...(draft.restrictUsers&&!draft.allowedUserIds.length?['启用用户白名单后，请至少选择一名用户。']:[])];
 const models=store.models.filter(m=>m.enabled&&configuredModel(m)&&supportsText(m));
 const blockedSensitive=draft.sensitiveCourseIds.filter(id=>store.courses.some(c=>c.id===id)&&routingScenes.some(scene=>{
  const modelId=draft.courseModels?.[id]??(draft.automaticRouting?automaticTextModels(store,'general',true)[0]?.id:draft.scenes[scene]??draft.defaultModelId);
  const model=models.find(m=>m.id===modelId);
  return !model||!isLocalConnection(modelConnection(model));
 }));
 const patch=(p:Partial<ModelRouting>)=>setDraft(d=>({...d,...p}));
 function openModels(){if(!leaveGuard&&(dirty||conflict)&&!window.confirm('前往模型目录会放弃当前未保存的路由修改，是否继续？'))return;onModels()}
 const setFail=(p:Partial<typeof failover>)=>patch({failover:{...failover,...p}});
 function changeDefault(id:number|undefined){
  const duplicate=id!==undefined&&failover.modelIds.includes(id);
  patch({defaultModelId:id,...(duplicate?{failover:{...failover,modelIds:failover.modelIds.filter(x=>x!==id)}}:{})});
  setBackup('');if(duplicate)notify('已从备用列表移除与默认模型重复的模型，保存后生效。');
 }
 const closeEdit=()=>setEditing(null);
 function requestClose(){if(editing){const original=rows.find(r=>r.id===editing.id);if((!original||original.model!==editing.model||original.sensitive!==editing.sensitive)&&!window.confirm('放弃窗口中尚未应用的修改？'))return}closeEdit()}
 const dialog=useDialogKeyboard(!!editing,requestClose);
 const options=<><option value="">{tab==='courses'?(draft.automaticRouting?'使用全自动选模':'继承场景 / 默认配置'):'使用服务绑定模型'}</option>{models.map(m=><option key={m.id} value={m.id}>{m.provider} · {m.name}</option>)}</>;
 const eligibleUsers=store.users.filter(u=>u.status==='启用'&&['学生端','教师端'].includes(u.role));
 const testUsers=eligibleUsers.filter(u=>u.id===testUser||[u.name,u.id].join(' ').toLowerCase().includes(testUserQuery.trim().toLowerCase()));
 const testCourses=store.courses.filter(c=>String(c.id)===testCourse||[c.name,String(c.id)].join(' ').toLowerCase().includes(testCourseQuery.trim().toLowerCase()));
 const validTestUser=eligibleUsers.some(u=>u.id===testUser);
 const invalidTestCourse=testKind==='conversation'&&!!testCourse&&!store.courses.some(c=>c.id===+testCourse);
 const invalidPreviewSource=previewSource==='draft'&&(conflict||!!validation.length);
 const rows=(tab==='courses'?store.courses.map(c=>({id:String(c.id),name:c.name,model:draft.courseModels?.[c.id]||0,sensitive:draft.sensitiveCourseIds.includes(c.id)})):
  (store.platformServices||[]).map(p=>({id:p.id,name:p.name,model:draft.productModels?.[p.id]||0,sensitive:false})));
 const filtered=rows.filter(r=>r.name.toLowerCase().includes(query.trim().toLowerCase())&&(filter==='all'||filter==='custom'&&r.model>0||filter==='default'&&!r.model||filter==='sensitive'&&r.sensitive));
 const pages=Math.max(1,Math.ceil(filtered.length/10)),currentPage=Math.min(pageNo,pages);
 const visibleRows=filtered.slice((currentPage-1)*10,currentPage*10);
 const selectedValid=selectedRows.filter(id=>rows.some(r=>r.id===id));
 const allVisibleSelected=!!visibleRows.length&&visibleRows.every(r=>selectedValid.includes(r.id));
 const bulkTarget=bulkModel==='inherit'?undefined:models.find(m=>m.id===+bulkModel);
 const sensitiveSelected=tab==='courses'&&rows.some(r=>selectedValid.includes(r.id)&&r.sensitive);
 const bulkLocalSafe=bulkModel==='inherit'?(draft.automaticRouting?automaticTextModels(store,'general',true).length>0:routingScenes.every(scene=>{
  const id=draft.scenes[scene]??draft.defaultModelId;const model=models.find(m=>m.id===id);return !!model&&isLocalConnection(modelConnection(model));
 })):!!bulkTarget&&isLocalConnection(modelConnection(bulkTarget));
 const bulkChanges=selectedValid.some(id=>{const row=rows.find(r=>r.id===id);return bulkModel==='inherit'?!!row?.model:row?.model!==bulkTarget?.id});
 const bulkAllowed=!!selectedValid.length&&!!bulkModel&&(bulkModel==='inherit'||!!bulkTarget)&&bulkChanges&&(!sensitiveSelected||bulkLocalSafe);
 function changeObjectTab(next:'courses'|'products'){setTab(next);setQuery('');setFilter('all');setPageNo(1);setSelectedRows([]);setBulkModel('')}
 function applyBulk(){
  if(!bulkAllowed)return;
  const map:Record<string,number>={...(tab==='courses'?draft.courseModels:draft.productModels)};
  selectedValid.forEach(id=>{if(bulkTarget)map[id]=bulkTarget.id;else delete map[id]});
  patch(tab==='courses'?{courseModels:map}:{productModels:map});setSelectedRows([]);setBulkModel('');notify('批量设置已应用到草稿，请保存配置。');
 }
 function reset(){if(dirty&&!window.confirm('放弃尚未保存的修改并恢复已保存配置？'))return;const value=structuredClone(routingFor(store));baseline.current=routingSnapshot(value);setDraft(value);setResult('');setBackup('');setSelectedRows([]);setBulkModel('');notify('已恢复已保存的配置。')}
 function save(){
  if(conflict||validation.length)return;
  if(!draft.automaticRouting&&draft.defaultModelId!==routingFor(store).defaultModelId){
   const inherited=store.courses.filter(c=>!draft.courseModels?.[c.id]&&routingScenes.some(scene=>!draft.scenes[scene])).length;
   if(!window.confirm(formatMessage('routingDefaultWarning',{count:inherited})))return;
  }
  const next=saveRouting(store,user,draft,'场景路由');if(next===store){notify('保存失败，请检查模型及授权配置。');return}
  baseline.current=routingSnapshot(routingFor(next));setDraft(structuredClone(routingFor(next)));setStore(next);setResult('');setSelectedRows([]);setBulkModel('');notify('模型分配已保存。');
 }
 const editingExists=!!editing&&rows.some(r=>r.id===editing.id);
 const editingModel=!editing?.model?undefined:models.find(m=>m.id===editing.model);
 const originalEdit=editing&&rows.find(r=>r.id===editing.id);
 const editChanged=!!editing&&!!originalEdit&&(editing.model!==originalEdit.model||editing.sensitive!==originalEdit.sensitive);
 const inheritedLocal=draft.automaticRouting?automaticTextModels(store,'general',true).length>0:routingScenes.every(scene=>{
  const model=models.find(m=>m.id===(draft.scenes[scene]??draft.defaultModelId));
  return !!model&&isLocalConnection(modelConnection(model));
 });
 const sensitiveLocal=editing?.model?!!editingModel&&isLocalConnection(modelConnection(editingModel)):inheritedLocal;
 const editingValid=editingExists&&editChanged&&(!editing?.model||!!editingModel)&&(!editing?.sensitive||sensitiveLocal);
 function applyRow(){if(!editing||!editingValid)return;const map:Record<string,number>={...(tab==='courses'?draft.courseModels:draft.productModels)};
  if(editing.model)map[editing.id]=editing.model;else delete map[editing.id];
  if(tab==='courses'){const ids=draft.sensitiveCourseIds.filter(id=>id!==+editing.id);if(editing.sensitive)ids.push(+editing.id);patch({courseModels:map,sensitiveCourseIds:ids})}
  else patch({productModels:map});closeEdit();
 }
 function move(i:number,delta:number){const ids=[...failover.modelIds];[ids[i],ids[i+delta]]=[ids[i+delta],ids[i]];setFail({modelIds:ids})}
 function check(){const u=eligibleUsers.find(u=>u.id===testUser);if(!u||testKind==='conversation'&&testCourse&&!store.courses.some(c=>c.id===+testCourse)){setResult('请选择有效用户和课程。');return}
  if(previewSource==='draft'&&(validation.length||conflict)){setResult('草稿存在待处理问题，请先修正配置。');return}
  const source=previewSource==='draft'?{...store,modelRouting:draft}:store;
  if(testKind!=='conversation'){
   const policy=routingFor(source);
   if(policy.restrictUsers&&!policy.allowedUserIds.includes(u.id)){setResult('未列入模型调用白名单。');return}
   const model=mediaRouteModel(source,testKind,u.role);
   setResult(model?{model:model.name,location:model.mediaBilling?.scope==='local'?'本地':'外部',details:[formatMessage('routingMediaRate',{rate:model.mediaBilling?.rates[testKind]??'',unit:tr(testKind==='image-generation'?'张':'秒')})]}:'没有可用的媒体模型。');return;
  }
  const courseId=testCourse?+testCourse:undefined;
  const r=previewConversationRoute(source,u,testScene,{text:testText,hasImage:testImage},courseId);
  const backups=r.modelId!==undefined?textFallbacks(source,r.modelId,courseId,false,testImage):[];
  const routeLabel=r.source==='automatic'?(r.fallbackToGeneral?'复杂推理未匹配，使用普通问答模型':formatMessage('routingAutomatic',{group:tr(smartGroupLabels[r.group!])})):r.source==='smart'?formatMessage('routingSmart',{group:tr(smartGroupLabels[r.group!])}):r.source==='capability'?'图片理解能力配置':r.source==='pinned'?'课程单独指定':'场景或默认配置';
  setResult(r.error||{model:store.models.find(m=>m.id===r.modelId)?.name||'',location:r.local?'本地':'外部',details:[routeLabel,backups.length?formatMessage('routingBackups',{names:backups.map(m=>m.name).join(', ')}):'无适用备用']})}
 useEffect(()=>{if(!dirty)return;const guard=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=''};window.addEventListener('beforeunload',guard);return ()=>window.removeEventListener('beforeunload',guard)},[dirty]);
 useEffect(()=>{
  if(!leaveGuard||(!dirty&&!conflict))return;
  const guard=()=>window.confirm('当前场景路由有未保存修改，离开后将丢失。是否离开？');
  leaveGuard.current=guard;return ()=>{if(leaveGuard.current===guard)leaveGuard.current=null};
 },[leaveGuard,dirty,conflict]);
 return <section className="model-allocation"><div className="course-list-toolbar"><div><h2>分配设置</h2><p className="muted">先设置默认文本模型，再按需要为课程、服务或教学场景指定模型。</p></div>
 <div className="actions"><button onClick={()=>{setResult('');setTestKind('conversation');setTestImage(false);setPreviewSource(dirty&&!conflict&&!validation.length?'draft':'saved');setPreviewOpen(true)}}>检查模型选择</button>{dirty&&!conflict&&<span className="routing-unsaved" role="status">有未保存修改</span>}{(dirty||conflict)&&<button onClick={reset}>放弃修改</button>}<button className="primary" disabled={!dirty||conflict||!!validation.length} onClick={save}>保存配置</button></div></div>
 <section className="routing-section"><h3>选模方式</h3><label className="source"><input type="checkbox" checked={!!draft.automaticRouting} onChange={e=>patch({automaticRouting:e.target.checked})}/>全自动选模</label>
 <p className="muted">{draft.automaticRouting?'根据请求类型从已启用、已接入的模型中自动选择。新增模型会自动参与，课程与服务单独指定仍优先。媒体生成按对应类型预选模型，提交前可查看费率。':'手动指定默认模型、场景和候选顺序。'}</p></section>
 {conflict&&<p role="alert">配置已在其他页面更新，请重置后重新修改。</p>}
 {!!validation.length&&<div role="alert"><strong>保存前请处理以下问题</strong><ul>{validation.map(i=><li key={i}>{tr(i)}</li>)}</ul></div>}
 {!!blockedSensitive.length&&<div role="alert"><p>{formatMessage('routingSensitiveWarning',{count:blockedSensitive.length})}</p><button onClick={()=>{setActiveTab('assignments');setTab('courses');setQuery('');setFilter('sensitive');setPageNo(1);setSelectedRows([]);setBulkModel('')}}>查看敏感课程</button></div>}
 {!!issues.length&&<div><button onClick={()=>{if(window.confirm('移除失效引用后，部分课程或服务可能恢复继承，备用切换也可能关闭。仅修改草稿，是否继续？'))setDraft(d=>pruneRoutingReferences(store,d))}}>从草稿移除失效配置</button></div>}
 <RoutingTabs active={activeTab} onChange={setActiveTab}/>
 <RoutingPanel id="basic" active={activeTab}>{draft.automaticRouting?<section className="routing-section"><h3>自动选择规则</h3>
 <label className="source"><input type="checkbox" checked={draft.smartRouting?.preferLowCost??true} onChange={e=>patch({smartRouting:{...(draft.smartRouting||emptySmartRouting()),preferLowCost:e.target.checked}})}/>优先选择已填写成本较低的文本模型</label>
 <p className="muted">{(draft.smartRouting?.preferLowCost??true)?'按模型目录中的输入与输出成本以 3∶1 估算。未填写成本的模型排在已填写的模型之后。':'文本模型按目录编号顺序选择。'}媒体生成按所选类型的积分费率预选。</p>
 <label className="source"><input type="checkbox" checked={!!failover.platformProducts} onChange={e=>setFail({platformProducts:e.target.checked})}/>允许平台服务自动故障切换</label>
 <p className="muted">{tr("课程文本请求失败时自动尝试其他符合条件的模型。超时可能已产生费用。敏感课程仅使用本地模型，媒体请求提交后不自动重试。")}</p>
 {!models.length&&<p role="status">暂无已接入的文本模型。{canManageAdminPage(store,user,'模型管理')&&<button onClick={openModels}>前往模型目录</button>}</p>}</section>:<>
 <div className="routing-basics"><section className="training-table routing-default"><div className="routing-kicker">01 · 基础设置</div><h3>默认文本模型</h3><label className="field">文本默认模型<select value={draft.defaultModelId||''} onChange={e=>changeDefault(+e.target.value||undefined)}><option value="">请选择默认模型</option>{draft.defaultModelId&&!models.some(m=>m.id===draft.defaultModelId)&&<option value={draft.defaultModelId}>已失效模型</option>}{models.map(m=><option key={m.id} value={m.id}>{m.provider} · {m.name}</option>)}</select></label>
 <p className="muted">{tr("课程没有单独指定模型或教学场景模型时，使用此模型。平台服务默认使用服务绑定的模型。")}</p>
 {!models.length&&<p role="status">暂无可用文本模型。{canManageAdminPage(store,user,'模型管理')&&<button onClick={openModels}>前往模型目录</button>}</p>}</section>
 <section className="training-table routing-failover"><div className="routing-kicker">02 · 可选设置</div><h3>故障自动切换</h3><label className="source"><input type="checkbox" disabled={!failover.enabled&&!models.some(m=>m.id!==draft.defaultModelId)} checked={failover.enabled} onChange={e=>setFail({enabled:e.target.checked})}/>启用文本故障自动切换</label>
 <p className="muted">连接失败、超时、限流或服务端异常时依次尝试备用模型。超时请求可能已产生费用。</p>{!failover.enabled&&!models.some(m=>m.id!==draft.defaultModelId)&&<p className="muted">需要另一个可用模型才能启用备用切换。{canManageAdminPage(store,user,'模型管理')&&<button onClick={openModels}>前往模型目录</button>}</p>}
 {failover.enabled&&<><p>主模型使用当前分配结果，备用模型按以下顺序尝试。</p>
 {failover.modelIds.map((id,i)=><div className="course-list-toolbar" key={id}><span>{i+1}. {store.models.find(m=>m.id===id)?.name||'已失效模型'}</span><div className="actions"><button disabled={i===0} onClick={()=>move(i,-1)}>上移</button><button disabled={i===failover.modelIds.length-1} onClick={()=>move(i,1)}>下移</button><button onClick={()=>setFail({modelIds:failover.modelIds.filter(x=>x!==id)})}>移除</button></div></div>)}
 {failover.modelIds.length<3&&<div className="course-filters"><select aria-label="添加备用模型" value={backup} onChange={e=>setBackup(e.target.value)}><option value="">选择备用模型</option>{models.filter(m=>m.id!==draft.defaultModelId&&!failover.modelIds.includes(m.id)).map(m=><option key={m.id} value={m.id}>{m.provider} · {m.name}</option>)}</select>
 <button disabled={!backup||+backup===draft.defaultModelId||!models.some(m=>m.id===+backup)||failover.modelIds.includes(+backup)} onClick={()=>{setFail({modelIds:[...failover.modelIds,+backup]});setBackup('')}}>添加备用</button></div>}
 <small className="muted">最多设置 3 个备用。默认模型不会出现在备用候选中。</small>
 <label className="field">单次等待时间<select value={failover.timeoutSeconds} onChange={e=>setFail({timeoutSeconds:+e.target.value})}>{[15,30,60].map(n=><option key={n} value={n}>{n} 秒</option>)}</select></label>
 <label className="source"><input type="checkbox" checked={failover.platformProducts} onChange={e=>setFail({platformProducts:e.target.checked})}/>允许平台服务使用备用模型</label><small className="muted">备用模型的回答可能不同。敏感课程仅使用本地模型，个人广场服务不自动切换。</small></>}</section></div><details className="routing-advanced"><summary>教学场景高级设置</summary><div><h3>教学场景设置</h3><p className="muted">课程单独指定优先于场景设置，场景未指定时使用默认模型。</p>{routingScenes.map(scene=><label className="field" key={scene}>{tr(scene)}<select value={draft.scenes[scene]||''} onChange={e=>{const scenes={...draft.scenes};if(e.target.value)scenes[scene]=+e.target.value;else delete scenes[scene];patch({scenes})}}><option value="">使用默认文本模型</option>{models.map(m=><option key={m.id} value={m.id}>{m.provider} · {m.name}</option>)}</select></label>)}</div></details>
 <CapabilityRouteEditor value={draft.capabilityRoutes} models={store.models} onChange={capabilityRoutes=>patch({capabilityRoutes})}/></>}
 </RoutingPanel>
 <RoutingPanel id="smart" active={activeTab}>{draft.automaticRouting?<section className="routing-section"><h3>自动匹配能力</h3><div className="smart-order-grid">{smartGroups.map(group=>{
  const candidates=automaticTextModels(store,group,false,false,draft.smartRouting?.preferLowCost??true);
  return <div className="smart-order" key={group}><h4>{tr(smartGroupLabels[group])}</h4><p className="muted">符合条件 {formatMessage('routingCandidateCount',{count:candidates.length})}</p>
   {candidates.length?<details><summary>查看候选顺序</summary><ol>{candidates.map(m=><li key={m.id}>{m.provider} · {m.name}</li>)}</ol></details>:<small className="muted">{group==='reasoning'?'无推理模型时使用普通问答模型。':'请先接入符合能力要求的模型。'}</small>}</div>
 })}</div><h3>媒体生成</h3><div className="smart-order-grid">{mediaTasks.map(task=>{
  const candidates=automaticMediaModels(store,task);
  return <div className="smart-order" key={task}><h4>{tr(mediaTaskLabels[task])}</h4><p className="muted">{candidates.length?'预选 · '+candidates[0].name:'暂无可用模型'}</p>
   {!!candidates.length&&<details><summary>查看候选顺序</summary><ol>{candidates.map(m=><li key={m.id}>{m.provider} · {m.name} · {m.mediaBilling?.rates[task]} 积分 / {task==='image-generation'?'张':'秒'}</li>)}</ol></details>}</div>
 })}</div><p className="muted">自动读取模型目录。复杂推理无匹配时使用普通问答模型，图片理解需要支持传图的模型。媒体按积分费率从低到高预选。</p>
 {canManageAdminPage(store,user,'模型管理')&&<button onClick={openModels}>前往模型目录</button>}</section>:<SmartRoutingEditor value={draft.smartRouting} models={store.models} onChange={smartRouting=>patch({smartRouting})} onModels={canManageAdminPage(store,user,'模型管理')?openModels:undefined}/>}</RoutingPanel>
 <RoutingPanel id="assignments" active={activeTab}><section className="training-table routing-exceptions"><div className="routing-kicker">03 · 按需设置</div><h3>课程与服务单独分配</h3><p className="muted">仅在需要使用不同模型时设置。课程优先使用单独指定的模型，其次使用教学场景和默认模型。服务默认使用服务绑定的模型。</p><div className="actions routing-tabs" aria-label="分配对象">{(['courses','products'] as const).map(t=><button key={t} aria-pressed={tab===t} className={tab===t?'primary':''} onClick={()=>changeObjectTab(t)}>{t==='courses'?'课程':'平台服务'}</button>)}</div>
 <div className="course-filters routing-filters"><input aria-label="搜索分配对象" placeholder={tab==='courses'?'搜索课程':'搜索服务'} value={query} onChange={e=>{setQuery(e.target.value);setPageNo(1)}}/><select aria-label="分配状态" value={filter} onChange={e=>{setFilter(e.target.value);setPageNo(1)}}><option value="all">全部状态</option><option value="custom">单独指定</option><option value="default">继承配置</option>{tab==='courses'&&<option value="sensitive">敏感课程</option>}</select></div>
 <div className="routing-bulk"><button disabled={!visibleRows.length} onClick={()=>setSelectedRows(ids=>allVisibleSelected?ids.filter(id=>!visibleRows.some(r=>r.id===id)):[...new Set([...ids,...visibleRows.map(r=>r.id)])])}>{allVisibleSelected?'取消选择本页':'选择本页'}</button>
 {selectedValid.length>0&&<><span>已选 {selectedValid.length} 项{selectedValid.filter(id=>!visibleRows.some(r=>r.id===id)).length>0&&<small className="muted">（含 {selectedValid.filter(id=>!visibleRows.some(r=>r.id===id)).length} 项不在本页）</small>}</span><select aria-label="批量分配模型" value={bulkModel} onChange={e=>setBulkModel(e.target.value)}><option value="">选择批量操作</option><option value="inherit">恢复继承</option>{models.map(m=><option key={m.id} value={m.id}>{m.provider} · {m.name}</option>)}</select>
 <button disabled={!bulkAllowed} onClick={applyBulk}>应用到草稿</button><button onClick={()=>{setSelectedRows([]);setBulkModel('')}}>清空选择</button>
 {bulkModel&&!bulkChanges&&<small className="muted">所选项目已使用该配置。</small>}
 {sensitiveSelected&&bulkModel&&!bulkLocalSafe&&<small>敏感课程须使用本地模型，继承配置也须全部指向本地模型。</small>}</>}</div>
 <div className="table-wrap routing-table"><table><thead><tr><th>选择</th><th>名称</th><th>使用模型</th><th>分配方式</th><th>操作</th></tr></thead><tbody>{visibleRows.map(r=><tr key={r.id}><td><input type="checkbox" aria-label={'选择 '+r.name} checked={selectedValid.includes(r.id)} onChange={e=>setSelectedRows(ids=>e.target.checked?[...new Set([...ids,r.id])]:ids.filter(id=>id!==r.id))}/></td><td>{r.name}{r.sensitive&&<small className="muted"> {tr("· 仅本地")}</small>}</td><td>{r.model?(store.models.find(m=>m.id===r.model)?.name||'模型已失效'):tab==='courses'?'沿用教学场景或默认模型':'服务绑定模型'}</td><td>{r.model?'单独指定':'继承配置'}</td><td><div className="actions"><button onClick={()=>setEditing(r)}>设置</button></div></td></tr>)}</tbody></table></div>
 {!filtered.length&&<p className="muted">{rows.length?'暂无匹配记录。':tab==='courses'?'暂无课程。':'暂无平台服务。'} {(query||filter!=='all')&&<button onClick={()=>{setQuery('');setFilter('all');setPageNo(1)}}>清除筛选</button>}</p>}<div className="points-pagination">共 {filtered.length} 条 {pages>1&&<><button disabled={currentPage===1} onClick={()=>setPageNo(currentPage-1)}>上一页</button><span>{currentPage}/{pages}</span><button disabled={currentPage===pages} onClick={()=>setPageNo(currentPage+1)}>下一页</button></>}</div></section></RoutingPanel>
 <RoutingPanel id="security" active={activeTab}><section className="routing-section"><h3>安全与调用限制</h3><p className="muted">敏感课程在「课程与服务」中设置，只允许本地模型。</p>
 <label className="source"><input type="checkbox" checked={!!draft.allowCourseWebSearch} onChange={e=>patch({allowCourseWebSearch:e.target.checked})}/>允许课程配置联网权限</label><p className="muted">此项控制课程的联网授权。实际检索需服务支持，敏感课程始终禁止联网检索。</p>
 <label className="source"><input type="checkbox" checked={draft.restrictUsers} onChange={e=>patch({restrictUsers:e.target.checked})}/>启用调用用户白名单</label>
 {draft.restrictUsers&&<RoutingUserEditor store={store} ids={draft.allowedUserIds} onChange={allowedUserIds=>patch({allowedUserIds})}/>}</section></RoutingPanel>
 {previewOpen&&<div className="overlay" onClick={()=>setPreviewOpen(false)}><div className="modal routing-preview-modal" ref={previewDialog} role="dialog" aria-modal="true" aria-label="检查模型选择" onClick={e=>e.stopPropagation()}><div className="modal-head"><div><h2>检查模型选择</h2><p className="muted">模拟一次使用，查看系统会选择哪个模型。</p></div><button className="routing-preview-close" aria-label="关闭" onClick={()=>setPreviewOpen(false)}><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="m5 5 10 10M15 5 5 15"/></svg></button></div><section className="routing-section">
 <div className="routing-preview-source">当前使用 · {previewSource==='draft'?'未保存的草稿':'已保存配置'}</div>
 <div className="routing-preview-fields">
 <div className="field"><label htmlFor="routing-test-user">使用者</label>{store.users.length>8&&<input aria-label="搜索测试用户" placeholder="搜索姓名或账号" value={testUserQuery} onChange={e=>setTestUserQuery(e.target.value)}/>}
 <select id="routing-test-user" data-dialog-initial-focus aria-label="测试用户" value={testUser} onChange={e=>{setTestUser(e.target.value);setResult('')}}><option value="">选择学生或教师</option>{testUser&&!validTestUser&&<option value={testUser} disabled>账号已停用或删除</option>}{testUsers.map(u=><option key={u.id} value={u.id}>{u.name} · {u.id}</option>)}</select></div>
 {testKind==='conversation'&&<>
 <div className="field"><label htmlFor="routing-test-course">使用课程（可选）</label>{store.courses.length>8&&<input aria-label="搜索测试课程" placeholder="搜索课程" value={testCourseQuery} onChange={e=>setTestCourseQuery(e.target.value)}/>}
 <select id="routing-test-course" aria-label="测试课程" value={testCourse} onChange={e=>{setTestCourse(e.target.value);setResult('')}}><option value="">不指定课程</option>{invalidTestCourse&&<option value={testCourse} disabled>课程已删除</option>}{testCourses.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
 <label className="field routing-preview-wide">教学场景<select aria-label="测试场景" value={testScene} onChange={e=>{setTestScene(e.target.value as typeof testScene);setResult('')}}>{routingScenes.map(s=><option key={s} value={s}>{tr(s)}</option>)}</select></label>
 <label className="field routing-preview-wide">模拟问题<textarea maxLength={2000} value={testText} placeholder="例如：请逐步推导这个公式。留空按普通问答测试。" onChange={e=>{setTestText(e.target.value);setResult('')}}/></label>
 </>}
 </div>
 <details className="routing-preview-advanced"><summary><span>高级设置</span>{(testKind!=='conversation'||testImage)&&<small>{testKind==='conversation'?'包含图片':tr(mediaTaskLabels[testKind])}</small>}</summary>
 <label className="field">使用哪份配置<select aria-label="验证配置来源" value={previewSource} onChange={e=>setPreviewSource(e.target.value as 'saved'|'draft')}><option value="saved">已保存配置</option><option value="draft" disabled={conflict||!!validation.length}>当前草稿{conflict||validation.length?'（请先修正问题）':''}</option></select></label>
 <label className="field">模拟任务类型<select aria-label="验证类型" value={testKind} onChange={e=>{setTestKind(e.target.value as typeof testKind);setTestImage(false);setResult('')}}><option value="conversation">对话与图片理解</option>{mediaTasks.map(t=><option key={t} value={t}>{tr(mediaTaskLabels[t])}</option>)}</select></label>
 {testKind==='conversation'?<label className="source"><input type="checkbox" checked={testImage} onChange={e=>{setTestImage(e.target.checked);setResult('')}}/>模拟用户上传图片</label>:<p className="muted">媒体任务仅检查模型选择和白名单，不检查余额。</p>}
 <small className="muted">{tr("有未保存修改时，可选择当前草稿预览效果。")}</small></details>
 {!eligibleUsers.length&&<p role="status">暂无启用的学生或教师账号可供模拟。</p>}
 {eligibleUsers.length>0&&!validTestUser&&<p className="muted" role="status">请选择有效的学生或教师账号。</p>}
 {invalidTestCourse&&<p className="muted" role="status">所选课程已删除，请重新选择或选择不指定课程。</p>}
 {invalidPreviewSource&&<p className="muted" role="status">草稿已失效，请在高级设置中切换至已保存配置。</p>}
 <div className="routing-preview-footer"><small className="muted">仅模拟，不调用模型或扣积分</small><button className="primary routing-preview-submit" disabled={!validTestUser||invalidTestCourse||invalidPreviewSource} onClick={check}>查看选模结果</button></div>
 {result&&<div ref={previewResultRef} className={'routing-preview-result'+(typeof result==='string'?' is-error':'')} role="status">
  {typeof result!=='string'?<><small>已选中模型</small><div className="routing-preview-model"><strong>{result.model}</strong><span>{tr(result.location)}</span></div>
   {result.details.map((part,i)=><p key={i}>{tr(part)}</p>)}</>:<><strong>未能选中模型</strong><p>{tr(result)}</p></>}
 </div>}
 </section></div></div>}
 {editing&&<div className="overlay" onClick={requestClose}><div className="modal" ref={dialog} role="dialog" aria-modal="true" aria-label="设置模型分配" onClick={e=>e.stopPropagation()}><h2>设置 · {editing.name}</h2><p className="muted">选择使用的模型，或在下拉框中恢复默认规则。应用后需保存配置。</p><label className="field">指定模型<select value={editing.model||''} onChange={e=>setEditing({...editing,model:+e.target.value})}>{options}</select></label>{tab==='courses'&&<label className="source"><input type="checkbox" checked={editing.sensitive} onChange={e=>setEditing({...editing,sensitive:e.target.checked})}/>敏感课程仅使用本地模型</label>}
 {editing.sensitive&&editing.model===0&&<p role={inheritedLocal?undefined:'alert'} className="muted">{inheritedLocal?'所有场景的继承模型均为本地接口。':'部分场景未配置本地模型，请为敏感课程单独指定本地模型。'}</p>}
 {!editingExists&&<p role="alert">分配对象已删除，请关闭窗口。</p>}
 {!!editing.model&&!editingModel&&<p role="alert">所选模型已失效，请重新选择。</p>}
 {editing.sensitive&&editing.model>0&&!isLocalConnection(modelConnection(editingModel||{provider:''}))&&<p role="alert">敏感课程指定的模型必须为本地接口。</p>}
 <div className="modal-actions"><button onClick={requestClose}>取消</button><button className="primary" onClick={applyRow} disabled={!editingValid}>应用到草稿</button></div></div></div>}
 </section>
}
