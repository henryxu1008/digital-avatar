import {useState} from 'react';
import type {Store,User} from './identity';
import {governedAvatars,setAvatarRestriction} from './avatar-moderation';
export function AvatarGovernance({store,user,setStore,notify}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void}){
 const [query,setQuery]=useState(''),[selected,setSelected]=useState(''),[reason,setReason]=useState('');
 const all=governedAvatars(store,user),rows=all.filter(a=>(a.name+a.ownerName+a.ownerId).includes(query.trim())),current=all.find(a=>a.ownerId+'/'+a.id===selected);
 return <section className="table-wrap"><h2>分身展示与访问治理</h2><p className="muted">仅查看对外公开或授权访问的分身信息。限制后阻止外部访问，保留本人私有使用及原始配置。</p>
 <input aria-label="搜索分身" placeholder="搜索分身或所有者" value={query} onChange={e=>setQuery(e.target.value)}/>
 <table><thead><tr><th>分身</th><th>所有者</th><th>可见范围</th><th>治理状态</th><th>操作</th></tr></thead><tbody>{rows.map(a=><tr key={a.ownerId+'/'+a.id}><td>{a.name}</td><td>{a.ownerName} · {a.ownerId}</td><td>{a.visibility}</td><td>{a.restriction?.blocked?'已限制':'正常'}</td><td><button onClick={()=>{setSelected(a.ownerId+'/'+a.id);setReason('')}}>{a.restriction?.blocked?'恢复访问':'限制访问'}</button></td></tr>)}</tbody></table>{!rows.length&&<p className="empty">暂无匹配的对外分身</p>}
 {current&&<div className="overlay" onClick={()=>setSelected('')}><div className="modal" role="dialog" aria-label="分身访问治理" onClick={e=>e.stopPropagation()}><h2>{current.restriction?.blocked?'恢复':'限制'} {current.name} 的对外访问</h2>{current.restriction&&<p>上次原因：{current.restriction.reason}</p>}<label className="field">操作原因<textarea maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label><div className="modal-actions"><button onClick={()=>setSelected('')}>取消</button><button className="primary" disabled={!reason.trim()} onClick={()=>{const next=setAvatarRestriction(store,user,current.ownerId,current.id,!current.restriction?.blocked,reason);if(next===store){notify('操作失败，请检查权限');return}setStore(next);setSelected('');notify('访问状态已更新')}}>确认</button></div></div></div>}</section>
}
