import {useRef,useState} from 'react';
import {useDialogKeyboard} from './use-dialog-keyboard';
import type {Store,User} from './identity';
import type {DiscoverAgent} from './agent-directory';
import {savePlatformService,unpublishPlatformService,removePlatformService} from './platform-services';
import {serviceCategories,validTokenRate} from './service-policy';
export function PlatformServicePanel({store,user,agents,setStore,notify}:{store:Store;user:User;agents:DiscoverAgent[];setStore:(s:Store)=>void;notify:(m:string)=>void}){
 const blank=()=>({id:'',agentId:'',name:'',description:'',category:'学习辅导',inputRate:'',outputRate:''});
 const [draft,setDraft]=useState<ReturnType<typeof blank>|null>(null);
 const original=useRef(''),form=useRef<HTMLFormElement>(null);
 const open=(value:ReturnType<typeof blank>)=>{original.current=JSON.stringify(value);setDraft(value)};
 const close=()=>{if(draft&&JSON.stringify(draft)!==original.current&&!window.confirm('放弃尚未保存的平台商品修改？'))return;setDraft(null)};
 const dialogRef=useDialogKeyboard(!!draft,close);
 const patch=(v:Partial<ReturnType<typeof blank>>)=>setDraft(d=>d?{...d,...v}:d);
 const commit=(s:Store)=>{if(s===store){notify('未保存，请检查权限和必填信息');return false}setStore(s);notify('平台服务已更新');return true};
 const save=(publish:boolean)=>{if(!draft||!form.current?.reportValidity())return;if(!publish&&store.platformServices?.some(p=>p.id===draft.id&&p.published)&&!window.confirm('保存草稿将下架当前公开版本，继续？'))return;const {id,...rest}=draft;if(commit(savePlatformService(store,user,agents,{...rest,id:id||undefined},publish)))setDraft(null)};
 return <section className="training-table"><div className="course-list-toolbar"><h2>平台智能体商品</h2><button className="primary" onClick={()=>open(blank())}>新建平台商品</button></div>
 {!(store.platformServices||[]).length&&<p className="muted">暂无平台商品。配置智能体和费率后即可发布至资源广场。</p>}
 {(store.platformServices||[]).map(p=><div className="course-list-toolbar" key={p.id}><span>{p.name} · {p.published?'已发布':'草稿或已下架'} · {p.category} · 输入 {p.inputRate} / 输出 {p.outputRate} 积分 / 1000 Token</span><div className="actions"><button onClick={()=>open({id:p.id,agentId:p.agentId,name:p.name,description:p.description,category:p.category,inputRate:p.inputRate,outputRate:p.outputRate})}>编辑</button>{p.published?<button onClick={()=>{if(window.confirm('下架后将无法开启新会话，确定下架？'))commit(unpublishPlatformService(store,user,p.id))}}>下架</button>:(store.serviceUsage||[]).some(x=>x.ownerId==='platform'&&x.productId===p.id)?<small className="muted">已有计量记录，保留商品</small>:<button onClick={()=>{if(window.confirm('确定删除未使用的平台商品？'))commit(removePlatformService(store,user,p.id))}}>删除</button>}</div></div>)}
 {draft&&<div className="overlay" onClick={close}><div ref={dialogRef} className="modal" role="dialog" aria-modal="true" aria-label="平台商品配置" onClick={e=>e.stopPropagation()}><h2>平台商品配置</h2><form ref={form} onSubmit={e=>{e.preventDefault();save(true)}}>
 <label className="field">智能体<select required value={draft.agentId} onChange={e=>patch({agentId:e.target.value})}><option value="">选择平台智能体</option>{agents.filter(a=>!a.ownerId&&a.courseId===undefined).map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
 <label className="field">商品名称<input required maxLength={80} value={draft.name} onChange={e=>patch({name:e.target.value})}/></label>
 <label className="field">服务说明<textarea required maxLength={1000} value={draft.description} onChange={e=>patch({description:e.target.value})}/></label>
 <label className="field">业务分类<select value={draft.category} onChange={e=>patch({category:e.target.value})}>{serviceCategories.map(c=><option key={c}>{c}</option>)}</select></label>
 {(['inputRate','outputRate'] as const).map(k=><label className="field" key={k}>{k==='inputRate'?'输入':'输出'}费率（积分 / 1000 Token）<input required inputMode="decimal" aria-invalid={!!draft[k]&&!validTokenRate(draft[k])} value={draft[k]} onChange={e=>patch({[k]:e.target.value})}/></label>)}
 {(draft.inputRate&&!validTokenRate(draft.inputRate)||draft.outputRate&&!validTokenRate(draft.outputRate))&&<p role="alert">费率须大于 0，最多 4 位整数和 4 位小数。</p>}
 <div className="modal-actions"><button type="button" onClick={close}>取消</button><button type="button" onClick={()=>save(false)}>保存草稿</button><button className="primary">保存并发布</button></div></form></div></div>}</section>;
}
