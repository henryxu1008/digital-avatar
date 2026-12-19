import {useState} from 'react';
import type {Store,User} from './identity';
import {activeUser,audit} from './identity';
import {exportGrsaiProducts} from './grsai-products';
import {canManageAdminPage} from './admin-roles';
import {requestGrsai,validGrsaiModel,isGrsaiProvider,grsaiEndpoint,saveGrsaiEndpoint,validGrsaiEndpoint,grsaiTransport,saveGrsaiTransport} from './grsai-client';
import type {GrsaiRegion,GrsaiTransport} from './grsai-client';

export function GrsaiPanel({store,user,setStore}:{store:Store;user:User;setStore:(s:Store)=>void}){
 const [key,setKey]=useState(''),[model,setModel]=useState('gemini-3.1-pro'),[region,setRegion]=useState<GrsaiRegion>('domestic');
 const [question,setQuestion]=useState('你好，请介绍一下你的能力。'),[busy,setBusy]=useState(false),[result,setResult]=useState('');
 const [endpoint,setEndpoint]=useState(grsaiEndpoint);
 const [transport,setTransport]=useState(grsaiTransport);
 async function test(){if(busy)return;if(transport==='proxy'&&(!validGrsaiEndpoint(endpoint)||!saveGrsaiEndpoint(endpoint))||!saveGrsaiTransport(transport)){setResult('请检查调用方式和服务端代理地址。');return}setBusy(true);setResult('');try{const r=await requestGrsai({key,model,region},[{role:'user',content:question}]);setResult(r.text+'\n输入 '+r.inputTokens+' / 输出 '+r.outputTokens+' Token · '+r.model)}catch(e){setResult(e instanceof Error?e.message:'调用失败')}finally{setBusy(false)}}
 function register(){const actor=activeUser(store,user.id);if(!actor||!canManageAdminPage(store,actor,'模型管理')||!validGrsaiModel(model))return;
  if(store.models.some(m=>isGrsaiProvider(m.provider)&&m.name===model)){setResult('该 Grsai 模型已在目录中。');return}
  setStore(audit({...store,models:[...store.models,{id:Math.max(0,...store.models.map(m=>m.id))+1,provider:'Grsai',name:model,enabled:true}]},actor,'登记 Grsai 模型 '+model));setResult('已加入模型目录，可在场景路由或平台商品中选择。');
 }
 function exportProducts(){const products=exportGrsaiProducts(store,user,region);if(!products)return;
  if(!products.length){setResult('暂无可导出商品。请检查发布状态、Grsai 模型、安全规则及提示词与知识合计不超过 16000 字。');return}
  if(!window.confirm('导出文件包含商品提示词和知识内容，请仅交给可信运维人员。继续？'))return;
  const url=URL.createObjectURL(new Blob([JSON.stringify(products,null,2)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download='grsai-products.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  setStore(audit(store,user,'导出 Grsai 商用商品配置'));setResult('已导出 '+products.length+' 个商品。请由运维加载到网关。');
 }
 return <section className="table-wrap"><h2>Grsai 接入与测试</h2><p className="muted">密钥仅用于本次页面请求，刷新或离开页面后清除。测试会消耗 Grsai 余额。</p>
 <label className="field">调用方式<select value={transport} onChange={e=>{const value=e.target.value as GrsaiTransport;setTransport(value);saveGrsaiTransport(value);setResult('')}}><option value="direct">浏览器直连测试</option><option value="proxy">服务端代理</option></select></label>
 {transport==='direct'?<p className="muted">直连测试会从浏览器将 Key 发送到 Grsai 官方节点。请使用限额测试 Key。正式商用请通过服务端网关管理密钥。</p>:<>
 <label className="field">服务端代理地址<input value={endpoint} onChange={e=>setEndpoint(e.target.value)}/></label>
 <p className="muted">默认使用同源 /api/grsai。跨站部署须填写可信服务端的 HTTPS 地址，并配置允许的来源。密钥会发送到此地址。</p>
 <button disabled={!validGrsaiEndpoint(endpoint)} onClick={()=>setResult(saveGrsaiEndpoint(endpoint)?'代理地址已保存。':'保存失败。')}>保存代理地址</button></>}
 <form onSubmit={e=>{e.preventDefault();void test()}}>
 <label className="field">API Key<input type="password" autoComplete="off" required value={key} onChange={e=>setKey(e.target.value)}/></label>
 <label className="field">节点<select value={region} onChange={e=>setRegion(e.target.value as GrsaiRegion)}><option value="domestic">国内直连</option><option value="global">全球节点</option></select></label>
 <label className="field">模型名称<input required value={model} onChange={e=>setModel(e.target.value)}/></label>
 <label className="field">测试问题<textarea required maxLength={2000} value={question} onChange={e=>setQuestion(e.target.value)}/></label>
 <div className="modal-actions"><button className="primary" disabled={busy||!key.trim()||!validGrsaiModel(model)||!question.trim()}>发送真实测试</button><button type="button" disabled={busy||!validGrsaiModel(model)} onClick={register}>加入模型目录</button><button type="button" onClick={()=>{setKey('');setResult('')}}>清除密钥</button></div>
 </form><p className="muted">平台商品绑定已启用的 Grsai 模型并发布后，可导出网关配置。提示词与知识合计须在 16000 字以内。</p>
 {exportGrsaiProducts(store,user,region)&&<button onClick={exportProducts}>导出商用商品配置</button>}
 {result&&<pre role="status" style={{whiteSpace:'pre-wrap'}}>{result}</pre>}</section>;
}
