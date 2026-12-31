import {providerCall} from './provider-storage';
import {publishWorkspace} from './workspace-settings';
import {translate as tr, formatMessage} from './i18n';
import {useEffect,useRef,useState} from 'react';
import {RoutingTabs,RoutingPanel} from './routing-tabs';
import type {RoutingTab} from './routing-tabs';
import type {Course,Store,User} from './identity';
import {courseDisplayLabel,scopedCourseGroup} from './course-display';
import {routingFor,routingScenes,saveRouting,previewConversationRoute,routingReferenceIssues,pruneRoutingReferences} from './model-routing';
import {smartGroupLabels,automaticTextModels,emptySmartRouting,smartGroups} from './smart-model-routing';
import type {ModelRouting} from './model-routing';
import {configuredModel,isLocalConnection,modelConnection,testModelConnection} from './model-connection';
import {canManageAdminPage} from './admin-roles';
import {supportsText} from './model-capabilities';
import {providerKey,serverModel,serverChat,refreshProviders} from './provider-catalog';
import {authorizeToken,settleToken} from './token-accounting';
import {persistEditorStore} from './local-persistence';
import {ModelTestResponse} from './model-test-response';
import './model-routing-panel.css';
import {SmartRoutingEditor} from './smart-routing-editor';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {textFallbacks} from './model-failover';
import {CapabilityRouteEditor} from './capability-route-editor';
import {RoutingUserEditor} from './routing-user-editor';
import {automaticMediaModels} from './capability-routing';
import {mediaTasks,mediaTaskLabels} from './media-billing';

const routingSnapshot=(r:ModelRouting)=>JSON.stringify({...r,automaticRouting:!!r.automaticRouting});
type PreviewResult=string|{model:string;location:string;details:string[];answer?:string;points?:number};
type ModelAssignmentClass={id:number;label:string;model:number;sensitive:boolean};
type ModelAssignmentRow={id:string;scope:'courses'|'products';name:string;model:number;sensitive:boolean;courseIds?:number[];classRows?:ModelAssignmentClass[];mixed?:boolean};

export function ModelRoutingPanel({store,user,setStore,notify,onModels,leaveGuard}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void;onModels:()=>void;leaveGuard?:{current:(()=>boolean)|null}}){
 const [activeTab,setActiveTab]=useState<RoutingTab>('basic');
 const [previewOpen,setPreviewOpen]=useState(false);
 const closePreview=()=>{if(!store.school){testAbort.current?.abort();testAbort.current=undefined;setBusy(false)}setPreviewOpen(false)};
 const previewDialog=useDialogKeyboard(previewOpen,closePreview);
 const previewResultRef=useRef<HTMLDivElement>(null);
 const [previewSource,setPreviewSource]=useState<'saved'|'draft'>('saved');
 const [draft,setDraft]=useState<ModelRouting>(()=>structuredClone(routingFor(store)));
 const baseline=useRef(routingSnapshot(routingFor(store)));
 const [tab,setTab]=useState<'all'|'courses'|'products'>('all'),[query,setQuery]=useState(''),[filter,setFilter]=useState('all'),[pageNo,setPageNo]=useState(1);
 const [selectedRows,setSelectedRows]=useState<string[]>([]),[bulkModel,setBulkModel]=useState('');
 const [editing,setEditing]=useState<{id:string;scope:'courses'|'products';name:string;model:number;sensitive:boolean;courseIds?:number[];groupMode?:boolean;modelMixed?:boolean;baselineModel?:number;baselineSensitive?:boolean}|null>(null),[backup,setBackup]=useState('');
 const [testUser,setTestUser]=useState(()=>{const route=routingFor(store),users=store.users.filter(u=>u.status==='启用'&&['学生端','教师端'].includes(u.role));return (route.restrictUsers?users.find(u=>route.allowedUserIds.includes(u.id)):undefined)?.id||users.find(u=>u.role==='教师端')?.id||users[0]?.id||''}),[testCourse,setTestCourse]=useState(''),[testScene,setTestScene]=useState<typeof routingScenes[number]>('通用对话'),[result,setResult]=useState<PreviewResult>('');
 const [testText,setTestText]=useState('你好，请用两句话介绍你能提供的帮助。'),[testUserQuery,setTestUserQuery]=useState(''),[testCourseQuery,setTestCourseQuery]=useState(''),[busy,setBusy]=useState(false);
 const testAbort=useRef<AbortController|undefined>(undefined);
 const receiptSlot='avatar:school-route-trial:'+JSON.stringify([store.school?.school,user.id]);
 const [trial,setTrial]=useState<string>(()=>{try{return store.school?sessionStorage.getItem(receiptSlot)||'':''}catch{return ''}});
 const [complete,setComplete]=useState(false),[canCancel,setCanCancel]=useState(false);
 async function recoverTrial(cancel=false){
  if(!trial||busy||testAbort.current)return;const controller=new AbortController();testAbort.current=controller;setBusy(true);
  try{const r=await providerCall<{trialState:string;text?:string;model:string;inputTokens:number;outputTokens:number;truncated?:boolean}>(user.id,cancel?'trial-cancel':'trial-status',{id:trial},controller.signal);
   setCanCancel(r.trialState==='not-recorded');
   if(r.trialState!=='succeeded'){setComplete(r.trialState==='rejected-before-dispatch');setResult(r.trialState==='rejected-before-dispatch'?'已确认未派发，可以重新检查配置。':r.trialState==='not-recorded'?'服务器尚无记录。可取消此编号，阻止迟到的请求。':'结果待核对；不会重新请求模型。');return}
   setResult({model:r.model,location:'服务端',details:['已核对服务器回执 · 输入 '+r.inputTokens+' / 输出 '+r.outputTokens+' tokens',...(r.truncated?['回答因长度上限截断，未自动续写。']:[])],answer:r.text||'已完成，本次回答正文已过期。'});setComplete(true)
  }catch(e){if((e as {trialState?:string})?.trialState==='rejected-before-dispatch')setComplete(true);setResult(e instanceof Error?e.message:'尚未收到服务端回执；不会重发模型请求。')}finally{testAbort.current=undefined;setBusy(false)}
 }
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
 function requestClose(){const modelChanged=!!editing&&(editing.baselineModel===-1?!editing.modelMixed:editing.model!==editing.baselineModel);if(editing&&(modelChanged||!editing.groupMode&&editing.sensitive!==editing.baselineSensitive)&&!window.confirm('放弃窗口中尚未应用的修改？'))return;closeEdit()}
 const dialog=useDialogKeyboard(!!editing,requestClose);
 const options=<><option value="">{editing?.scope==='courses'?(draft.automaticRouting?'使用全自动选模':'继承场景 / 默认配置'):'使用服务绑定模型'}</option>{models.map(m=><option key={m.id} value={m.id}>{m.provider} · {m.name}</option>)}</>;
 const eligibleUsers=store.users.filter(u=>u.status==='启用'&&['学生端','教师端'].includes(u.role));
 const testUsers=eligibleUsers.filter(u=>u.id===testUser||[u.name,u.id].join(' ').toLowerCase().includes(testUserQuery.trim().toLowerCase()));
 const testCourses=store.courses.filter(c=>String(c.id)===testCourse||[courseDisplayLabel(store,c),String(c.id)].join(' ').toLowerCase().includes(testCourseQuery.trim().toLowerCase()));
 const validTestUser=eligibleUsers.some(u=>u.id===testUser);
 const invalidTestCourse=!!testCourse&&!store.courses.some(c=>c.id===+testCourse);
 const invalidPreviewSource=previewSource==='draft'&&(conflict||!!validation.length);
 const courseGroups=Array.from(store.courses.reduce((groups,c)=>{const key=scopedCourseGroup(c,!!store.school);groups.set(key,[...(groups.get(key)||[]),c]);return groups},new Map<string,Course[]>()).entries());
 const courseRows:ModelAssignmentRow[]=courseGroups.map(([key,group])=>{const classRows=[...new Map(group.map(c=>[c.id,{id:c.id,label:courseDisplayLabel(store,c),model:draft.courseModels?.[c.id]||0,sensitive:draft.sensitiveCourseIds.includes(c.id)}])).values()],values=[...new Set(classRows.map(c=>c.model))],mixed=values.length>1;return {id:classRows.length>1?'course-group:'+key:'course:'+classRows[0].id,scope:'courses',name:group[0].name,model:mixed?-1:values[0]||0,sensitive:classRows.some(c=>c.sensitive),courseIds:classRows.map(c=>c.id),classRows,mixed}});
 const serviceRows:ModelAssignmentRow[]=(store.platformServices||[]).map(p=>({id:'service:'+p.id,scope:'products',name:p.name,model:draft.productModels?.[p.id]||0,sensitive:false}));
 const rows=tab==='courses'?courseRows:tab==='products'?serviceRows:[...courseRows,...serviceRows];
 const filtered=rows.filter(r=>(r.name+' '+(r.classRows||[]).map(c=>c.label).join(' ')).toLowerCase().includes(query.trim().toLowerCase())&&(filter==='all'||filter==='custom'&&(r.model>0||r.mixed)||filter==='default'&&!r.model&&!r.mixed||filter==='sensitive'&&r.scope==='courses'&&r.sensitive));
 const pages=Math.max(1,Math.ceil(filtered.length/10)),currentPage=Math.min(pageNo,pages);
 const visibleRows=filtered.slice((currentPage-1)*10,currentPage*10);
 const selectedValid=selectedRows.filter(id=>rows.some(r=>r.id===id));
 const allVisibleSelected=!!visibleRows.length&&visibleRows.every(r=>selectedValid.includes(r.id));
 const bulkTarget=bulkModel==='inherit'?undefined:models.find(m=>m.id===+bulkModel);
 const sensitiveSelected=rows.some(r=>r.scope==='courses'&&selectedValid.includes(r.id)&&r.sensitive);
 const bulkLocalSafe=bulkModel==='inherit'?(draft.automaticRouting?automaticTextModels(store,'general',true).length>0:routingScenes.every(scene=>{
  const id=draft.scenes[scene]??draft.defaultModelId;const model=models.find(m=>m.id===id);return !!model&&isLocalConnection(modelConnection(model));
 })):!!bulkTarget&&isLocalConnection(modelConnection(bulkTarget));
 const bulkChanges=selectedValid.some(id=>{const row=rows.find(r=>r.id===id);return bulkModel==='inherit'?!!row?.model:row?.model!==bulkTarget?.id});
 const bulkAllowed=!!selectedValid.length&&!!bulkModel&&(bulkModel==='inherit'||!!bulkTarget)&&bulkChanges&&(!sensitiveSelected||bulkLocalSafe);
 function changeObjectTab(next:'all'|'courses'|'products'){setTab(next);setQuery('');setFilter('all');setPageNo(1);setSelectedRows([]);setBulkModel('')}
 function applyBulk(){
  if(!bulkAllowed)return;
  const courseMap:Record<string,number>={...(draft.courseModels||{})},productMap:Record<string,number>={...(draft.productModels||{})};
  selectedValid.forEach(id=>{const row=rows.find(item=>item.id===id);if(!row)return;if(row.scope==='courses')for(const courseId of row.courseIds||[]){if(bulkTarget)courseMap[courseId]=bulkTarget.id;else delete courseMap[courseId]}else{const productId=id.slice('service:'.length);if(bulkTarget)productMap[productId]=bulkTarget.id;else delete productMap[productId]}});
  patch({courseModels:courseMap,productModels:productMap});setSelectedRows([]);setBulkModel('');notify('批量设置已应用到草稿，请保存配置。');
 }
 function reset(){if(dirty&&!window.confirm('放弃尚未保存的修改并恢复已保存配置？'))return;const value=structuredClone(routingFor(store));baseline.current=routingSnapshot(value);setDraft(value);setResult('');setBackup('');setSelectedRows([]);setBulkModel('');notify('已恢复已保存的配置。')}
 async function save(){
  if(conflict||validation.length)return;
  if(!draft.automaticRouting&&draft.defaultModelId!==routingFor(store).defaultModelId){
   const inherited=store.courses.filter(c=>!draft.courseModels?.[c.id]&&routingScenes.some(scene=>!draft.scenes[scene])).length;
   if(!window.confirm(formatMessage('routingDefaultWarning',{count:inherited})))return;
  }
  let next=saveRouting(store,user,draft,'场景路由');if(next===store){notify('保存失败，请检查模型及授权配置。');return}
  if(store.school){
   try{next=await publishWorkspace(store,next,'routing')}
   catch(e){notify(e instanceof Error?e.message:'配置发布失败，请核对。');return}
  }
  baseline.current=routingSnapshot(routingFor(next));setDraft(structuredClone(routingFor(next)));setStore(next);setResult('');setSelectedRows([]);setBulkModel('');notify('模型分配已保存。');
 }
 const editingExists=!!editing&&rows.some(r=>r.id===editing.id);
 const editingModel=!editing?.model?undefined:models.find(m=>m.id===editing.model);
 const originalEdit=editing&&rows.find(r=>r.id===editing.id);
 const editChanged=!!editing&&!!originalEdit&&(!editing.modelMixed&&editing.model!==editing.baselineModel||!editing.groupMode&&editing.sensitive!==editing.baselineSensitive);
 const inheritedLocal=draft.automaticRouting?automaticTextModels(store,'general',true).length>0:routingScenes.every(scene=>{
  const model=models.find(m=>m.id===(draft.scenes[scene]??draft.defaultModelId));
  return !!model&&isLocalConnection(modelConnection(model));
 });
 const sensitiveLocal=editing?.model?!!editingModel&&isLocalConnection(modelConnection(editingModel)):inheritedLocal;
 const editingValid=editingExists&&editChanged&&(!editing?.modelMixed||!editing.groupMode)&&(!editing?.model||!!editingModel)&&(!editing?.sensitive||sensitiveLocal);
 function openRow(row:ModelAssignmentRow,courseId?:number){const courseIds=row.scope==='courses'?(courseId===undefined?row.courseIds||[]:[courseId]):undefined,values=courseIds?.map(id=>draft.courseModels?.[id]||0)||[row.model],baselineModel=new Set(values).size>1?-1:values[0]||0,sensitiveValues=courseIds?.map(id=>draft.sensitiveCourseIds.includes(id))||[row.sensitive],classLabel=courseId===undefined?undefined:row.classRows?.find(c=>c.id===courseId)?.label;setEditing({id:row.id,scope:row.scope,name:classLabel?`${row.name} · ${classLabel}`:row.name,model:baselineModel<0?0:baselineModel,sensitive:sensitiveValues.every(Boolean),courseIds,groupMode:!!courseIds&&courseIds.length>1,modelMixed:baselineModel<0,baselineModel,baselineSensitive:sensitiveValues.every(Boolean)})}
 function applyRow(){if(!editing||!editingValid)return;
  if(editing.scope==='courses'){const courseModels={...(draft.courseModels||{})},sensitiveCourseIds=new Set(draft.sensitiveCourseIds);for(const id of editing.courseIds||[]){if(!editing.modelMixed){if(editing.model)courseModels[id]=editing.model;else delete courseModels[id]}if(!editing.groupMode){if(editing.sensitive)sensitiveCourseIds.add(id);else sensitiveCourseIds.delete(id)}}patch({courseModels,sensitiveCourseIds:[...sensitiveCourseIds]})}
  else{const productModels={...(draft.productModels||{})},productId=editing.id.slice('service:'.length);if(editing.model)productModels[productId]=editing.model;else delete productModels[productId];patch({productModels})}closeEdit();
 }
 function move(i:number,delta:number){const ids=[...failover.modelIds];[ids[i],ids[i+delta]]=[ids[i+delta],ids[i]];setFail({modelIds:ids})}
 async function check(){const u=eligibleUsers.find(u=>u.id===testUser);if(busy||testAbort.current)return;if(store.school&&trial){await recoverTrial();return}if(!u||invalidTestCourse){setResult('请检查模拟身份和课程。');return}
  if(previewSource==='draft'&&(validation.length||conflict)){setResult('草稿存在待处理问题，请先修正配置。');return}
  const source=previewSource==='draft'?{...store,modelRouting:draft}:store;
  const courseId=testCourse?+testCourse:undefined;
  const r=previewConversationRoute(source,u,testScene,{text:testText,hasImage:false},courseId);
  if(r.error){setResult(r.error);return}
  if(r.modelId===undefined){setResult('没有符合本次请求的模型。');return}
  const model=source.models.find(m=>m.id===r.modelId);
  const connection=model&&modelConnection(model);
  if(!model||!connection){setResult('路由选中的模型接入配置不可用。');return}
  const authorization=authorizeToken(store,user,model.id,'模型路由测试','平台');
  if(!store.school&&!authorization){setResult('模型路由已选中，但模型未配置有效的平台计费费率，无法发送实际测试。');return}
  const controller=new AbortController();testAbort.current=controller;setBusy(true);setResult('正在请求模型回答…');
  try{
   if(store.school){
    if(!canManageAdminPage(store,user,'模型管理')||store.workspaceRevision===undefined)throw Error('请先读取有管理权限的学校模型目录。');
    await refreshProviders(user.id,controller.signal);
    const provider=serverModel(user.id,model);if(!provider)throw Error('学校模型试调只能使用已配置的服务端供应商。');
    const id=crypto.randomUUID();sessionStorage.setItem(receiptSlot,id);setTrial(id);setComplete(false);setCanCancel(false);
    const answer=await providerCall<{text:string;model:string;inputTokens:number;outputTokens:number;truncated?:boolean}>(user.id,'trial',{id,modelId:model.id,revision:store.workspaceRevision,model:model.name,provider:provider.name,system:'',input:testText},controller.signal);
    setResult({model:answer.model,location:r.local?'本地':'外部',details:['服务端回执 · 输入 '+answer.inputTokens+' / 输出 '+answer.outputTokens+' tokens',...(answer.truncated?['回答因长度上限截断，未自动续写。']:[])],answer:answer.text});setComplete(true);return;
   }
   if(!authorization)throw Error('没有有效费率。');
   let routedProvider=serverModel(user.id,model);
   const clientKey=providerKey(user.id,model);
   if(!routedProvider&&!clientKey&&!isLocalConnection(connection)){
    await refreshProviders(user.id,controller.signal);
    if(controller.signal.aborted)return;
    routedProvider=serverModel(user.id,model);
    if(!routedProvider)throw Error('未检测到已保存到服务端的供应商 API Key。请在模型管理中保存该供应商密钥后重试。');
   }
   const answer=routedProvider?await serverChat(user.id,model,'',testText,controller.signal):await testModelConnection(connection,model.name,clientKey,testText,controller.signal);
   if(controller.signal.aborted)return;
   const settled=settleToken(store,user,authorization,answer);
   if(settled===store)throw Error('模型已返回，但用量记录未能保存；请检查费率和平台用量配置。');
   persistEditorStore(settled,store);setStore(settled);
   const backups=textFallbacks(source,r.modelId,courseId,false,false);
  const routeLabel=r.source==='automatic'?(r.fallbackToGeneral?'复杂推理未匹配，使用普通问答模型':formatMessage('routingAutomatic',{group:tr(smartGroupLabels[r.group!])})):r.source==='smart'?formatMessage('routingSmart',{group:tr(smartGroupLabels[r.group!])}):r.source==='capability'?'图片理解能力配置':r.source==='pinned'?'课程单独指定':'场景或默认配置';
   setResult({model:answer.model||model.name,location:r.local?'本地':'外部',details:[routeLabel,backups.length?formatMessage('routingBackups',{names:backups.map(m=>m.name).join(', ')}):'无适用备用'],answer:answer.text,points:settled.tokenUsage?.find(x=>x.id===authorization.id)?.points});
  }catch(error){if(!controller.signal.aborted){if((error as {trialState?:string})?.trialState==='rejected-before-dispatch')setComplete(true);setResult(error instanceof Error?error.message:'模型请求失败。')}}
  finally{if(!controller.signal.aborted){setBusy(false);testAbort.current=undefined}}
 }
 function openPreview(){
  if(store.school&&(trial||busy)){setPreviewOpen(true);return}
  const sourceRouting=dirty&&!conflict&&!validation.length?draft:routingFor(store);
  const representative=sourceRouting.restrictUsers?eligibleUsers.find(u=>sourceRouting.allowedUserIds.includes(u.id)):undefined;
  setTestUser(representative?.id||eligibleUsers.find(u=>u.role==='教师端')?.id||eligibleUsers[0]?.id||'');
  setTestCourse('');setTestScene('通用对话');setTestText('你好，请用两句话介绍你能提供的帮助。');setResult('');setBusy(false);setPreviewSource(sourceRouting===draft?'draft':'saved');setPreviewOpen(true);
 }
 useEffect(()=>{
  if(!leaveGuard||(!dirty&&!conflict))return;
  const guard=()=>window.confirm('当前场景路由有未保存修改，离开后将丢失。是否离开？');
  leaveGuard.current=guard;return ()=>{if(leaveGuard.current===guard)leaveGuard.current=null};
 },[leaveGuard,dirty,conflict]);
 return <section className="model-allocation"><div className="course-list-toolbar"><div><h2>分配设置</h2><p className="muted">先设置默认文本模型，再按需要为课程、资源广场官方分身或教学场景指定模型。</p></div>
 <div className="actions"><button onClick={openPreview}>路由与回答测试</button>{dirty&&!conflict&&<span className="routing-unsaved" role="status">有未保存修改</span>}{(dirty||conflict)&&<button onClick={reset}>放弃修改</button>}<button className="primary" disabled={!dirty||conflict||!!validation.length} onClick={save}>保存配置</button></div></div>
 <section className="routing-section"><h3>选模方式</h3><label className="source"><input type="checkbox" checked={!!draft.automaticRouting} onChange={e=>patch({automaticRouting:e.target.checked})}/>全自动选模</label>
 <p className="muted">{draft.automaticRouting?'根据请求类型从已启用、已接入的模型中自动选择。新增模型会自动参与，课程与资源广场官方分身的单独指定仍优先。媒体生成按对应类型预选模型，提交前可查看费率。':'手动指定默认模型、场景和候选顺序。'}</p></section>
 {conflict&&<p role="alert">配置已在其他页面更新，请重置后重新修改。</p>}
 {!!validation.length&&<div role="alert"><strong>保存前请处理以下问题</strong><ul>{validation.map(i=><li key={i}>{tr(i)}</li>)}</ul></div>}
 {!!blockedSensitive.length&&<div role="alert"><p>{formatMessage('routingSensitiveWarning',{count:blockedSensitive.length})}</p><button onClick={()=>{setActiveTab('assignments');setTab('courses');setQuery('');setFilter('sensitive');setPageNo(1);setSelectedRows([]);setBulkModel('')}}>查看敏感课程</button></div>}
 {!!issues.length&&<div><button onClick={()=>{if(window.confirm('移除失效引用后，部分课程或服务可能恢复继承，备用切换也可能关闭。仅修改草稿，是否继续？'))setDraft(d=>pruneRoutingReferences(store,d))}}>从草稿移除失效配置</button></div>}
 <RoutingTabs active={activeTab} onChange={setActiveTab}/>
 <RoutingPanel id="basic" active={activeTab}>{draft.automaticRouting?<section className="routing-section"><h3>自动选择规则</h3>
 <label className="source"><input type="checkbox" checked={draft.smartRouting?.preferLowCost??true} onChange={e=>patch({smartRouting:{...(draft.smartRouting||emptySmartRouting()),preferLowCost:e.target.checked}})}/>优先选择已填写成本较低的文本模型</label>
 <p className="muted">{(draft.smartRouting?.preferLowCost??true)?'按模型目录中的输入与输出成本以 3∶1 估算。未填写成本的模型排在已填写的模型之后。':'文本模型按目录编号顺序选择。'}媒体生成按所选类型的积分费率预选。</p>
 <label className="source"><input type="checkbox" checked={!!failover.platformProducts} onChange={e=>setFail({platformProducts:e.target.checked})}/>允许资源广场官方分身自动故障切换</label>
 <p className="muted">{tr("课程文本请求失败时自动尝试其他符合条件的模型。超时可能已产生费用。敏感课程仅使用本地模型，媒体请求提交后不自动重试。")}</p>
 {!models.length&&<p role="status">暂无已接入的文本模型。{canManageAdminPage(store,user,'模型管理')&&<button onClick={openModels}>前往模型目录</button>}</p>}</section>:<>
 <div className="routing-basics"><section className="training-table routing-default"><div className="routing-kicker">01 · 基础设置</div><h3>默认文本模型</h3><label className="field">文本默认模型<select value={draft.defaultModelId||''} onChange={e=>changeDefault(+e.target.value||undefined)}><option value="">请选择默认模型</option>{draft.defaultModelId&&!models.some(m=>m.id===draft.defaultModelId)&&<option value={draft.defaultModelId}>已失效模型</option>}{models.map(m=><option key={m.id} value={m.id}>{m.provider} · {m.name}</option>)}</select></label>
 <p className="muted">{tr("课程没有单独指定模型或教学场景模型时，使用此模型。资源广场官方分身未单独指定时使用分身绑定的模型。")}</p>
 {!models.length&&<p role="status">暂无可用文本模型。{canManageAdminPage(store,user,'模型管理')&&<button onClick={openModels}>前往模型目录</button>}</p>}</section>
 <section className="training-table routing-failover"><div className="routing-kicker">02 · 可选设置</div><h3>故障自动切换</h3><label className="source"><input type="checkbox" disabled={!failover.enabled&&!models.some(m=>m.id!==draft.defaultModelId)} checked={failover.enabled} onChange={e=>setFail({enabled:e.target.checked})}/>启用文本故障自动切换</label>
 <p className="muted">连接失败、超时、限流或服务端异常时依次尝试备用模型。超时请求可能已产生费用。</p>{!failover.enabled&&!models.some(m=>m.id!==draft.defaultModelId)&&<p className="muted">需要另一个可用模型才能启用备用切换。{canManageAdminPage(store,user,'模型管理')&&<button onClick={openModels}>前往模型目录</button>}</p>}
 {failover.enabled&&<><p>主模型使用当前分配结果，备用模型按以下顺序尝试。</p>
 {failover.modelIds.map((id,i)=><div className="course-list-toolbar" key={id}><span>{i+1}. {store.models.find(m=>m.id===id)?.name||'已失效模型'}</span><div className="actions"><button disabled={i===0} onClick={()=>move(i,-1)}>上移</button><button disabled={i===failover.modelIds.length-1} onClick={()=>move(i,1)}>下移</button><button onClick={()=>setFail({modelIds:failover.modelIds.filter(x=>x!==id)})}>移除</button></div></div>)}
 {failover.modelIds.length<3&&<div className="course-filters"><select aria-label="添加备用模型" value={backup} onChange={e=>setBackup(e.target.value)}><option value="">选择备用模型</option>{models.filter(m=>m.id!==draft.defaultModelId&&!failover.modelIds.includes(m.id)).map(m=><option key={m.id} value={m.id}>{m.provider} · {m.name}</option>)}</select>
 <button disabled={!backup||+backup===draft.defaultModelId||!models.some(m=>m.id===+backup)||failover.modelIds.includes(+backup)} onClick={()=>{setFail({modelIds:[...failover.modelIds,+backup]});setBackup('')}}>添加备用</button></div>}
 <small className="muted">最多设置 3 个备用。默认模型不会出现在备用候选中。</small>
 <label className="field">单次等待时间<select value={failover.timeoutSeconds} onChange={e=>setFail({timeoutSeconds:+e.target.value})}>{[15,30,60].map(n=><option key={n} value={n}>{n} 秒</option>)}</select></label>
 <label className="source"><input type="checkbox" checked={failover.platformProducts} onChange={e=>setFail({platformProducts:e.target.checked})}/>允许资源广场官方分身服务使用备用模型</label><small className="muted">备用模型的回答可能不同。敏感课程仅使用本地模型；官方分身服务默认使用自己的绑定模型。</small></>}</section></div><details className="routing-advanced"><summary>教学场景高级设置</summary><div><h3>教学场景设置</h3><p className="muted">课程单独指定优先于场景设置，场景未指定时使用默认模型。</p>{routingScenes.map(scene=><label className="field" key={scene}>{tr(scene)}<select value={draft.scenes[scene]||''} onChange={e=>{const scenes={...draft.scenes};if(e.target.value)scenes[scene]=+e.target.value;else delete scenes[scene];patch({scenes})}}><option value="">使用默认文本模型</option>{models.map(m=><option key={m.id} value={m.id}>{m.provider} · {m.name}</option>)}</select></label>)}</div></details>
 <CapabilityRouteEditor value={draft.capabilityRoutes} models={store.models} onChange={capabilityRoutes=>patch({capabilityRoutes})}/></>}
 </RoutingPanel>
 <RoutingPanel id="smart" active={activeTab}>{draft.automaticRouting?<section className="routing-section"><h3>自动匹配能力</h3><div className="smart-order-grid">{smartGroups.map(group=>{
  const candidates=automaticTextModels(store,group,false,false,draft.smartRouting?.preferLowCost??true);
  return <article className="smart-order" key={group}><header className="smart-order-head"><h4>{tr(smartGroupLabels[group])}</h4><span className="smart-order-count">{formatMessage('routingCandidateCount',{count:candidates.length})}</span></header>
   {candidates.length?<><div className="smart-order-primary"><small>{tr('当前首选')}</small><strong>{candidates[0].provider} · {candidates[0].name}</strong></div><p className="smart-order-note">{formatMessage('routingBackupCount',{count:Math.max(0,candidates.length-1)})}</p><details><summary>{tr('查看候选顺序')}</summary><ol>{candidates.map((m,index)=><li key={m.id}><span className={index===0?'is-primary':''}>{index===0?tr('首选'):formatMessage('routingBackupIndex',{index})}</span><div><b>{m.provider} · {m.name}</b></div></li>)}</ol></details></>:<div className="smart-order-empty"><p className="muted">{group==='reasoning'?'无推理模型时会回退到普通问答模型。':'当前没有符合能力要求的已接入模型。'}</p>{canManageAdminPage(store,user,'模型管理')&&<button type="button" onClick={openModels}>{tr('前往模型目录')}</button>}</div>}</article>
 })}</div><h3>媒体生成</h3><div className="smart-order-grid">{mediaTasks.map(task=>{
  const candidates=automaticMediaModels(store,task);
  return <article className="smart-order" key={task}><header className="smart-order-head"><h4>{tr(mediaTaskLabels[task])}</h4><span className="smart-order-count">{formatMessage('routingCandidateCount',{count:candidates.length})}</span></header>
   {candidates.length?<><div className="smart-order-primary"><small>{tr('当前首选')}</small><strong>{candidates[0].provider} · {candidates[0].name}</strong><small>{formatMessage('routingMediaRate',{rate:candidates[0].mediaBilling?.rates[task]??'',unit:tr(task==='image-generation'?'张':'秒')})}</small></div>{candidates.length>1&&<p className="smart-order-note">{formatMessage('routingBackupCount',{count:candidates.length-1})}</p>}<details><summary>{tr('查看候选顺序')}</summary><ol>{candidates.map((m,index)=><li key={m.id}><span className={index===0?'is-primary':''}>{index===0?tr('首选'):formatMessage('routingBackupIndex',{index})}</span><div><b>{m.provider} · {m.name}</b><small>{formatMessage('routingMediaRate',{rate:m.mediaBilling?.rates[task]??'',unit:tr(task==='image-generation'?'张':'秒')})}</small></div></li>)}</ol></details></>:<div className="smart-order-empty"><p className="muted">{tr('暂无可用模型')}</p>{canManageAdminPage(store,user,'模型管理')&&<button type="button" onClick={openModels}>{tr('前往模型目录')}</button>}</div>}</article>
 })}</div><p className="muted">自动读取模型目录。复杂推理无匹配时使用普通问答模型，图片理解需要支持传图的模型。媒体按积分费率从低到高预选。</p>
 {canManageAdminPage(store,user,'模型管理')&&<button onClick={openModels}>前往模型目录</button>}</section>:<SmartRoutingEditor value={draft.smartRouting} models={store.models} onChange={smartRouting=>patch({smartRouting})} onModels={canManageAdminPage(store,user,'模型管理')?openModels:undefined}/>}</RoutingPanel>
 <RoutingPanel id="assignments" active={activeTab}><section className="training-table routing-exceptions"><div className="routing-kicker">03 · 按需设置</div><h3>课程与服务单独分配</h3><p className="muted">课程按课程组汇总，统一设置会应用到组内各班；列表中也可按班级单独设置。未单独指定的课程继续使用教学场景或默认模型。资源广场官方分身服务仅在需要覆盖分身绑定模型时设置。</p><div className="course-filters routing-filters"><label className="field">对象范围<select aria-label="分配对象范围" value={tab} onChange={e=>changeObjectTab(e.target.value as 'all'|'courses'|'products')}><option value="all">全部对象</option><option value="courses">课程</option><option value="products">资源广场官方分身服务</option></select></label><label className="field">搜索<input aria-label="搜索分配对象" placeholder={tab==='all'?'搜索课程、班级或服务':tab==='courses'?'搜索课程或班级':'搜索服务名称'} value={query} onChange={e=>{setQuery(e.target.value);setPageNo(1)}}/></label><label className="field">分配状态<select aria-label="分配状态" value={filter} onChange={e=>{setFilter(e.target.value);setPageNo(1)}}><option value="all">全部状态</option><option value="custom">单独指定</option><option value="default">继承配置</option>{tab!=='products'&&<option value="sensitive">含敏感班级</option>}</select></label></div>
 <div className="routing-bulk"><button disabled={!visibleRows.length} onClick={()=>setSelectedRows(ids=>allVisibleSelected?ids.filter(id=>!visibleRows.some(r=>r.id===id)):[...new Set([...ids,...visibleRows.map(r=>r.id)])])}>{allVisibleSelected?'取消选择本页':'选择本页'}</button>
 {selectedValid.length>0&&<><span>已选 {selectedValid.length} 项{selectedValid.filter(id=>!visibleRows.some(r=>r.id===id)).length>0&&<small className="muted">（含 {selectedValid.filter(id=>!visibleRows.some(r=>r.id===id)).length} 项不在本页）</small>}</span><select aria-label="批量分配模型" value={bulkModel} onChange={e=>setBulkModel(e.target.value)}><option value="">选择批量操作</option><option value="inherit">恢复继承</option>{models.map(m=><option key={m.id} value={m.id}>{m.provider} · {m.name}</option>)}</select>
 <button disabled={!bulkAllowed} onClick={applyBulk}>应用到草稿</button><button onClick={()=>{setSelectedRows([]);setBulkModel('')}}>清空选择</button>
 {bulkModel&&!bulkChanges&&<small className="muted">所选项目已使用该配置。</small>}
 {sensitiveSelected&&bulkModel&&!bulkLocalSafe&&<small>敏感课程须使用本地模型，继承配置也须全部指向本地模型。</small>}</>}</div>
 <div className="table-wrap routing-table"><table><thead><tr><th>选择</th><th>对象</th><th>名称与范围</th><th>使用模型</th><th>分配方式</th><th>操作</th></tr></thead><tbody>{visibleRows.map(r=><tr key={r.id}><td><input type="checkbox" aria-label={'选择 '+r.name} checked={selectedValid.includes(r.id)} onChange={e=>setSelectedRows(ids=>e.target.checked?[...new Set([...ids,r.id])]:ids.filter(id=>id!==r.id))}/></td><td>{r.scope==='courses'?'课程':'资源广场官方分身服务'}</td><td><strong>{r.name}</strong>{r.scope==='courses'&&r.classRows&&<div className="routing-class-list">{r.classRows.length>1&&<small className="muted">{r.classRows.length} 个班</small>}{r.classRows.map(c=><div className="routing-class-row" key={c.id}><span>{c.label}{c.sensitive&&<small className="muted"> · 仅本地</small>}</span><span>{c.model?(store.models.find(m=>m.id===c.model)?.name||'模型已失效'):'沿用教学场景或默认模型'}</span>{r.classRows!.length>1&&<button type="button" onClick={()=>openRow(r,c.id)}>单独设置</button>}</div>)}</div>}</td><td>{r.mixed?'各班配置不同':r.model>0?(store.models.find(m=>m.id===r.model)?.name||'模型已失效'):r.scope==='courses'?'沿用教学场景或默认模型':'使用分身绑定模型'}</td><td>{r.mixed?'班级分别配置':r.model>0?'单独指定':'继承配置'}</td><td><div className="actions"><button onClick={()=>openRow(r)}>{r.scope==='courses'&&r.classRows&&r.classRows.length>1?'统一设置':'设置'}</button></div></td></tr>)}</tbody></table></div>
 {!filtered.length&&<div className="routing-empty"><p className="muted">{rows.length?'暂无匹配记录。':tab==='courses'?'暂无课程。':tab==='products'?'还没有资源广场官方分身服务记录。请到「资源广场管理 → 官方智能分身」创建并发布官方分身，之后才会显示在这里。':'暂无课程或资源广场官方分身服务记录。'}</p>{(query||filter!=='all')&&<button onClick={()=>{setQuery('');setFilter('all');setPageNo(1)}}>清除筛选</button>}</div>}<div className="points-pagination">共 {filtered.length} 条 {pages>1&&<><button disabled={currentPage===1} onClick={()=>setPageNo(currentPage-1)}>上一页</button><span>{currentPage}/{pages}</span><button disabled={currentPage===pages} onClick={()=>setPageNo(currentPage+1)}>下一页</button></>}</div></section></RoutingPanel>
 <RoutingPanel id="security" active={activeTab}><section className="routing-section"><h3>安全与调用限制</h3><p className="muted">敏感课程在「课程与服务」中设置，只允许本地模型。</p>
 <label className="source"><input type="checkbox" checked={!!draft.allowCourseWebSearch} onChange={e=>patch({allowCourseWebSearch:e.target.checked})}/>允许课程配置联网权限</label><p className="muted">此项控制课程的联网授权。实际检索需服务支持，敏感课程始终禁止联网检索。</p>
 <label className="source"><input type="checkbox" checked={draft.restrictUsers} onChange={e=>patch({restrictUsers:e.target.checked})}/>启用调用用户白名单</label>
 {draft.restrictUsers&&<RoutingUserEditor store={store} ids={draft.allowedUserIds} onChange={allowedUserIds=>patch({allowedUserIds})}/>}</section></RoutingPanel>
 {previewOpen&&<div className="overlay" onClick={closePreview}><div className="modal routing-preview-modal" ref={previewDialog} role="dialog" aria-modal="true" aria-label="路由与回答测试" onClick={e=>e.stopPropagation()}><div className="modal-head"><div><h2>路由与回答测试</h2><p className="muted">输入一条常见问题，系统会按当前规则选择模型并实际返回回答。</p></div><button className="routing-preview-close" aria-label="关闭" onClick={closePreview}><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="m5 5 10 10M15 5 5 15"/></svg></button></div><section className="routing-section">
 <div className="routing-preview-source">当前使用 · {previewSource==='draft'?'未保存的草稿':'已保存配置'}</div>
 <label className="field routing-preview-question">测试问题<textarea data-dialog-initial-focus maxLength={2000} value={testText} placeholder={tr('输入一条常见问题')} onChange={e=>{setTestText(e.target.value);setResult('')}}/></label>
 <p className="routing-preview-cost">发送后会真实调用选中的模型，可能产生供应商接口费用；平台用量按当前计费规则记录。</p>
 <details className="routing-preview-advanced"><summary><span>高级场景设置（账号 / 课程 / 场景）</span></summary>
 <div className="routing-preview-fields">
 <div className="field"><label htmlFor="routing-test-user">模拟身份</label>{store.users.length>8&&<input aria-label="搜索模拟账号" placeholder="搜索姓名或账号" value={testUserQuery} onChange={e=>setTestUserQuery(e.target.value)}/>}
 <select id="routing-test-user" aria-label="模拟身份" value={testUser} onChange={e=>{setTestUser(e.target.value);setResult('')}}><option value="">选择学生或教师账号</option>{testUser&&!validTestUser&&<option value={testUser} disabled>账号已停用或删除</option>}{testUsers.map(u=><option key={u.id} value={u.id}>{u.name} · {u.role} · {u.id}</option>)}</select></div>
 <div className="field"><label htmlFor="routing-test-course">模拟课程（可选）</label>{store.courses.length>8&&<input aria-label="搜索模拟课程" placeholder="搜索课程" value={testCourseQuery} onChange={e=>setTestCourseQuery(e.target.value)}/>}
 <select id="routing-test-course" aria-label="模拟课程" value={testCourse} onChange={e=>{setTestCourse(e.target.value);setResult('')}}><option value="">不指定课程</option>{invalidTestCourse&&<option value={testCourse} disabled>课程已删除</option>}{testCourses.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
 <label className="field">请求场景<select aria-label="请求场景" value={testScene} onChange={e=>{setTestScene(e.target.value as typeof testScene);setResult('')}}>{routingScenes.map(s=><option key={s} value={s}>{tr(s)}</option>)}</select></label>
 </div>
 <label className="field">使用哪份配置<select aria-label="验证配置来源" value={previewSource} onChange={e=>setPreviewSource(e.target.value as 'saved'|'draft')}><option value="saved">已保存配置</option><option value="draft" disabled={conflict||!!validation.length}>当前草稿{conflict||validation.length?'（请先修正问题）':''}</option></select></label>
 <small className="muted">默认使用通用对话场景和平台选定的代表身份；启用白名单时，可在这里指定具体账号。</small></details>
 {!eligibleUsers.length&&<p role="status">暂无启用的学生或教师账号可供模拟。</p>}
 {eligibleUsers.length>0&&!validTestUser&&<p className="muted" role="status">请在「模拟特殊使用条件」中选择有效的学生或教师账号。</p>}
 {invalidTestCourse&&<p className="muted" role="status">所选课程已删除，请重新选择或选择不指定课程。</p>}
 {invalidPreviewSource&&<p className="muted" role="status">草稿已失效，请在高级设置中切换至已保存配置。</p>}
 <div className="routing-preview-footer"><small className="muted">{busy?'正在等待模型响应…':store.school?'学校试调由服务端执行和记录':'实际调用模型并按平台用量规则记账'}</small><button className="primary routing-preview-submit" disabled={busy||(!trial&&(!validTestUser||invalidTestCourse||!testText.trim()||invalidPreviewSource))} onClick={()=>void check()}>{busy?'请求中…':trial?'核对此次服务端回执':'发送测试并查看回答'}</button>{store.school&&trial&&canCancel&&!complete&&<button type="button" disabled={busy} onClick={()=>void recoverTrial(true)}>取消尚未送达的试调</button>}{store.school&&trial&&complete&&<button type="button" onClick={()=>{sessionStorage.removeItem(receiptSlot);setTrial('');setComplete(false);setCanCancel(false);setResult('')}}>开始另一项测试</button>}</div>
 {result&&<div ref={previewResultRef} className={'routing-preview-result'+(typeof result==='string'&&!busy?' is-error':'')} role="status">
  {typeof result!=='string'?<><small>本次使用模型</small><div className="routing-preview-model"><strong>{result.model}</strong><span>{tr(result.location)}</span></div>
   {result.details.map((part,i)=><p key={i}>{tr(part)}</p>)}{result.points!==undefined&&<p>本次平台用量 · {result.points.toFixed(4)} 积分</p>}{result.answer&&<div className="routing-preview-answer"><h3>模型回答</h3><ModelTestResponse text={result.answer}/></div>}</>:<><strong>{busy?'正在处理':'测试未完成'}</strong><p>{tr(result)}</p></>}
 </div>}
 </section></div></div>}
 {editing&&<div className="overlay" onClick={requestClose}><div className="modal" ref={dialog} role="dialog" aria-modal="true" aria-label="设置模型分配" onClick={e=>e.stopPropagation()}><h2>{editing.groupMode?'统一设置':'设置'} · {editing.name}</h2><p className="muted">{editing.groupMode?`此项会应用到 ${editing.courseIds?.length||0} 个班。`:editing.scope==='courses'?'仅调整当前所选班级。':'调整该官方分身服务使用的模型。'}选择使用的模型，或恢复继承规则；应用后还需保存配置。</p>{editing.groupMode&&<div className="routing-edit-scope">{originalEdit?.classRows?.map(c=><span key={c.id}>{c.label}</span>)}</div>}<label className="field">指定模型<select value={editing.modelMixed?'__mixed':editing.model||''} onChange={e=>setEditing({...editing,model:e.target.value==='__mixed'?editing.model:+e.target.value,modelMixed:e.target.value==='__mixed'})}>{editing.modelMixed&&<option value="__mixed" disabled>各班配置不同（选择后统一）</option>}{options}</select></label>{editing.scope==='courses'&&!editing.groupMode&&<label className="source"><input type="checkbox" checked={editing.sensitive} onChange={e=>setEditing({...editing,sensitive:e.target.checked})}/>敏感课程仅使用本地模型</label>}
 {editing.sensitive&&editing.model===0&&<p role={inheritedLocal?undefined:'alert'} className="muted">{inheritedLocal?'所有场景的继承模型均为本地接口。':'部分场景未配置本地模型，请为敏感课程单独指定本地模型。'}</p>}
 {!editingExists&&<p role="alert">分配对象已删除，请关闭窗口。</p>}
 {!!editing.model&&!editingModel&&<p role="alert">所选模型已失效，请重新选择。</p>}
 {editing.sensitive&&editing.model>0&&!isLocalConnection(modelConnection(editingModel||{provider:''}))&&<p role="alert">敏感课程指定的模型必须为本地接口。</p>}
 <div className="modal-actions"><button onClick={requestClose}>取消</button><button className="primary" onClick={applyRow} disabled={!editingValid}>应用到草稿</button></div></div></div>}
 </section>
}
