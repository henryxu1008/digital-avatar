import {UnlockProvider} from './provider-access'
import {lockedCopy,seal,removeCopy} from './provider-storage'
import {serverAvailable,stored,changeStored} from './provider-catalog'
import {connectionLabels} from './model-connection';
import {providerLogos} from './provider-logos';
import {discoverySummary} from './provider-metadata';
import type {Discovery} from './provider-metadata';
import {useEffect,useRef,useState} from 'react';
import type {Model} from './identity';
import {configureProvider,hasProviderKey,pendingImports,workspaceFor,listModels,parseNames,providers} from './provider-catalog';
import type {Provider} from './provider-catalog';
import {useDialogKeyboard} from './use-dialog-keyboard';
import './provider-panel.css';

type Context={owner:string;models:Model[]};
function Badge({name}:{name:string}){
 const logo=providerLogos.get(name);
 return <span aria-hidden="true" className="vendor-logo">{logo?<img src={logo} alt=""/>:name.slice(0,1)||'▦'}</span>
}
export function ProviderList({owner,models,value,onChange}:Context&{value:string;onChange:(v:string)=>void}){
 const [query,setQuery]=useState('');
 const counts=new Map<string,number>();
 for(const m of models)counts.set(m.provider,(counts.get(m.provider)||0)+1);
 const items=[...new Set([...providers.map(p=>p.name),...counts.keys()])];
 const visible=items.filter(n=>n.toLowerCase().includes(query.trim().toLowerCase()));
 return <div className="vendor-list" aria-label="供应商列表">
  <h3>模型供应商</h3>
  <select aria-label="选择供应商" value={value} onChange={e=>onChange(e.target.value)}>
   <option value="">全部模型（{models.length}）</option>
   {items.map(n=><option key={n}>{n}</option>)}
  </select>
  <input placeholder="搜索供应商" aria-label="搜索供应商" value={query} onChange={e=>setQuery(e.target.value)}/>
  <div className="vendor-scroll">
   {['',...visible].map(n=>{
    const p=providers.find(item=>item.name===n);
    return <button key={n} aria-pressed={value===n} onClick={()=>onChange(n)}>
     <Badge name={n}/><span>{n||'全部模型'}</span>
     {p&&hasProviderKey(owner,p)&&<i aria-label="已配置密钥"/>}
     <small>{n?counts.get(n)||0:models.length}</small>
    </button>
   })}
   {!visible.length&&<p className="muted">未找到供应商</p>}
  </div>
 </div>
}
type PanelProps=Context&{p:Provider;startWithKey?:boolean;onImport:(p:Provider,names:string[],hints:Map<string,Discovery>)=>void;onChange:()=>void};
export function ProviderPanel({owner,p,models,onImport,onChange,startWithKey=false}:PanelProps){
 const [draft,setDraft]=useState(''),[message,report]=useState(''),[busy,setBusy]=useState(false);
 const [names,setNames]=useState<string[]>([]),[filter,search]=useState(''),[selected,pick]=useState<string[]>([]),[manual,write]=useState('');
 const [mode,show]=useState<''|'sync'|'manual'|'key'>(startWithKey?'key':'');
 const hints=useRef(new Map<string,Discovery>());
 const [status,setStatus]=useState('');
 const request=useRef<AbortController|null>(null);
 useEffect(()=>()=>request.current?.abort(),[]);
 const ready=hasProviderKey(owner,p),local=lockedCopy(owner,p),remote=stored(owner,p);
 const [choice,choose]=useState(''),[password,setPassword]=useState('');
 const storage=remote?'server':choice||(local?'local':serverAvailable(owner)?'server':'local');
 const [saving,saveBusy]=useState(false);

 const [space,setSpace]=useState(()=>workspaceFor(owner,p));
 function openKey(){
  setSpace(workspaceFor(owner,p));choose(storage);show('key')
 }
 const invalidSpace=!!space.trim()&&!/^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/i.test(space.trim());
 const pending=new Set(pendingImports(models,p,hints.current).map(m=>m.name));
 const known=new Set(models.filter(m=>m.connection?.kind===p.kind&&m.connection.endpoint?.replace(/\/+$/,'')===p.endpoint).map(m=>m.name));
 for(const name of pending)known.delete(name);
 const visible=names.filter(n=>n.toLowerCase().includes(filter.trim().toLowerCase()));
 const available=visible.filter(n=>!known.has(n));
 function close(){
  if(saving&&mode==='key')return;setPassword('');choose('');request.current?.abort();setSpace(workspaceFor(owner,p));setBusy(false);show('');setDraft('');report('');pick([]);search('');write('');setNames([]);
 }
 const dialog=useDialogKeyboard(!!mode,close);
 async function saveKey(andSync=false,clear=false){
  const value=draft.trim(),workspace=space.trim()
  saveBusy(true);report('')
  try{
   if(clear){
    if(remote)await changeStored(owner,p,'','')
    if(local)removeCopy(owner,p)
    configureProvider(owner,p,'')
   }else if(storage==='server'){
    await changeStored(owner,p,value,workspace)
    if(local)removeCopy(owner,p)
   }else{
    if(storage==='local')await seal(owner,p,password,value,workspace)
    configureProvider(owner,p,value,workspace)
   }
   setPassword('');setDraft('');choose('');onChange()
   setStatus(clear?'密钥已清除':storage==='server'?'已保存到服务端':storage==='local'?'已在本机加密保存':'仅当前页面有效')
   if(andSync)await sync()
   else show('')
  }catch(e){report(e instanceof Error?e.message:'保存失败')}
  finally{saveBusy(false)}
 }
 async function sync(testOnly=false){
  if(!hasProviderKey(owner,p))return;
  const controller=new AbortController();request.current=controller;
  if(!testOnly)show('sync');
  hints.current=new Map();setStatus('');setBusy(true);report('');setNames([]);pick([]);search('');
  try{
   const ids=await listModels(owner,p,AbortSignal.any([controller.signal,AbortSignal.timeout(30000)]),hints.current);
   if(controller.signal.aborted)return;
   if(testOnly){setStatus('目录连接成功 · 返回 '+ids.length+' 个模型');return}
   setNames(ids);if(!ids.length)report('目录为空，可手动填写模型 ID。');
  }catch(e){if(!controller.signal.aborted)(testOnly?setStatus:report)(e instanceof Error?e.message:'读取失败。')}
  finally{if(!controller.signal.aborted)setBusy(false)}
 }
 function submit(){
  try{
   const ids=mode==='manual'?parseNames(manual,p):selected;
   if(!ids.length)return report('请选择模型或填写模型 ID。');
   onImport(p,ids,mode==='manual'?new Map():hints.current);close();
  }catch(e){report(e instanceof Error?e.message:'导入失败。')}
 }
 const title=mode==='key'?'供应商配置':mode==='manual'?'批量添加模型':'同步模型目录';
 const input=<input type="password" aria-label="供应商 API Key" autoComplete="off" placeholder={ready?'输入新密钥':'输入 '+p.name+' API Key'} maxLength={4096} value={draft} onChange={e=>setDraft(e.target.value)}/>;
 return <div className="vendor-connect">
  <div className="vendor-line"><Badge name={p.name}/><strong>{p.name}</strong>
   <span className={'model-catalog-status'+(ready?' active':'')}>{remote?'已保存到服务端':local?ready?'本机已解锁':'本机待解锁':ready?'本页已配置':'未配置密钥'}</span>
   {ready&&<button disabled={busy} onClick={()=>openKey()}>供应商配置</button>}
  </div>
  <p>{connectionLabels[p.kind]} · {p.endpoint}</p>
  {local&&!ready&&<UnlockProvider owner={owner} p={p} done={()=>{setSpace(workspaceFor(owner,p));onChange()}}/>}
  <div className="vendor-key">
   <button className="primary" disabled={busy} onClick={()=>ready?sync():openKey()}>{ready?'同步模型目录':'供应商配置'}</button>
   <button disabled={busy} onClick={()=>show('manual')}>手动添加</button>
   {ready&&<button disabled={busy} onClick={()=>sync(true)}>{busy?'检测中…':'测试连接'}</button>}
  </div>
  {status&&<p role="status">{status}</p>}
  {mode&&<div className="overlay" onClick={close}><div className={'modal vendor-modal'+(mode==='sync'?' vendor-sync-modal':'')} ref={dialog} role="dialog" aria-modal="true" aria-label={title} onClick={e=>e.stopPropagation()}>
   <div className="modal-head"><h2><Badge name={p.name}/>{title} · {p.name}</h2><button aria-label="关闭" onClick={close}>×</button></div>
   {mode==='key'?<>
    <div className="managed-summary"><dl><dt>服务节点</dt><dd>{p.name}</dd><dt>协议</dt><dd>{connectionLabels[p.kind]}</dd><dt>基础地址</dt><dd>{p.endpoint}</dd></dl></div>
    {p.region&&<><label className="field">业务空间 ID（可选）<input value={space} maxLength={63} onChange={e=>setSpace(e.target.value)} placeholder="填写后查询百炼详细模型目录"/></label>
    <p>{invalidSpace?'请填写有效的业务空间 ID。':space.trim()?'目录服务：'+space.trim()+'.'+p.region+'.maas.aliyuncs.com':'留空使用兼容目录，部分模型可能没有能力信息。'}</p></>}
    <label className="field">{ready?'替换 API Key':'API Key'}{input}</label>
    <label className="field">保存方式<select aria-label="保存方式" value={storage} disabled={saving} onChange={e=>{choose(e.target.value);setPassword('')}}>
     {serverAvailable(owner)&&<option value="server">服务端加密保存</option>}
     {!remote&&<option value="local">本机加密保存</option>}
     {!remote&&!local&&<option value="session">仅当前页面</option>}
    </select></label>
    {storage==='local'?<><label className="field">设置解锁口令<input type="password" autoComplete="new-password" value={password} onChange={e=>setPassword(e.target.value)}/></label><p>密钥仅加密保存在本浏览器。口令至少 12 个字符，刷新后用口令解锁。忘记口令需重新配置，清除站点数据会删除密文。</p></>:<p>{storage==='server'?'绑定当前服务端账号，刷新后可同步目录、测试文本模型并创建和调试技能。':'当前未使用服务端保存，刷新即失效。可选择本机加密保存。'}</p>}
    {message&&<p role="alert">{message}</p>}
    <div className="modal-actions">
     {(ready||local)&&<button disabled={saving} onClick={()=>saveKey(false,true)}>清除密钥</button>}
     <button disabled={saving||invalidSpace||!draft.trim()} onClick={()=>saveKey()}>保存配置</button>
     <button className="primary" disabled={saving||invalidSpace||!draft.trim()||busy} onClick={()=>saveKey(true)}>配置并同步</button>
    </div>
   </>:mode==='sync'?<>
    <div className="vendor-sync-body">
     <section className="vendor-sync-catalog">
      <div className="vendor-sync-heading"><div><h3>模型目录</h3><p>搜索模型 ID，勾选需要导入的模型。</p></div><span>{names.length} 个模型</span></div>
      <input data-dialog-initial-focus aria-label="筛选模型" placeholder="搜索模型 ID" value={filter} onChange={e=>search(e.target.value)}/>
      <div className="vendor-sync-toolbar"><span>当前结果 {visible.length} 个</span>
       <button disabled={!available.length||available.every(id=>selected.includes(id))} onClick={()=>pick([...new Set([...selected,...available])])}>全选当前结果</button>
      </div>
      {busy?<p role="status">正在读取模型目录…</p>:<div className="vendor-choices">
       {visible.map(id=><label key={id} className={selected.includes(id)?'is-selected':''}>
        <input type="checkbox" disabled={known.has(id)} checked={known.has(id)||selected.includes(id)} onChange={e=>pick(e.target.checked?[...selected,id]:selected.filter(v=>v!==id))}/>
        <span className="vendor-model-id">{id}</span>
        <small>{known.has(id)?'已导入':(pending.has(id)?'补齐能力 · ':'')+discoverySummary(hints.current.get(id))}</small>
       </label>)}
       {!visible.length&&<p>没有匹配的模型</p>}
      </div>}
     </section>
     <section className="vendor-sync-selection">
      <div className="vendor-sync-heading"><div><h3>待导入</h3><p>确认本次选择的模型。</p></div><span>{selected.length} 个</span></div>
      {selected.length?<><button className="vendor-clear-selection" onClick={()=>pick([])}>取消全选</button>
       <div className="vendor-selected-list">{selected.map(id=><div key={id}><span>{id}</span><button aria-label={'移除 '+id} onClick={()=>pick(selected.filter(v=>v!==id))}>×</button></div>)}</div>
      </>:<div className="vendor-selection-empty">尚未选择模型</div>}
     </section>
    </div>
    {message&&<p role="alert">{message}</p>}
    <div className="vendor-sync-footer"><p>新模型默认停用。目录可见不代表有调用权限，缺少能力信息时需手动确认。</p>
     <div className="modal-actions"><button onClick={()=>{show('manual');report('')}}>手动添加</button><button onClick={close}>取消</button>
      <button className="primary" disabled={busy||!selected.length} onClick={submit}>导入模型{selected.length?'（'+selected.length+'）':''}</button></div>
    </div>
   </>:<>
    <label className="field">模型 ID<textarea rows={5} autoComplete="off" data-dialog-initial-focus placeholder="每行一个模型 ID，也可用逗号分隔" value={manual} onChange={e=>write(e.target.value)}/></label>
    {message&&<p role="alert">{message}</p>}
    {!busy&&<><p>新模型默认停用。目录可见不代表有调用权限，缺少能力信息时需手动确认。</p>
    <div className="modal-actions"><button onClick={close}>取消</button>
    <button className="primary" disabled={!manual.trim()} onClick={submit}>导入模型</button></div></>}
   </>}
  </div></div>}
 </div>
}
