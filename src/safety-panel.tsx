import {schoolFetch,schoolSession} from './school-session.ts';
import {requestBody} from '../shared/request-limits.mjs';
import {useEffect,useMemo,useState} from 'react';
import {ShieldCheck,BookOpen,SlidersHorizontal,FlaskConical,History,Plus,Search,Check,ShieldAlert,RotateCcw} from 'lucide-react';
import type {Store,User} from './identity';
import {normalizeTerm,previewSafetyBatch,addSafetyBatch,safetyRulesFor,safetyScopes,safetyLevels,ruleLevel,safetyPolicies,safetyHistory,safetyVersion,evaluateSafety,saveSafetyRule,removeSafetyRule,saveSafetyPolicies,restoreSafetyVersion,restoreSafetySnapshot} from './content-safety';
import type {SafetyRule,SafetyScope,SafetyLevel,SafetyPolicies,SafetySnapshot,SafetyVersionSummary} from './content-safety';
import {useDialogKeyboard} from './use-dialog-keyboard';
import './safety-panel.css';

const serverMode=!!schoolSession||import.meta.env?.VITE_CONTENT_SAFETY_SERVER==='true';
type Props={store:Store;user:User;setStore:React.Dispatch<React.SetStateAction<Store>>;notify:(s:string)=>void;leaveGuard?:React.RefObject<(()=>boolean)|null>};
type Draft={id?:string;term:string;scope:SafetyScope;level:SafetyLevel;enabled:boolean;updatedAt?:string};
const tabs=[{name:'敏感词库',icon:BookOpen},{name:'审核策略',icon:SlidersHorizontal},{name:'策略测试',icon:FlaskConical},{name:'版本记录',icon:History}] as const;
const scopeHelp:Record<SafetyScope,string>={'对话输入':'用户发送给 AI 的消息','对话输出':'AI 返回给用户的内容','公开发布':'作品及商品公开发布内容','社区评论':'公开作品下的评论'};
const fresh=():Draft=>({term:'',scope:'对话输入',level:'中',enabled:true});
const date=(v:string)=>v?new Date(v).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'初始配置';

function RuleDialog({draft,rules,busy,error,close,save}:{draft:Draft;rules:SafetyRule[];busy:boolean;error:string;close:()=>void;save:(d:Draft)=>void}){
 const [value,setValue]=useState(draft),[discard,setDiscard]=useState(false);
 const changed=JSON.stringify(value)!==JSON.stringify(draft);
 const duplicate=rules.some(r=>r.id!==value.id&&r.scope===value.scope&&normalizeTerm(r.term)===normalizeTerm(value.term));
 function requestClose(){if(busy)return;if(discard){setDiscard(false);return}if(changed)setDiscard(true);else close()}
 const ref=useDialogKeyboard(true,requestClose);
 return <div className="overlay" onClick={requestClose}><div ref={ref} className="modal safety-dialog" role="dialog" aria-modal="true" aria-label={draft.id?'编辑敏感词':'新增敏感词'} onClick={e=>e.stopPropagation()}>
 <div className="safety-dialog-head"><div><h2>{draft.id?'编辑敏感词':'新增敏感词'}</h2><p>设置匹配词的等级和生效场景。</p></div><button className="safety-close" onClick={requestClose} disabled={busy} aria-label="关闭">×</button></div>
 {discard?<div className="safety-discard" role="alert"><strong>放弃未保存的修改？</strong><p>当前填写的内容将丢失。</p><div className="safety-dialog-actions"><button onClick={()=>setDiscard(false)}>继续编辑</button><button className="danger" onClick={close}>放弃修改</button></div></div>:
 <form className="safety-form" onSubmit={e=>{e.preventDefault();if(changed&&!duplicate&&value.term.trim()&&!busy)save(value)}}>
 <label>匹配词<input data-dialog-initial-focus required maxLength={100} placeholder="输入需要匹配的文字" value={value.term} aria-invalid={duplicate&&!!value.term.trim()} onChange={e=>setValue({...value,term:e.target.value})}/></label>
 {duplicate&&value.term.trim()&&<p className="safety-error" role="alert">该场景已存在此匹配词，请编辑已有规则。</p>}
 <div className="safety-fields"><label>适用场景<select value={value.scope} onChange={e=>setValue({...value,scope:e.target.value as SafetyScope})}>{safetyScopes.map(k=><option key={k}>{k}</option>)}</select></label>
 <label>风险等级<select value={value.level} onChange={e=>setValue({...value,level:e.target.value as SafetyLevel})}>{safetyLevels.map(k=><option key={k}>{k}</option>)}</select></label></div>
 <label className="safety-check"><input type="checkbox" checked={value.enabled} onChange={e=>setValue({...value,enabled:e.target.checked})}/>启用规则</label>
 <p className="safety-hint">使用文字包含匹配，忽略大小写及全半角差异。相同场景不可重复添加。</p>
 {error&&<p className="safety-error" role="alert">{error}</p>}
 <div className="safety-dialog-actions"><button type="button" onClick={requestClose} disabled={busy}>取消</button><button className="primary" disabled={!changed||!value.term.trim()||duplicate||busy}>{busy?'保存中…':'保存规则'}</button></div></form>}</div></div>;
}
function BulkDialog({store,busy,error,close,save}:{store:Store;busy:boolean;error:string;close:()=>void;save:(text:string,scope:SafetyScope,level:SafetyLevel)=>void}){
 const [value,setValue]=useState(''),[scope,setScope]=useState<SafetyScope>('对话输入'),[level,setLevel]=useState<SafetyLevel>('中'),[discard,setDiscard]=useState(false),[review,setReview]=useState(false);
 const p=previewSafetyBatch(store,value,scope);
 function requestClose(){if(busy)return;if(discard){setDiscard(false);return}if(value.trim())setDiscard(true);else close()}
 const ref=useDialogKeyboard(true,requestClose);
 return <div className="overlay" onClick={requestClose}><div ref={ref} className="modal safety-dialog" role="dialog" aria-modal="true" aria-label="批量新增敏感词" onClick={e=>e.stopPropagation()}>
 <div className="safety-dialog-head"><div><h2>批量新增敏感词</h2><p>每行一个匹配词，最多新增 500 条。</p></div><button aria-label="关闭" className="safety-close" onClick={requestClose} disabled={busy}>×</button></div>
 {discard?<div className="safety-discard" role="alert"><strong>放弃本次导入？</strong><div className="safety-dialog-actions"><button onClick={()=>setDiscard(false)}>继续编辑</button><button className="danger" onClick={close}>放弃导入</button></div></div>:
 <div className="safety-form">
 <div className="safety-fields"><label>适用场景<select value={scope} onChange={e=>{setScope(e.target.value as SafetyScope);setReview(false)}}>{safetyScopes.map(k=><option key={k}>{k}</option>)}</select></label>
 <label>风险等级<select value={level} onChange={e=>{setLevel(e.target.value as SafetyLevel);setReview(false)}}>{safetyLevels.map(k=><option key={k}>{k}</option>)}</select></label></div>
 <label>匹配词列表<textarea data-dialog-initial-focus maxLength={60000} placeholder="每行输入一个匹配词" value={value} onChange={e=>{setValue(e.target.value);setReview(false)}}/></label>
 <div className="safety-batch-summary">可新增 {p.accepted.length} 条 · 重复 {p.duplicates.length} 条 · 无效 {p.invalid.length} 行</div>
 {p.invalid.length>0&&<p className="safety-error" role="alert">请修正第 {p.invalid.slice(0,10).join('、')} 行，每条最多 100 个字符。</p>}
 {p.tooMany&&<p className="safety-error" role="alert">单次最多新增 500 条，词库总数最多 5000 条。</p>}
 {p.duplicates.length>0&&<p className="safety-hint">相同场景的重复词将跳过。</p>}
 {review&&<div className="safety-batch-preview"><strong>待新增预览</strong><p>{p.accepted.slice(0,50).join('、')}{p.accepted.length>50?' 等':''}</p></div>}
 {error&&<p className="safety-error" role="alert">{error}</p>}
 <div className="safety-dialog-actions"><button onClick={requestClose} disabled={busy}>取消</button>
 <button className="primary" disabled={!p.accepted.length||!!p.invalid.length||p.tooMany||busy} onClick={()=>review?save(value,scope,level):setReview(true)}>{busy?'保存中…':review?'确认导入':'预览导入'}</button></div></div>}</div></div>;
}
function Confirm({title,description,close,confirm,busy}:{title:string;description:string;close:()=>void;confirm:()=>void;busy:boolean}){
 const dismiss=()=>{if(!busy)close()},ref=useDialogKeyboard(true,dismiss);
 const label=title.startsWith("删除")?"确认删除":title.startsWith("停用")?"确认停用":title.startsWith("启用")?"确认启用":title.startsWith("恢复")?"确认恢复":"确认保存";
 return <div className="overlay" onClick={dismiss}><div ref={ref} className="modal safety-dialog" role="dialog" aria-modal="true" aria-label={title} onClick={e=>e.stopPropagation()}><h2>{title}</h2><p>{description}</p><div className="safety-dialog-actions"><button onClick={dismiss} disabled={busy}>取消</button><button className={title.startsWith("删除")||title.startsWith("停用")?"danger":"primary"} onClick={confirm} disabled={busy}>{busy?"处理中…":label}</button></div></div></div>;
}
export function SafetyPanel({store,user,setStore,notify,leaveGuard}:Props){
 const [tab,setTab]=useState(0),[query,setQuery]=useState(''),[scope,setScope]=useState('全部场景'),[level,setLevel]=useState('全部等级'),[status,setStatus]=useState('全部状态'),[page,setPage]=useState(1);
 const [draft,setDraft]=useState<Draft|null>(null),[confirm,setConfirm]=useState<{title:string;description:string;run:()=>Store;baseVersion:number}|null>(null);
 const [bulk,setBulk]=useState(false),[draftVersion,setDraftVersion]=useState(0);
 const [policyDraft,setPolicyDraft]=useState<SafetyPolicies>(()=>structuredClone(safetyPolicies(store))),[policyBase,setPolicyBase]=useState(safetyVersion(store));
 const [testScope,setTestScope]=useState<SafetyScope>('对话输入'),[testText,setTestText]=useState(''),[tested,setTested]=useState<{blocked:boolean;matches:SafetyRule[];version:number;enabled:boolean;minLevel:SafetyLevel}|null>(null);
 const [viewSnapshot,setViewSnapshot]=useState<SafetySnapshot|null>(null),[remoteVersions,setRemoteVersions]=useState<SafetyVersionSummary[]>([]),[historyQuery,setHistoryQuery]=useState(''),[historyPage,setHistoryPage]=useState(1);
 const [token,setToken]=useState(''),[connected,setConnected]=useState(false),[busy,setBusy]=useState(false),[connectionError,setConnectionError]=useState('');
 const rules=safetyRulesFor(store,user),history=serverMode?remoteVersions:safetyHistory(store).map(h=>({...h,ruleCount:h.rules.length})),version=safetyVersion(store);
 const filtered=useMemo(()=>rules.filter(r=>(!query.trim()||normalizeTerm(r.term).includes(normalizeTerm(query)))&&(scope==='全部场景'||r.scope===scope)&&(level==='全部等级'||ruleLevel(r)===level)&&(status==='全部状态'||(r.enabled?'启用':'停用')===status)),[rules,query,scope,level,status]);
 const pageCount=Math.max(1,Math.ceil(filtered.length/15)),current=Math.min(page,pageCount);
 const historyFiltered=history.filter(h=>normalizeTerm([h.version,h.action,h.actorId||'系统'].join(' ')).includes(normalizeTerm(historyQuery)));
 const historyPages=Math.max(1,Math.ceil(historyFiltered.length/10)),currentHistoryPage=Math.min(historyPage,historyPages);
 const dirty=JSON.stringify(policyDraft)!==JSON.stringify(safetyPolicies(store));
 const editable=!serverMode||connected&&!busy;
 const unsaved=dirty||!!draft||bulk||!!confirm;
 useEffect(()=>{
  if(!leaveGuard||!unsaved&&!busy)return;
  const guard=()=>busy?false:window.confirm('当前有未保存的内容，确定离开此页面？');
  leaveGuard.current=guard;
  return()=>{if(leaveGuard.current===guard)leaveGuard.current=null};
 },[leaveGuard,unsaved,busy]);
 function openRule(r:Draft){setDraftVersion(version);setDraft(r)}
 function openBulk(){setDraftVersion(version);setBulk(true)}
 function openConfirm(c:{title:string;description:string;run:()=>Store}){setConfirm({...c,baseVersion:version})}
 async function request(body?:unknown,at?:number):Promise<{current:SafetySnapshot;versions:SafetyVersionSummary[];snapshot?:SafetySnapshot}>{
  const response=await schoolFetch('/api/content-safety'+(at!==undefined?'?version='+at:''),{method:body?'POST':'GET',headers:{...(!schoolSession?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:requestBody('/api/content-safety',body)}:{}),cache:'no-store',signal:AbortSignal.timeout(20000)});
  if(!response.headers.get('content-type')?.includes('application/json'))throw Error('内容安全服务未接入。');
  const data=await response.json();if(!response.ok)throw Error(data.error||'请求失败。');
  if(!data.current||!Array.isArray(data.versions))throw Error('服务响应无效。');return data;
 }
 useEffect(()=>{if(schoolSession)void connect()},[user.id]);
 async function connect(){
  if(dirty&&!window.confirm('重新加载将放弃未保存的策略修改，继续？'))return;
  setBusy(true);setConnectionError('');
  try{const data=await request();setRemoteVersions(data.versions);setStore(current=>({...current,safetyRules:data.current.rules,safetyPolicies:data.current.policies,safetyHistory:[data.current]}));setPolicyDraft(structuredClone(data.current.policies));setPolicyBase(data.current.version);setConnected(true);setTested(null);notify('已加载服务端配置')}
  catch(e){setConnected(false);setConnectionError(e instanceof Error?e.message:'连接失败。')}finally{setBusy(false)}
 }
 async function commit(next:Store,message:string){
  if(next===store){notify('未保存，请检查权限、重复规则或配置是否已变化。');return false}
  if(serverMode){
   if(!connected||busy){notify('请先连接内容安全服务。');return false}
   setBusy(true);
   try{const data=await request({expectedVersion:version,action:safetyHistory(next)[0].action,rules:next.safetyRules||[],policies:safetyPolicies(next)});setRemoteVersions(data.versions);setStore(current=>({...current,safetyRules:data.current.rules,safetyPolicies:data.current.policies,safetyHistory:[data.current]}))}
   catch(e){setConnected(false);setConnectionError(e instanceof Error?e.message:'保存失败。');notify('服务端保存失败，请重新加载配置。');return false}
   finally{setBusy(false)}
  }else setStore(next);
  setPolicyDraft(structuredClone(safetyPolicies(next)));setPolicyBase(safetyVersion(next));
  notify(message);setTested(null);return true;
 }
 async function saveDraft(d:Draft){if(draftVersion!==version){notify('配置已变化，请关闭后重新编辑。');return}if(await commit(saveSafetyRule(store,user,d),'规则已保存'))setDraft(null)}
 async function saveBulk(value:string,scope:SafetyScope,level:SafetyLevel){if(draftVersion!==version){notify('配置已变化，请关闭后重新导入。');return}if(await commit(addSafetyBatch(store,user,value,scope,level),'批量规则已保存'))setBulk(false)}
 function askRule(r:SafetyRule,remove:boolean){openConfirm({title:remove?'删除敏感词？':(r.enabled?'停用规则？':'启用规则？'),description:'“'+r.term+'” · '+r.scope+'。此操作会生成新的配置版本。',run:()=>remove?removeSafetyRule(store,user,r.id):saveSafetyRule(store,user,{...r,enabled:!r.enabled})})}
 function changeTab(i:number){if(tab===1&&dirty&&i!==1){notify('请先保存或撤销审核策略修改。');return false}setTab(i);return true}
 async function openVersion(v:number,restore=false){
  if(busy)return;
  let snap:SafetySnapshot|undefined;
  if(serverMode){
   if(!connected)return;setBusy(true);
   try{snap=(await request(undefined,v)).snapshot;if(!snap)throw Error('版本记录无效。')}
   catch(e){notify(e instanceof Error?e.message:'读取版本失败。');return}
   finally{setBusy(false)}
  }else snap=safetyHistory(store).find(h=>h.version===v);
  if(!snap){notify('版本不存在。');return}
  if(!restore){setViewSnapshot(snap);return}
  const target=snap;
  openConfirm({title:'恢复版本 v'+v+'？',description:'当前 '+rules.length+' 条规则将替换为 '+target.rules.length+' 条规则，并恢复该版本的场景策略。历史记录会保留。',run:()=>serverMode?restoreSafetySnapshot(store,user,target):restoreSafetyVersion(store,user,v)});
 }
 return <div className="safety-workspace">
 <div className="safety-overview"><div className="safety-overview-icon"><ShieldCheck size={24}/></div><div className="safety-overview-copy"><h1>敏感词与策略</h1><p>维护分级敏感词，按场景配置拦截策略并验证效果。</p></div><div className="safety-version">{serverMode&&!connected?"等待连接":"配置版本 v"+version}</div></div>
 {serverMode?<section className="safety-connection"><div><strong>服务端配置</strong><p>{connected?"已连接，可重新加载最新版本。":"请使用已授权的会话连接。"}</p></div>{!schoolSession&&<input type="password" disabled={busy} autoComplete="off" aria-label="服务端会话令牌" placeholder="会话令牌" value={token} onChange={e=>{setToken(e.target.value);setConnected(false)}}/>}<button disabled={(!schoolSession&&!token.trim())||busy} onClick={connect}>{connected?"重新加载":"连接并加载"}</button>{connectionError&&<p role="alert">{connectionError}</p>}</section>:<p className="safety-local-note">本机配置 · 当前页面的规则保存在浏览器中。统一生效需接入内容安全服务。</p>}
 {(!serverMode||connected)&&<div className="safety-tabs" role="tablist" aria-label="内容安全功能">{tabs.map(({name,icon:Icon},i)=><button key={name} role="tab" aria-selected={tab===i} tabIndex={tab===i?0:-1} onKeyDown={e=>{const n=e.key==="ArrowRight"?(i+1)%tabs.length:e.key==="ArrowLeft"?(i+tabs.length-1)%tabs.length:e.key==="Home"?0:e.key==="End"?tabs.length-1:-1;if(n>=0){e.preventDefault();if(changeTab(n))e.currentTarget.parentElement?.querySelectorAll("button")[n]?.focus()}}} className={tab===i?'active':''} onClick={()=>changeTab(i)}><Icon size={17}/>{name}</button>)}</div>}
 {(!serverMode||connected)&&<>
 {tab===0&&<section className="safety-panel"><div className="safety-section-head"><div><h2>敏感词库</h2><p>管理各场景的匹配词与风险等级。</p></div><div className="safety-row-actions"><button disabled={!editable} onClick={openBulk}>批量新增</button><button className="primary safety-primary" disabled={!editable} onClick={()=>openRule(fresh())}><Plus size={17}/>新增敏感词</button></div></div>
 <div className="safety-stats"><div><span>规则总数</span><b>{rules.length}</b></div><div><span>已启用</span><b>{rules.filter(r=>r.enabled).length}</b></div><div><span>高风险规则</span><b>{rules.filter(r=>ruleLevel(r)==='高').length}</b></div></div>
 <div className="safety-filters"><label className="safety-search"><Search size={17}/><input aria-label="搜索敏感词" placeholder="搜索敏感词" value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/></label>
 {([[scope,setScope,['全部场景',...safetyScopes]],[level,setLevel,['全部等级',...safetyLevels]],[status,setStatus,['全部状态','启用','停用']]] as [string,(v:string)=>void,string[]][]).map(([v,set,opts])=><select key={opts[0]} aria-label={opts[0]} value={v} onChange={e=>{set(e.target.value);setPage(1)}}>{opts.map(o=><option key={o}>{o}</option>)}</select>)}{(query||scope!=="全部场景"||level!=="全部等级"||status!=="全部状态")&&<button onClick={()=>{setQuery("");setScope("全部场景");setLevel("全部等级");setStatus("全部状态");setPage(1)}}>重置筛选</button>}</div>
 <div className="safety-table"><table><thead><tr><th>匹配词</th><th>适用场景</th><th>风险等级</th><th>状态</th><th>更新时间</th><th>操作</th></tr></thead><tbody>{filtered.slice((current-1)*15,current*15).map(r=><tr key={r.id}><td><strong>{r.term}</strong></td><td>{r.scope}</td><td><span className={'safety-badge level-'+ruleLevel(r)}>{ruleLevel(r)}风险</span></td><td><span className={'safety-badge '+(r.enabled?'on':'off')}>{r.enabled?'启用':'停用'}</span></td><td>{date(r.updatedAt)}</td><td><div className="safety-row-actions"><button disabled={!editable} onClick={()=>openRule({...r,level:ruleLevel(r)})}>编辑</button><button disabled={!editable} onClick={()=>askRule(r,false)}>{r.enabled?'停用':'启用'}</button><button className="danger" disabled={!editable} onClick={()=>askRule(r,true)}>删除</button></div></td></tr>)}</tbody></table></div>
 {!filtered.length&&<div className="safety-empty"><BookOpen size={26}/><strong>{rules.length?'没有匹配的规则':'还没有敏感词规则'}</strong><span>{rules.length?'调整筛选条件后重试。':'添加匹配词后，可在审核策略中配置拦截等级。'}</span></div>}
 <div className="safety-pagination"><span>共 {filtered.length} 条</span>{pageCount>1&&<div><button disabled={current<=1} onClick={()=>setPage(current-1)}>上一页</button><span>{current} / {pageCount}</span><button disabled={current>=pageCount} onClick={()=>setPage(current+1)}>下一页</button></div>}</div></section>}
 {tab===1&&<section className="safety-panel"><div className="safety-section-head"><div><h2>场景审核策略</h2><p>设置各场景的最低拦截等级。高于或等于该等级的规则将拦截内容。</p></div></div>
 <div className="safety-policy-grid">{safetyScopes.map(k=><article className="safety-policy-card" key={k}><div><h3>{k}</h3><label className="safety-check"><input type="checkbox" disabled={!editable} aria-label={k+"审核策略"} checked={policyDraft[k].enabled} onChange={e=>setPolicyDraft({...policyDraft,[k]:{...policyDraft[k],enabled:e.target.checked}})}/>启用</label></div><p>{scopeHelp[k]}</p><label>最低拦截等级<select disabled={!editable||!policyDraft[k].enabled} value={policyDraft[k].minLevel} onChange={e=>setPolicyDraft({...policyDraft,[k]:{...policyDraft[k],minLevel:e.target.value as SafetyLevel}})}>{safetyLevels.map(l=><option key={l}>{l}</option>)}</select></label></article>)}</div>
 <p className="safety-hint">停用场景将跳过该场景的词库拦截。词库规则和其他场景配置保持不变。</p>
 <div className="safety-dialog-actions"><button disabled={!dirty} onClick={()=>{setPolicyDraft(structuredClone(safetyPolicies(store)));setPolicyBase(version)}}>撤销修改</button><button className="primary" disabled={!dirty||!editable} onClick={()=>openConfirm({title:'保存审核策略？',description:'新策略将在后续检查时生效。变更场景：'+safetyScopes.filter(k=>JSON.stringify(policyDraft[k])!==JSON.stringify(safetyPolicies(store)[k])).map(k=>k+'（'+(policyDraft[k].enabled?'最低拦截 '+policyDraft[k].minLevel+'风险':'停用拦截')+'）').join('、'),run:()=>saveSafetyPolicies(store,user,policyDraft,policyBase)})}>保存策略</button></div></section>}
 {tab===2&&<section className="safety-panel"><div className="safety-section-head"><div><h2>策略测试</h2><p>使用当前已保存的规则模拟检查，不会发布或发送测试文本。</p></div><FlaskConical size={21}/></div>
 <div className="safety-test"><label>测试场景<select value={testScope} onChange={e=>{setTestScope(e.target.value as SafetyScope);setTested(null)}}>{safetyScopes.map(k=><option key={k}>{k}</option>)}</select></label>
 <label>测试文本<textarea maxLength={2000} placeholder="输入需要验证的内容" value={testText} onChange={e=>{setTestText(e.target.value);setTested(null)}}/></label>
 <div className="safety-dialog-actions"><button onClick={()=>{setTestText('');setTested(null)}} disabled={!testText}>清空</button><button className="primary" disabled={!testText.trim()||serverMode&&!connected} onClick={()=>{const r=evaluateSafety(store,testText,testScope);setTested({...r,version,enabled:r.policy.enabled,minLevel:r.policy.minLevel})}}>运行测试</button></div>
 {tested&&tested.version!==version&&<p className="safety-hint" role="status">配置版本已变化，请重新运行测试。</p>}
 {tested&&<div className={'safety-result '+(tested.blocked?'blocked':'')} role="status">{tested.blocked?<ShieldAlert size={20}/>:<Check size={20}/>}<div><strong>{tested.blocked?'已拦截':'通过检查'}</strong><p>版本 v{tested.version} · {tested.enabled?'场景已启用':'场景已停用'} · 匹配 {tested.matches.length} 条规则</p>{tested.matches.map(r=><small key={r.id}>{r.term} · {ruleLevel(r)}风险 · {!tested.enabled?'场景已停用':safetyLevels.indexOf(ruleLevel(r))>=safetyLevels.indexOf(tested.minLevel)?'触发拦截':'低于拦截等级'}</small>)}</div></div>}</div></section>}
 {tab===3&&<section className="safety-panel"><div className="safety-section-head"><div><h2>版本记录</h2><p>每次规则或策略变更都会保留配置快照，恢复操作会生成新版本。</p></div></div>
 <label className="safety-history-search"><Search size={16}/><input aria-label="搜索版本记录" placeholder="搜索版本、操作或操作人" value={historyQuery} onChange={e=>{setHistoryQuery(e.target.value);setHistoryPage(1)}}/></label>
 <div className="safety-history">{historyFiltered.slice((currentHistoryPage-1)*10,currentHistoryPage*10).map(h=><article key={h.version}><div className="safety-history-icon"><History size={17}/></div><div><strong>v{h.version} · {h.action}</strong><p>{date(h.time)} · {h.actorId||'系统'} · {h.ruleCount} 条规则</p></div><div className="safety-row-actions"><button disabled={busy} onClick={()=>openVersion(h.version)}>查看</button>{h.version===version?<span className="safety-badge on">当前版本</span>:<button disabled={!editable} onClick={()=>openVersion(h.version,true)}><RotateCcw size={14}/>恢复</button>}</div></article>)}</div>
 {!historyFiltered.length&&<p className="safety-hint">没有匹配的版本记录。</p>}
 {historyPages>1&&<div className="safety-pagination"><span>共 {historyFiltered.length} 个版本</span><div><button disabled={currentHistoryPage<=1} onClick={()=>setHistoryPage(currentHistoryPage-1)}>上一页</button><span>{currentHistoryPage} / {historyPages}</span><button disabled={currentHistoryPage>=historyPages} onClick={()=>setHistoryPage(currentHistoryPage+1)}>下一页</button></div></div>}</section>}
 </>}
 {draft&&<RuleDialog key={draft.id||'new'} draft={draft} rules={rules} busy={busy} error={serverMode&&!connected?connectionError:''} close={()=>setDraft(null)} save={saveDraft}/>}
 {bulk&&<BulkDialog store={store} busy={busy} error={serverMode&&!connected?connectionError:''} close={()=>setBulk(false)} save={saveBulk}/>}
 {confirm&&<Confirm busy={busy} title={confirm.title} description={confirm.description} close={()=>setConfirm(null)} confirm={async()=>{if(confirm.baseVersion!==version){notify('配置已变化，请重新操作。');setConfirm(null);return}const next=confirm.run();if(await commit(next,'配置已更新')){setPolicyDraft(structuredClone(safetyPolicies(next)));setPolicyBase(safetyVersion(next));setConfirm(null)}}}/>}
 {viewSnapshot&&<VersionDetail snapshot={viewSnapshot} close={()=>setViewSnapshot(null)}/>}
 </div>;
}
function VersionDetail({snapshot,close}:{snapshot:SafetySnapshot;close:()=>void}){
 const ref=useDialogKeyboard(true,close);
 return <div className="overlay" onClick={close}><div ref={ref} className="modal safety-dialog safety-version-detail" role="dialog" aria-modal="true" aria-label={'版本 v'+snapshot.version} onClick={e=>e.stopPropagation()}>
 <div className="safety-dialog-head"><div><h2>版本 v{snapshot.version}</h2><p>{snapshot.action} · {date(snapshot.time)}</p></div><button className="safety-close" aria-label="关闭" onClick={close}>×</button></div>
 <div className="safety-snapshot-body"><h3>场景策略</h3>{safetyScopes.map(k=><p key={k}>{k} · {snapshot.policies[k].enabled?'启用，最低拦截等级 '+snapshot.policies[k].minLevel:'已停用'}</p>)}
 <h3>敏感词规则（{snapshot.rules.length}）</h3>{snapshot.rules.length?snapshot.rules.map(r=><p key={r.id}>{r.term} · {r.scope} · {ruleLevel(r)}风险 · {r.enabled?'启用':'停用'}</p>):<p>暂无规则</p>}</div>
 <div className="safety-dialog-actions"><button onClick={close}>关闭</button></div></div></div>;
}
