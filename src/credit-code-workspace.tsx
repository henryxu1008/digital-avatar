import {randomId} from './random-id.ts';
import {useState,useEffect} from 'react';
import {accountCreditCode,publishedCodes,type PublishedCode} from './account-credits-client';
import type {Store,User} from './identity';
import type {WalletKind} from './student-wallet';
import {creditCodesFor,codeUses,createCreditCode,setCreditCodeEnabled,campusDateTime} from './credit-governance';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {persistEditorStore} from './local-persistence';

export function CreditCodeWorkspace({store,user,setStore,notify}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void}){
 const [open,setOpen]=useState(false),[code,setCode]=useState(''),[amount,setAmount]=useState(''),[kind,setKind]=useState<WalletKind>('赠送'),[limit,setLimit]=useState(''),[expiry,setExpiry]=useState('');
 const [query,setQuery]=useState(''),[status,setStatus]=useState(''),[page,setPage]=useState(0);
 const [toggle,setToggle]=useState<{code:string;enabled:boolean;version?:number}|null>(null),[error,setError]=useState('');
 const [catalog,setCatalog]=useState<PublishedCode[]>([]);
 const [reload,refresh]=useState(0),[busy,setBusy]=useState(false);
 useEffect(()=>{
  if(!store.school)return;
  let current:AbortController|undefined;
  const read=()=>{
   current?.abort();
   current=new AbortController();
   const {signal}=current;
   publishedCodes(user.id,signal).then(rows=>{if(!signal.aborted)setCatalog(rows)})
    .catch(e=>{if(!signal.aborted){setCatalog([]);notify(e instanceof Error?e.message:'兑换码读取失败。')}});
  };
  read();window.addEventListener('focus',read);window.addEventListener('online',read);
  return()=>{current?.abort();window.removeEventListener('focus',read);window.removeEventListener('online',read)};
 },[user.id,!!store.school,reload]);
 const source=store.school?catalog:creditCodesFor(store,user);
 const byCode=new Map(catalog.map(c=>[c.code,c]));
 const uses=(id:string)=>store.school?byCode.get(id)?.uses??0:codeUses(store,id);
 function close(){
  if(open){setCode('');setAmount('');setLimit('');setExpiry('');setKind('赠送')}
  setOpen(false);setToggle(null);setError('');
 }
 const dialog=useDialogKeyboard(open||!!toggle,close);
 function commit(next:Store,message:string){
  if(next===store){notify('操作未完成，请检查输入或当前状态');return false}
  try{persistEditorStore(next,store);setStore(next);notify(message);return true}
  catch(e){notify(e instanceof Error?e.message:'保存失败');return false}
 }
 async function save(){
  if(busy)return;
  const normalized=code.trim().toUpperCase(),d=campusDateTime(expiry);
  if(!/^[A-Z0-9-]{6,40}$/.test(normalized)||normalized.startsWith('DEMO-')){setError('兑换码须为 6 至 40 位字母、数字或连字符，且不能使用 DEMO- 前缀。');return}
  if(source.some(c=>c.code===normalized)){setError('该兑换码已存在，请更换。');return}
  if(!d||d.getTime()<=Date.now()){setError('请选择晚于当前时间的北京时间。');return}
  if(store.school){
   setBusy(true);
   try{
    await accountCreditCode(user.id,'create',normalized,{amount:+amount,kind,limit:+limit,expiresAt:d.toISOString()});
    close();setPage(0);setQuery('');setStatus('');notify('兑换码已创建');
   }catch(e){setError(e instanceof Error?e.message:'兑换码创建失败。')}
   finally{setBusy(false);refresh(n=>n+1)}
   return;
  }
  if(commit(createCreditCode(store,user,{code,amount:+amount,kind,limit:+limit,expiresAt:d.toISOString()}),'兑换码已创建')){
   close();setPage(0);setQuery('');setStatus('');
  }
 }
 async function copy(value:string){
  try{await navigator.clipboard.writeText(value);notify('兑换码已复制')}
  catch{notify('无法访问剪贴板，请选中兑换码手动复制')}
 }
 async function confirmToggle(){
  if(busy||!toggle)return;
  if(store.school){
   setBusy(true);
   try{await accountCreditCode(user.id,'toggle',toggle.code,{enabled:!toggle.enabled,version:toggle.version});notify('兑换码状态已更新。')}
   catch(e){notify(e instanceof Error?e.message:'状态更新失败，请刷新后核对。')}
   finally{close();refresh(n=>n+1);setBusy(false)}
   return;
  }
  const next=setCreditCodeEnabled(store,user,toggle.code,!toggle.enabled,toggle.enabled);
  if(next===store){notify('兑换码状态已变化或已不可启用，请重新核对。');close();return}
  if(commit(next,toggle.enabled?'兑换码已停用':'兑换码已启用'))close();
 }
 const state=(c:ReturnType<typeof creditCodesFor>[number])=>!Number.isFinite(Date.parse(c.expiresAt))||Date.parse(c.expiresAt)<=Date.now()?'已过期':uses(c.code)>=c.limit?'已用完':!c.enabled?'已停用':'可用';
 const rows=source.filter(c=>(!status||state(c)===status)&&c.code.toLowerCase().includes(query.trim().toLowerCase()));
 const max=Math.max(0,Math.ceil(rows.length/10)-1),p=Math.min(page,max);
 return <section className="table-wrap">
  <div className="cw-code-toolbar"><div><h2>兑换码管理</h2><p>每个账号每码限用一次。创建后可停用兑换码。</p></div><button className="cw-primary" onClick={()=>setOpen(true)}>创建兑换码</button></div>
  <div className="cw-filters"><label>搜索兑换码<input value={query} placeholder="输入兑换码" onChange={e=>{setQuery(e.target.value);setPage(0)}}/></label>
   <label>状态<select value={status} onChange={e=>{setStatus(e.target.value);setPage(0)}}><option value="">全部状态</option>{['可用','已停用','已过期','已用完'].map(s=><option key={s}>{s}</option>)}</select></label></div>
  <div className="cw-table-scroll"><table><thead><tr><th>兑换码</th><th>积分</th><th>使用人数</th><th>截止时间</th><th>状态</th><th>操作</th></tr></thead>
   <tbody>{rows.slice(p*10,(p+1)*10).map(c=><tr key={c.code}><td>{c.code}{c.code.startsWith('DEMO-')&&<small className="training-sub">演示码</small>}</td><td>{c.amount} {c.kind}</td><td>{uses(c.code)} / {c.limit}</td>
    <td>{new Date(c.expiresAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}</td><td>{state(c)}</td>
    <td><div className="cw-row-actions">{state(c)==='可用'&&<button onClick={()=>void copy(c.code)}>复制</button>}
     {(state(c)==='可用'||!c.enabled&&Date.parse(c.expiresAt)>Date.now()&&uses(c.code)<c.limit)&&
      <button onClick={()=>setToggle({code:c.code,enabled:c.enabled,version:byCode.get(c.code)?.version})}>{c.enabled?'停用':'启用'}</button>}
     {(state(c)==='已过期'||state(c)==='已用完')&&<span>—</span>}</div></td></tr>)}</tbody></table></div>
  {!rows.length&&<div className="cw-empty">暂无符合条件的兑换码。</div>}
  <div className="cw-pagination"><span>共 {rows.length} 条</span>{max>0&&<div><button disabled={!p} onClick={()=>setPage(p-1)}>上一页</button><span>{p+1} / {max+1}</span><button disabled={p===max} onClick={()=>setPage(p+1)}>下一页</button></div>}</div>
  {open&&<div className="overlay"><div ref={dialog} className="modal cw-dialog" role="dialog" aria-modal="true" aria-label="创建兑换码">
   <h2>创建兑换码</h2><p className="muted">金额创建后不可修改，请核对兑换规则。</p>
   <form className="cw-code-form" onSubmit={e=>{e.preventDefault();save()}}>
    <label className="field">兑换码<input data-dialog-initial-focus required title="6 至 40 位字母、数字或连字符" maxLength={40} value={code} onChange={e=>{setCode(e.target.value);setError('')}}/></label>
    <button type="button" className="cw-generate" onClick={()=>{setCode(randomId().replaceAll('-','').slice(0,20).toUpperCase());setError('')}}>生成兑换码</button>
    <label className="field">积分数量<input type="number" min="0.0001" max="100000" step="0.0001" required value={amount} onChange={e=>setAmount(e.target.value)}/></label>
    <label className="field">积分类型<select value={kind} onChange={e=>setKind(e.target.value as WalletKind)}>{['赠送','订阅','充值'].map(k=><option key={k}>{k}</option>)}</select></label>
    <label className="field">可兑换人数<input type="number" min="1" max="100000" step="1" required value={limit} onChange={e=>setLimit(e.target.value)}/></label>
    <label className="field">截止时间（北京时间）<input type="datetime-local" required value={expiry} onChange={e=>setExpiry(e.target.value)}/></label>
    {error&&<p className="cw-error" role="alert">{error}</p>}
    <div className="modal-actions"><button type="button" onClick={close}>取消</button><button className="cw-primary">创建兑换码</button></div>
   </form>
  </div></div>}
  {toggle&&<div className="overlay" onClick={close}><div ref={dialog} className="modal cw-dialog" role="dialog" aria-modal="true" aria-label="确认兑换码状态" onClick={e=>e.stopPropagation()}>
   <h2>{toggle.enabled?'停用':'启用'}兑换码</h2><p className="muted">{toggle.code} · {toggle.enabled?'停用后将无法继续兑换。':'启用后符合条件的账户可以兑换。'}</p>
   <div className="modal-actions"><button onClick={close}>取消</button><button className="cw-primary" onClick={confirmToggle}>确认{toggle.enabled?'停用':'启用'}</button></div>
  </div></div>}
 </section>
}
