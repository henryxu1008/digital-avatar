import {publishWorkspace} from './workspace-settings';
import {useEffect,useRef,useState} from 'react';
import type {RefObject} from 'react';
import type {Store,User} from './identity';
import {canManageAdminPage} from './admin-roles';
import {defaultRuntimeValues,runtimeCatalog,runtimeConfigFor,runtimeIssues,runtimeValues,applyRuntimeSettings,validRuntimeConfig,sameRuntimeValues} from './runtime-settings';
import type {RuntimeKey,RuntimeValues} from './runtime-settings';
import {publishRuntimeConfig,recoverRuntimeConfig} from './runtime-config';
import {persistEditorStore} from './local-persistence';
import {useLanguage} from './i18n';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {commissionPolicy} from './settlement-policy';
import './runtime-config.css';

const localized:Record<RuntimeKey,[string,string,string]>={
 modelTimeoutSeconds:['Model request timeout','seconds','Maximum browser wait for one request. With failover, the shorter timeout applies.'],
 attachmentLimitMB:['Chat attachment limit','MB','Maximum size per chat attachment. Course materials have separate limits.'],
 directoryPageSize:['Resource directory page size','items','Number of products per page, including search and category results.']
};
type Draft=Record<RuntimeKey,string>;
const toDraft=(v:RuntimeValues):Draft=>Object.fromEntries(runtimeCatalog.map(p=>[p.key,String(v[p.key])])) as Draft;
const toValues=(d:Draft):RuntimeValues=>Object.fromEntries(runtimeCatalog.map(p=>[p.key,d[p.key].trim()===''?NaN:Number(d[p.key])])) as RuntimeValues;
const related=[['品牌与语言','平台名称、标志与默认语言','Brand and language'],['模型管理','供应商、模型及接入配置','Models'],['场景路由','模型分配、白名单及故障转移','Model routing'],['敏感词与策略','内容安全规则','Safety policies'],['额度与兑换码','额度与兑换规则','Credits and codes']] as const;
function RuntimeIcon({kind}:{kind:'settings'|'model'|'file'|'grid'|'link'|'history'}){
 const paths={
  settings:<><path d="M4 7h16M4 12h16M4 17h16"/><circle cx="9" cy="7" r="2" fill="currentColor"/><circle cx="15" cy="12" r="2" fill="currentColor"/><circle cx="10" cy="17" r="2" fill="currentColor"/></>,
  model:<><rect x="5" y="7" width="14" height="11" rx="3"/><path d="M12 7V4m-4 8h1m6 0h1m-6 3h4M3 11v4m18-4v4"/></>,
  file:<><path d="M7 3h7l5 5v13H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm7 0v6h5M8 13h8m-8 4h6"/></>,
  grid:<><rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/></>,
  link:<><path d="m10 14 4-4m-6 6-1 1a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m2 1 1-1a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0" transform="translate(1 0)"/></>,
  history:<><path d="M4 12a8 8 0 1 0 2-5L3 10m0-5v5h5m4-3v5l3 2"/></>
 };
 return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[kind]}</svg>;
}

export function RuntimeConfigPanel({store,user,setStore,notify,navigate,leaveGuard}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void;navigate:(p:string)=>void;leaveGuard:RefObject<(()=>boolean)|null>}){
 const language=useLanguage(),t=(zh:string,en:string)=>language==='en'?en:zh;
 const config=runtimeConfigFor(store.runtimeConfig),active=runtimeValues(config);
 const [baseline,setBaseline]=useState(config.activeVersion),[draft,setDraft]=useState<Draft>(()=>toDraft(active));
 const [tab,setTab]=useState<'catalog'|'history'>('catalog'),[group,setGroup]=useState('全部'),[query,setQuery]=useState('');
 const [confirm,setConfirm]=useState<{values:RuntimeValues;rollbackFrom?:number;repair?:boolean}|null>(null),[reason,setReason]=useState(''),[error,setError]=useState('');
 const reasonRef=useRef<HTMLTextAreaElement>(null);
 const dialogRef=useDialogKeyboard(!!confirm,()=>{setConfirm(null);setError('')});
 const values=toValues(draft),invalid=runtimeIssues(values),dirty=invalid.length>0||!sameRuntimeValues(values,active),conflict=baseline!==config.activeVersion,corrupt=!validRuntimeConfig(store.runtimeConfig);
 useEffect(()=>{
  const guard=()=>!dirty&&!confirm||window.confirm(t('运行配置有未保存的修改，确认离开？','Leave with unsaved runtime settings?'));
  leaveGuard.current=guard;
  return()=>{if(leaveGuard.current===guard)leaveGuard.current=null};
 },[dirty,confirm,language,leaveGuard]);
 useEffect(()=>{if(confirm)reasonRef.current?.focus()},[confirm]);
 if(!canManageAdminPage(store,user,'全局配置'))return <p role="alert">{t('没有运行配置权限。','You do not have permission to manage runtime settings.')}</p>;
 const name=(key:RuntimeKey)=>language==='en'?localized[key][0]:runtimeCatalog.find(p=>p.key===key)!.name;
 const resetDraft=()=>{setDraft(toDraft(active));setBaseline(config.activeVersion);setConfirm(null);setReason('');setError('')};
 function openPublish(){
  if(invalid.length){setError(t('请修正超出范围或无效的数值。','Correct invalid or out-of-range values.'));return}
  if(conflict){setError(t('配置已更新，请重新加载。','Settings changed. Reload before publishing.'));return}
  setReason('');setError('');setConfirm({values});
 }
 function openRollback(version:number){
  const entry=config.versions.find(v=>v.version===version);if(!entry||sameRuntimeValues(entry.values,active)||conflict||corrupt)return;
  setReason('');setError('');setConfirm({values:entry.values,rollbackFrom:version});
 }
 async function commit(){
  if(!confirm||conflict)return;
  if(!reason.trim()){setError(t('请填写变更原因。','Enter a reason for this change.'));reasonRef.current?.focus();return}
  let next=confirm.repair?recoverRuntimeConfig(store,user,reason):publishRuntimeConfig(store,user,confirm.values,reason,baseline,confirm.rollbackFrom);
  if(next===store){setError(t('发布失败，请检查权限、版本和数值后重新加载。','Publish failed. Check permissions, version and values, then reload.'));return}
  if(store.school){
   try{next=await publishWorkspace(store,next,'runtime')}
   catch(e){setError(e instanceof Error?e.message:'配置发布失败，请核对。');return}
  }else try{persistEditorStore(next,store)}catch(e){setError(e instanceof Error&&e.message.includes('其他页面')?t('数据已在其他页面更新，请取消并重新加载页面。','Data changed in another tab. Cancel and reload the page.'):t('保存失败，请检查浏览器存储或重新加载。','Save failed. Check browser storage or reload.'));return}
  applyRuntimeSettings(next.runtimeConfig);setStore(next);
  const updated=runtimeConfigFor(next.runtimeConfig);setBaseline(updated.activeVersion);setDraft(toDraft(runtimeValues(updated)));setConfirm(null);setReason('');setError('');
  notify(confirm.repair?t('已恢复默认配置，原记录已保留。','Defaults restored and original record retained.'):t('运行配置已生效 · v','Runtime settings applied · v')+updated.activeVersion);
 }
 const filtered=runtimeCatalog.filter(p=>(group==='全部'||p.group===group)&&[p.name,p.key,p.description,localized[p.key][0]].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const groups=[...new Set(runtimeCatalog.map(p=>p.group))];
 const showFilters=runtimeCatalog.length>6;
 const accessibleRelated=related.filter(([page])=>canManageAdminPage(store,user,page));
 const currentEntry=config.versions.find(v=>v.version===config.activeVersion);
 const relatedValues:Record<string,string>={
  '品牌与语言':store.platformBrand?.nameZh||t('数字分身','Digital Avatars'),
  '模型管理':t('已启用 ','Enabled ')+store.models.filter(m=>m.enabled).length,
  '场景路由':store.models.find(m=>m.id===store.modelRouting?.defaultModelId)?.name||t('未设置默认模型','No default model'),
  '敏感词与策略':t('启用规则 ','Active rules ')+(store.safetyRules||[]).filter(r=>r.enabled).length,
  '额度与兑换码':t('平台抽成 ','Platform commission ')+commissionPolicy(store).rate+'%'
 };
 return <div className="runtime-panel">
  <header className="runtime-hero"><div className="runtime-hero-art" aria-hidden="true"><i/><i/><i/></div>
   <div className="runtime-heading"><div className="runtime-hero-icon"><RuntimeIcon kind="settings"/></div><div><div className="runtime-kicker">{t('平台设置 / 运行管理','Platform settings / Runtime')}</div><h1>{t('全局运行配置','Global runtime settings')}</h1><p>{t('集中维护运行参数，发布版本并追踪每一次变更。','Manage runtime parameters, releases and change history.')}</p></div></div>
   <div className="runtime-summary"><div><small>{t('生效版本','Active version')}</small><strong>{corrupt?t('默认值暂用','Using defaults'):<><i/>v{config.activeVersion}</>}</strong></div><div><small>{t('生效范围','Scope')}</small><strong>{t('当前浏览器','This browser')}</strong></div><div><small>{t('最近发布','Last published')}</small><strong>{!corrupt&&currentEntry?.time?new Date(currentEntry.time).toLocaleString(language==='en'?'en-US':'zh-CN') :corrupt?'—':t('初始配置','Initial settings')}</strong></div></div>
  </header>
  {corrupt?<section className="runtime-card runtime-recovery" role="alert"><h2>{t('运行配置需要恢复','Runtime settings need recovery')}</h2><p>{t('已保存的版本记录格式异常。当前暂用默认参数，原记录尚未改动。恢复时会保留原记录副本并写入审计。','The saved version history is invalid. Defaults are in use. Recovery retains a copy of the original record and creates an audit entry.')}</p><button className="primary" onClick={()=>{setReason('');setError('');setConfirm({values:defaultRuntimeValues(),repair:true})}}>{t('恢复默认配置','Recover defaults')}</button></section>:<>
  <div className="runtime-tabs" role="tablist" aria-label={t('运行配置视图','Runtime views')} onKeyDown={e=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();const next=e.key==='Home'?'catalog':e.key==='End'?'history':tab==='catalog'?'history':'catalog';setTab(next);e.currentTarget.querySelectorAll<HTMLButtonElement>('button')[next==='catalog'?0:1]?.focus()}}}>
   <button role="tab" aria-selected={tab==='catalog'} tabIndex={tab==='catalog'?0:-1} onClick={()=>setTab('catalog')}><RuntimeIcon kind="grid"/>{t('参数目录','Parameters')}</button>
   <button role="tab" aria-selected={tab==='history'} tabIndex={tab==='history'?0:-1} onClick={()=>setTab('history')}><RuntimeIcon kind="history"/>{t('版本记录','Version history')}</button>
  </div>
  {conflict&&<div className="runtime-conflict" role="alert"><span>{t('其他标签页已发布新版本，请重新加载后继续。','Another tab published a new version. Reload to continue.')}</span><button onClick={()=>{if(!dirty||window.confirm(t('重新加载将放弃当前草稿，继续？','Reload and discard the draft?')))resetDraft()}}>{t('重新加载','Reload')}</button></div>}
  {tab==='catalog'?<section className="runtime-card" role="tabpanel"><div className="runtime-card-head"><div><h2>{t('运行参数','Runtime parameters')}</h2><p>{t('修改草稿后发布，新请求使用生效版本。','Publish a draft to apply it to new requests.')}</p></div><span className="runtime-badge">{t('本地生效','Local scope')}</span></div>
   {showFilters&&<div className="runtime-filters"><input aria-label={t('搜索参数','Search parameters')} placeholder={t('搜索名称或参数标识','Search names or keys')} value={query} onChange={e=>setQuery(e.target.value)}/>{query&&<button onClick={()=>setQuery('')}>{t('清除搜索','Clear search')}</button>}{groups.length>2&&<select aria-label={t('参数分类','Parameter category')} value={group} onChange={e=>setGroup(e.target.value)}><option value="全部">{t('全部分类','All categories')}</option>{groups.map(g=><option key={g} value={g}>{language==='en'?(g==='模型调用'?'Model requests':'Chat and resources'):g}</option>)}</select>}</div>}
   <div className="runtime-rows">{filtered.map(p=><div className="runtime-row" key={p.key}><div className="runtime-row-icon"><RuntimeIcon kind={p.key==='modelTimeoutSeconds'?'model':p.key==='attachmentLimitMB'?'file':'grid'}/></div><div className="runtime-row-copy"><div className="runtime-row-title"><b>{name(p.key)}</b><code>{p.key}</code></div><p>{language==='en'?localized[p.key][2]:p.description}</p><small>{t('允许范围','Range')} {p.min}–{p.max} {language==='en'?localized[p.key][1]:p.unit} · {t('生效值','Active')} {active[p.key]}</small></div><div className="runtime-input-wrap"><label><span className="runtime-sr">{name(p.key)}</span><input type="number" min={p.min} max={p.max} step={p.step} value={draft[p.key]} aria-invalid={invalid.includes(p.key)} aria-describedby={invalid.includes(p.key)?'runtime-error-'+p.key:undefined} onChange={e=>{setDraft({...draft,[p.key]:e.target.value});setError('')}}/><span>{language==='en'?localized[p.key][1]:p.unit}</span></label>{invalid.includes(p.key)&&<small role="alert" id={'runtime-error-'+p.key}>{t('请输入范围内的整数','Enter an integer in range')}</small>}</div></div>)}
    {!filtered.length&&<div className="runtime-empty"><p>{t('没有匹配的参数。','No matching parameters.')}</p><button onClick={()=>{setQuery('');setGroup('全部')}}>{t('清除筛选','Clear filters')}</button></div>}</div>
   <div className="runtime-actions"><span role="status">{conflict?t('版本已变化，请重新加载后编辑。','Version changed. Reload before editing.'):dirty?t('有未发布的修改','Unpublished changes'):t('与生效版本一致','Matches active version')}</span><div>{!conflict&&<>{JSON.stringify(active)!==JSON.stringify(defaultRuntimeValues())&&JSON.stringify(draft)!==JSON.stringify(toDraft(defaultRuntimeValues()))&&<button onClick={()=>{setDraft(toDraft(defaultRuntimeValues()));setError('')}}>{t('恢复默认值','Use defaults')}</button>}{dirty&&<button onClick={resetDraft}>{t('撤销修改','Discard')}</button>}<button className="primary" disabled={!dirty||!!invalid.length} onClick={openPublish}>{t('发布版本','Publish version')}</button></>}</div></div>
   </section>:<section className="runtime-card" role="tabpanel"><div className="runtime-card-head"><div><h2>{t('版本记录','Version history')}</h2><p>{t('回滚会创建新版本，保留原始记录。','Rollback creates a new version and preserves history.')}</p></div></div>
    <div className="runtime-history">{config.versions.map(v=><div className="runtime-history-row" key={v.version}><div><b>v{v.version}</b> {v.version===config.activeVersion&&<span className="runtime-badge">{t('当前生效','Active')}</span>}<p>{v.reason}{v.rollbackFrom?' · '+t('回滚自','Rolled back from')+' v'+v.rollbackFrom:''}</p><small>{v.time?new Date(v.time).toLocaleString(language==='en'?'en-US':'zh-CN'):t('初始配置','Initial settings')} · {v.actorId||t('系统默认','System default')}</small><details><summary>{t('查看参数','View parameters')}</summary>{runtimeCatalog.map(p=><div key={p.key}>{name(p.key)} · {v.values[p.key]} {language==='en'?localized[p.key][1]:p.unit}</div>)}</details></div>{!sameRuntimeValues(v.values,active)&&<button disabled={conflict} onClick={()=>openRollback(v.version)}>{t('回滚到此版本','Roll back')}</button>}</div>)}</div>
   </section>}
  {error&&!confirm&&<p className="runtime-error" role="alert">{error}</p>}
  {accessibleRelated.length>0&&<section className="runtime-card runtime-related"><div className="runtime-section-title"><div className="runtime-section-icon"><RuntimeIcon kind="link"/></div><div><h2>{t('关联配置','Related settings')}</h2><p>{t('在对应页面维护专用配置。','Manage specialized settings on their own pages.')}</p></div></div><div>{accessibleRelated.map(([page,description,en])=><button key={page} onClick={()=>navigate(page)}><b>{t(page,en)}</b><small>{language==='en'?en:description}</small><em>{relatedValues[page]}</em><span aria-hidden="true">↗</span></button>)}</div></section>}
  <p className="runtime-scope-note">{t('当前版本仅在本浏览器及同源标签页生效。服务端节点回执和跨设备 60 秒生效需部署配置服务后验收。','Changes apply to this browser and same-origin tabs. Server acknowledgements and the 60-second cross-device target require a deployed configuration service.')}</p>
  </>}
  {confirm&&<div className="runtime-overlay"><div ref={dialogRef} className="runtime-dialog" role="dialog" aria-modal="true" aria-label={confirm.repair?t('确认恢复','Confirm recovery'):confirm.rollbackFrom?t('确认回滚','Confirm rollback'):t('确认发布','Confirm publication')}>
   <h2>{confirm.repair?t('确认恢复','Confirm recovery'):confirm.rollbackFrom?t('确认回滚','Confirm rollback'):t('确认发布','Confirm publication')}</h2><p>{confirm.repair?t('将备份异常记录并恢复默认参数。','The invalid record will be backed up and defaults restored.'):t('将创建新版本并立即应用于当前浏览器。','A new version will apply immediately in this browser.')}</p>
   {confirm.rollbackFrom&&dirty&&<p className="runtime-dialog-notice">{t('确认回滚后将替换当前草稿。取消可保留草稿。','Confirming rollback replaces the draft. Cancel to keep it.')}</p>}
   {conflict&&<p className="runtime-dialog-notice" role="alert">{t('版本已更新，请取消并重新加载。','The version changed. Cancel and reload.')}</p>}
   {!confirm.repair&&<div className="runtime-diff">{runtimeCatalog.filter(p=>active[p.key]!==confirm.values[p.key]).map(p=><div key={p.key}>{name(p.key)} <b>{active[p.key]} → {confirm.values[p.key]}</b></div>)}</div>}
   <label>{t('变更原因','Reason for change')}<textarea ref={reasonRef} maxLength={200} value={reason} onChange={e=>{setReason(e.target.value);setError('')}} placeholder={t('填写本次变更原因','Describe the change')}/></label>
   {error&&<p role="alert" className="runtime-error">{error}</p>}
   <div className="runtime-dialog-actions"><button onClick={()=>{setConfirm(null);setError('')}}>{t('取消','Cancel')}</button><button className="primary" disabled={conflict} onClick={commit}>{confirm.repair?t('确认恢复','Confirm recovery'):confirm.rollbackFrom?t('确认回滚','Confirm rollback'):t('确认发布','Confirm publication')}</button></div>
  </div></div>}
 </div>;
}
