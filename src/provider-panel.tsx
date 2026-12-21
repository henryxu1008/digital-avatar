import {useEffect,useRef,useState} from 'react';
import {configureProvider,hasProviderKey,listModels,parseNames,providers} from './provider-catalog';
import type {Provider} from './provider-catalog';
import './provider-panel.css';

export function ProviderPanel({owner,onImport}:{owner:string;onImport:(p:Provider,names:string[])=>void}){
 const [provider,select]=useState(providers[0]);
 return <details className="provider-panel">
  <summary>供应商接入与批量导入</summary>
  <label className="field">模型厂商<select value={provider.name} onChange={e=>select(providers[e.target.selectedIndex])}>
   {providers.map(p=><option key={p.name}>{p.name}</option>)}
  </select></label>
  <ProviderForm key={provider.name} owner={owner} p={provider} onImport={onImport}/>
 </details>
}
function ProviderForm({owner,p,onImport}:{owner:string;p:Provider;onImport:(p:Provider,names:string[])=>void}){
 const [draft,setDraft]=useState(''),[message,report]=useState(''),[busy,setBusy]=useState(false);
 const [names,setNames]=useState<string[]>([]),[filter,search]=useState(''),[selected,pick]=useState<string[]>([]),[manual,write]=useState('');
 const request=useRef<AbortController|null>(null);
 useEffect(()=>()=>request.current?.abort(),[]);
 const ready=hasProviderKey(owner,p);
 const visible=names.filter(n=>n.toLowerCase().includes(filter.trim().toLowerCase()));
 function configure(value:string){
  configureProvider(owner,p,value);setDraft('');setNames([]);pick([]);search('');write('');
  report(value?'已设置，可同步目录或直接测试已导入的模型。':'已清除密钥。');
 }
 async function sync(){
  const controller=new AbortController();request.current=controller;
  setBusy(true);report('');setNames([]);pick([]);search('');
  try{
   const ids=await listModels(owner,p,AbortSignal.any([controller.signal,AbortSignal.timeout(30000)]));
   setNames(ids);report(ids.length?'已读取 '+ids.length+' 个模型。':'目录为空，可手动填写模型 ID。');
  }catch(e){report(e instanceof Error?e.message:'读取失败。')}
  finally{setBusy(false)}
 }
 function submit(){
  try{
   const ids=[...new Set([...selected,...parseNames(manual,p)])];
   if(!ids.length)return report('请选择模型或填写模型 ID。');
   onImport(p,ids);write('');pick([]);report('');
  }catch(e){report(e instanceof Error?e.message:'导入失败。')}
 }
 return <>
  <p className="muted">{p.endpoint} · {ready?'已配置':'未配置'}。Key 仅供当前账号在本页复用，刷新或退出后清除。</p>
  <div className="provider-actions">
   <input type="password" aria-label="供应商 API Key" autoComplete="off" placeholder={ready?'输入新 Key 可替换':'输入 API Key'} maxLength={4096} disabled={busy} value={draft} onChange={e=>setDraft(e.target.value)}/>
   <button disabled={busy||!draft.trim()} onClick={()=>configure(draft.trim())}>{ready?'替换密钥':'设置密钥'}</button>
   {ready&&<button disabled={busy} onClick={()=>configure('')}>清除密钥</button>}
   <button disabled={!ready||busy||!!draft} onClick={sync}>{busy?'正在同步…':'同步模型目录'}</button>
  </div>
  {message&&<p role="status">{message}</p>}
  {!!names.length&&<>
   <div className="provider-actions"><input placeholder="筛选模型 ID" value={filter} onChange={e=>search(e.target.value)}/>
    <button onClick={()=>pick([...new Set([...selected,...visible])])}>全选当前结果</button>
    <button onClick={()=>pick([])}>取消全选</button></div>
   <div className="provider-options">{visible.map(id=><label key={id}><input type="checkbox" checked={selected.includes(id)} onChange={e=>pick(e.target.checked?[...selected,id]:selected.filter(v=>v!==id))}/>{id}</label>)}</div>
  </>}
  <label className="field">手动补充模型 ID<textarea rows={2} value={manual} placeholder="多个 ID 用逗号或换行分隔" onChange={e=>write(e.target.value)}/></label>
  <p className="muted">目录可见不代表有调用权限。新模型默认停用，按对话模板创建。请核对能力、接口和费率后启用，已有配置保留。</p>
  <button className="primary" disabled={busy||!!draft||(!selected.length&&!manual.trim())} onClick={submit}>导入模型（已选 {selected.length}）</button>
 </>
}
