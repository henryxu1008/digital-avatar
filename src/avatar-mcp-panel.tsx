import {ResourcePicker} from './resource-picker';
import {useState,useRef} from 'react';
import type {Store,User} from './identity';
import {availableMcpTools,mountedMcpTools,mcpRefKey,callAuthorizedMcp,validateMcpInput,mcpResultFailed,recordMcpCall} from './platform-mcp';
import type {McpRef} from './platform-mcp';
import {useDialogKeyboard} from './use-dialog-keyboard';
import './platform-capabilities.css';

export function AvatarMcpPanel({store,user,avatarId,refs,onChange,commit}:{store:Store;user:User;avatarId:number;refs:McpRef[];onChange:(refs:McpRef[])=>void;commit:(s:Store,message:string)=>boolean}){
 const latest=useRef({store,commit});latest.current={store,commit};
 const available=availableMcpTools(store,user),mounted=mountedMcpTools(store,user,avatarId);
 const savedRefs=store.personal[user.id]?.avatars.find(a=>a.id===avatarId)?.mcpTools||[];
 const [open,setOpen]=useState(false),[selected,setSelected]=useState<McpRef[]>([]),[query,setQuery]=useState(''),[test,setTest]=useState<McpRef|null>(null),[raw,setRaw]=useState('{}'),[result,setResult]=useState(''),[busy,setBusy]=useState(false),[testKey,setTestKey]=useState('');
 const keys=new Set(available.map(x=>mcpRefKey(x.ref))),stale=refs.filter(r=>!keys.has(mcpRefKey(r)));
 const changed=JSON.stringify([...selected].map(mcpRefKey).sort())!==JSON.stringify([...refs].map(mcpRefKey).sort());
 const pending=JSON.stringify(refs.map(mcpRefKey).sort())!==JSON.stringify(savedRefs.map(mcpRefKey).sort());
 const selectedStale=selected.filter(r=>!keys.has(mcpRefKey(r)));
 const draftMounted=available.filter(x=>refs.some(r=>mcpRefKey(r)===mcpRefKey(x.ref)));
 const close=()=>{if(changed&&!window.confirm('放弃未保存的工具选择？'))return;setOpen(false)};
 const dialog=useDialogKeyboard(!!test,()=>{if(test){if(!busy)setTest(null)}else close()});
 async function run(){
  if(!test||busy)return;const tool=mounted.find(x=>mcpRefKey(x.ref)===mcpRefKey(test))?.tool;
  if(!tool){setResult('工具授权已失效，请重新选择。');return}
  try{validateMcpInput(raw,tool.inputSchema)}catch(e){setResult(e instanceof Error?e.message:'请输入有效 JSON 对象。');return}
  if(!window.confirm('将向外部 MCP 服务发送输入并调用工具，是否继续？'))return;
  setBusy(true);setResult('');const start=Date.now();let status:'成功'|'失败'='失败';
  try{const output=await callAuthorizedMcp(latest.current.store,user,avatarId,test,raw);setResult(JSON.stringify(output,null,2));status=mcpResultFailed(output)?'失败':'成功'}catch(e){setResult(e instanceof Error?e.message:'调用失败')}
  finally{
   const current=latest.current;
   try{
    if(store.school)await (await import('./school-tools')).recordSchoolTest(store,test,status,Date.now()-start,avatarId);
    else{
     const next=recordMcpCall(current.store,user,test,avatarId,status,Date.now()-start);
     if(next!==current.store)current.commit(next,'工具调用记录已保存');
    }
   }catch{setResult(v=>v+'\n调用记录未确认，请勿重复调用。')}finally{setBusy(false)}
  }
 }
 return <section className="avatar-feature"><div className="avatar-capability-heading"><h2>MCP 工具</h2><small>已选 {draftMounted.length} 个</small></div>
  <p>从平台开放的工具中选择。确认后需保存能力配置，测试时输入会发送至对应服务。</p>
  <div className="avatar-selected-summary avatar-resource-summary">{draftMounted.length?draftMounted.map(x=><span key={mcpRefKey(x.ref)} title={x.service.name}>{x.tool.name}{draftMounted.filter(v=>v.tool.name===x.tool.name).length>1?" · "+x.service.name:""}</span>):<small>暂未挂载可用工具</small>}</div>
  {!!stale.length&&<p className="cap-error">有 {stale.length} 个工具授权已失效，请在选择窗口移除。</p>}{pending&&<p className="muted">工具选择尚未保存，保存能力配置后生效。</p>}
  <div className="actions cap-avatar-actions"><button onClick={()=>{setSelected([...refs]);setQuery('');setOpen(true)}}>选择 MCP 工具</button>
   {mounted.length>1&&<select aria-label="选择测试工具" value={mounted.some(x=>mcpRefKey(x.ref)===testKey)?testKey:mcpRefKey(mounted[0].ref)} onChange={e=>setTestKey(e.target.value)}>{mounted.map(x=><option key={mcpRefKey(x.ref)} value={mcpRefKey(x.ref)}>{x.service.name} · {x.tool.name}</option>)}</select>}
   {!!mounted.length&&(()=>{const x=mounted.find(m=>mcpRefKey(m.ref)===testKey)||mounted[0];return <button disabled={pending} title={pending?'请先保存能力配置':undefined} onClick={()=>{setTest(x.ref);setRaw('{}');setResult('')}}>测试 {x.tool.name}</button>})()}</div>
  {open&&<ResourcePicker title="选择 MCP 工具"
   options={[...available.map(x=>({id:mcpRefKey(x.ref),name:x.tool.name,source:x.service.name,description:x.tool.description})),
    ...selectedStale.map(r=>({id:mcpRefKey(r),name:r.toolName,source:'已失效',description:'授权已失效，请移除',disabled:true}))]}
   selected={selected.map(mcpRefKey)} onClose={()=>setOpen(false)}
   onConfirm={ids=>{setSelected(available.filter(x=>ids.includes(mcpRefKey(x.ref))).map(x=>x.ref));setOpen(false);onChange(available.filter(x=>ids.includes(mcpRefKey(x.ref))).map(x=>x.ref))}}/>}
  {test&&<div className="overlay"><div ref={dialog} className="modal cap-dialog" role="dialog" aria-modal="true" aria-label="测试 MCP 工具">
   <div className="modal-head"><h2>测试 MCP 工具</h2><button disabled={busy} aria-label="关闭" onClick={()=>setTest(null)}>×</button></div>
   <label className="field">调用参数 JSON<textarea value={raw} onChange={e=>setRaw(e.target.value)}/></label>
   <details><summary>输入结构</summary><pre>{JSON.stringify(available.find(x=>mcpRefKey(x.ref)===mcpRefKey(test))?.tool.inputSchema||{},null,2)}</pre></details>
   {result&&<pre role="status">{result}</pre>}
   <div className="modal-actions"><button disabled={busy} onClick={()=>setTest(null)}>关闭</button><button className="primary" disabled={busy} onClick={()=>void run()}>{busy?'调用中…':'确认调用'}</button></div>
  </div></div>}
 </section>;
}
