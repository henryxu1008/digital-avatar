import {useState} from 'react';
import type {Store,User} from './identity';
import {safetyRulesFor,safetyScopes,saveSafetyRule,removeSafetyRule,contentBlocked} from './content-safety';
import type {SafetyRule,SafetyScope} from './content-safety';
export function SafetyPanel({store,user,setStore,notify}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void}){
 const [draft,setDraft]=useState<{id?:string;term:string;scope:SafetyScope;enabled:boolean}>({term:'',scope:'对话输入',enabled:true});
 const [test,setTest]=useState(''),[scope,setScope]=useState<SafetyScope>('对话输入'),[result,setResult]=useState(''),[remove,setRemove]=useState('');
 function commit(next:Store){if(next===store){notify('操作失败，请检查内容与权限');return false}setStore(next);notify('规则已更新');return true}
 const reset=()=>setDraft({term:'',scope:'对话输入',enabled:true});
 return <section className="table-wrap"><h2>内容安全规则</h2><p className="muted">本地文字匹配规则，正式内容审核服务及语义识别待接入。</p>
 <form onSubmit={e=>{e.preventDefault();if(commit(saveSafetyRule(store,user,draft)))reset()}}>
 <label className="field">匹配词<input maxLength={100} value={draft.term} onChange={e=>setDraft({...draft,term:e.target.value})}/></label>
 <label className="field">适用范围<select value={draft.scope} onChange={e=>setDraft({...draft,scope:e.target.value as SafetyScope})}>{safetyScopes.map(s=><option key={s}>{s}</option>)}</select></label>
 <label className="source"><input type="checkbox" checked={draft.enabled} onChange={e=>setDraft({...draft,enabled:e.target.checked})}/>启用</label>
 <div className="actions">{draft.id&&<button type="button" onClick={reset}>取消编辑</button>}<button className="primary" disabled={!draft.term.trim()}>保存规则</button></div></form>
 <table><thead><tr><th>匹配词</th><th>范围</th><th>状态</th><th>操作</th></tr></thead><tbody>{safetyRulesFor(store,user).map(r=><tr key={r.id}><td>{r.term}</td><td>{r.scope}</td><td>{r.enabled?'启用':'停用'}</td><td><div className="actions"><button onClick={()=>setDraft(r)}>编辑</button><button onClick={()=>commit(saveSafetyRule(store,user,{...r,enabled:!r.enabled}))}>{r.enabled?'停用':'启用'}</button><button onClick={()=>setRemove(r.id)}>删除</button></div></td></tr>)}</tbody></table>
 {!safetyRulesFor(store,user).length&&<p className="muted">暂无规则</p>}
 <h3>规则测试</h3><label className="field">测试范围<select value={scope} onChange={e=>{setScope(e.target.value as SafetyScope);setResult('')}}>{safetyScopes.map(s=><option key={s}>{s}</option>)}</select></label>
 <label className="field">测试文本<textarea maxLength={2000} value={test} onChange={e=>{setTest(e.target.value);setResult('')}}/></label><button disabled={!test.trim()} onClick={()=>setResult(contentBlocked(store,test,scope)?'命中拦截规则':'未命中规则')}>测试已保存规则</button>{result&&<p role="status">{result}</p>}
 {remove&&<div className="overlay"><div className="modal" role="dialog" aria-label="删除规则确认"><h2>删除规则？</h2><div className="modal-actions"><button onClick={()=>setRemove('')}>取消</button><button className="primary" onClick={()=>{if(commit(removeSafetyRule(store,user,remove))){if(draft.id===remove)reset();setRemove('')}}}>确认删除</button></div></div></div>}
 </section>
}
