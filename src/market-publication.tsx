import {useState} from 'react';
import type {MarketCommand,MarketProduct,MarketState,SettlementBatch} from './service-market-client';
import {translate as tr} from './i18n';

export type SendMarketCommand=(command:MarketCommand)=>Promise<boolean>;
export const versionKey=(p:{id:string;version:number})=>p.id+':'+p.version;
const audiences={public:'公开',campus:'校内',course:'指定教学班'};
const states={pending:'待审核',rejected:'已驳回',publishing:'发布中',live:'已上架',withdrawn:'已下架'};

export function ServiceSummary({item,full=false}:{item:MarketProduct;full?:boolean}){
 return <>
  <div className="sm-row">
   <strong className="sm-name">{item.name}</strong>
   <small>v{item.version}</small>
   <span className="sm-badge" data-state={item.state}>{tr(states[item.state])}</span>
   <small>{tr(audiences[item.audience])} {item.courseId}</small>
  </div>
  <p>{item.description}</p>
  <small>{item.avatarName} · {item.model} · 输入 / 输出 {item.inputRate} / {item.outputRate} 积分/千 tokens</small>
  {full&&<>
   <small>发布者 {item.ownerId} · 平台佣金 {item.commissionRate}% · {item.allowOpen?'允许应用调用':'仅限站内调用'}</small>
   <small>分身版本 {item.avatarRevision} · 挂载版本 {item.mountRevision} · 模型版本 {item.modelRevision}</small>
   {!!item.resources?.length&&<p>挂载资源 {item.resources.join('、')}</p>}
   {item.reason&&<p>处理说明 {item.reason}</p>}
  </>}
 </>;
}

function Editor({state,initial,send,busy,close}:{state:MarketState;initial?:MarketProduct;send:SendMarketCommand;busy:boolean;close:()=>void}){
 const [name,setName]=useState(initial?.name??'');
 const [description,setDescription]=useState(initial?.description??'');
 const [avatar,setAvatar]=useState(initial?.avatarId??'');
 const [model,setModel]=useState(initial?.modelId??'');
 const [audience,setAudience]=useState(initial?.audience??'campus');
 const [course,setCourse]=useState(String(initial?.courseId??''));
 const [allowOpen,setOpen]=useState(initial?.allowOpen??false);
 const a=state.avatars.find(item=>item.avatarId===avatar),m=state.models.find(item=>item.modelId===model);
 const [inputRate,input]=useState(initial?.inputRate??'');
 const [outputRate,output]=useState(initial?.outputRate??'');
 const stale=initial&&!state.mine.some(p=>p.id===initial.id&&p.revision===initial.revision);
 return <form className="sm-box sm-stack" onSubmit={async event=>{
  event.preventDefault();
  if(!a||!m||busy||stale)return;
  const ok=await send({action:'submit',...(initial?{id:initial.id}:{}),expectedRevision:initial?.revision??0,
   name:name.trim(),description:description.trim(),avatarId:a.avatarId,avatarRevision:a.avatarRevision,
   mountRevision:a.mountRevision,modelId:m.modelId,modelRevision:m.revision,inputRate,outputRate,
   audience,...(audience==='course'?{courseId:Number(course)}:{}),allowOpen:state.allowOpen&&audience==='public'&&allowOpen});
  if(ok)close();
 }}>
  <h3>{initial?'提交新版本':'发布服务'}</h3>
  <label>服务名称<input required maxLength={120} value={name} onChange={e=>setName(e.target.value)}/></label>
  <label>服务说明<textarea required maxLength={4000} value={description} onChange={e=>setDescription(e.target.value)}/></label>
  <div className="sm-grid">
   <label>我的分身<select required value={a?avatar:''} onChange={e=>setAvatar(e.target.value)}>
    <option value="">请选择分身</option>
    {state.avatars.map(item=><option key={item.avatarId} value={item.avatarId}>{item.name} · v{item.avatarRevision} · 挂载版本 {item.mountRevision}</option>)}
   </select></label>
   <label>服务模型<select required value={m?model:''} onChange={e=>{
    const selected=state.models.find(row=>row.modelId===Number(e.target.value));
    setModel(selected?.modelId??'');input(selected?.inputRate??'');output(selected?.outputRate??'');
   }}>
    <option value="">请选择模型</option>
    {state.models.map(item=><option key={item.modelId} value={item.modelId}>{item.model} · v{item.revision}</option>)}
   </select></label>
   <label>输入单价（积分/千 tokens）<input type="number" required min="0.0001" max="9999.9999" step="0.0001" value={inputRate} onChange={e=>input(e.target.value)}/></label>
   <label>输出单价（积分/千 tokens）<input type="number" required min="0.0001" max="9999.9999" step="0.0001" value={outputRate} onChange={e=>output(e.target.value)}/></label>
   <label>可见范围<select value={audience} onChange={e=>setAudience(e.target.value as MarketProduct['audience'])}>
    {Object.entries(audiences).map(([id,label])=><option value={id} key={id}>{tr(label)}</option>)}
   </select></label>
   {audience==='course'&&<label>教学班编号<input type="number" min="1" required value={course} onChange={e=>setCourse(e.target.value)}/></label>}
  </div>
  {state.allowOpen&&audience==='public'&&<label className="sm-check"><input type="checkbox" checked={allowOpen} onChange={e=>setOpen(e.target.checked)}/>允许授权应用调用</label>}
  <label className="sm-check"><input type="checkbox" required key={[a?.avatarId,a?.avatarRevision,a?.mountRevision,audience,course,allowOpen].join(':')}/>
   同意所选分身使用已挂载的技能和知识库回答购买者，不含私人笔记。新版本审核期间，旧版暂停服务。
  </label>
  {!state.avatars.length&&<p role="status">请先在校园工作台创建分身。</p>}
  {!state.models.length&&<p role="status">暂无可用的已发布模型。</p>}
  {stale&&<p role="alert">其他设备已更新此服务，请核对最新版本后重新编辑。</p>}
  <div className="sm-row"><button className="sm-primary" disabled={busy||!a||!m||stale||!name.trim()||!description.trim()}>提交审核</button>
   <button type="button" onClick={close}>取消</button>
  </div>
 </form>;
}

function Decision({item,review,send,busy,paused}:{item:MarketProduct;review:boolean;send:SendMarketCommand;busy:boolean;paused:boolean}){
 const [reason,explain]=useState('');
 const pending=item.state==='pending';
 const decide=(action:'withdraw'|'reject'|'approve')=>{
  if(action==='withdraw'&&!window.confirm('下架后现有链接与授权均无法继续调用。确认下架？'))return;
  void send({action,id:item.id,version:item.version,expectedRevision:item.revision,...(reason.trim()?{reason:reason.trim()}:{})});
 };
 return <div className="sm-row">
  <input aria-label="处理说明" placeholder="处理说明" maxLength={1000} value={reason} onChange={e=>explain(e.target.value)}/>
  {review&&pending?<><button disabled={busy||paused} className="sm-primary" onClick={()=>decide('approve')}>通过审核</button>
   <button disabled={busy||!reason.trim()} onClick={()=>decide('reject')}>驳回</button></>:
   <button disabled={busy} onClick={()=>decide('withdraw')}>{pending?'撤回申请':'下架服务'}</button>}
 </div>;
}

export function Publications({state,review,send,busy,open}:{state:MarketState;review:boolean;send:SendMarketCommand;busy:boolean;open:(p:MarketProduct)=>void}){
 const [editing,edit]=useState<MarketProduct|null>();
 const list=review?state.reviews:state.mine;
 if(!review&&editing!==undefined)return <Editor initial={editing??undefined} state={state} send={send} busy={busy} close={()=>edit(undefined)}/>;
 return <div className="sm-stack">
  {!review&&!state.paused&&<div><button className="sm-primary" disabled={busy} onClick={()=>edit(null)}>发布服务</button></div>}
  {!list.length&&<p>{review?'暂无待处理服务':'暂无已提交的服务'}</p>}
  {list.map(item=><article className="sm-box sm-stack" key={versionKey(item)+':'+item.revision}>
   <ServiceSummary item={item} full/>
   <div className="sm-row">
    {item.state==='live'&&<button onClick={()=>open(item)}>查看与分享</button>}
    {!review&&!state.paused&&item.state!=='pending'&&item.state!=='publishing'&&<button disabled={busy} onClick={()=>edit(item)}>提交新版本</button>}
   </div>
   {['pending','publishing','live'].includes(item.state)&&
    (!(review&&item.ownerId===state.actor?.sub&&item.state==='pending')?
     <Decision item={item} review={review} send={send} busy={busy} paused={state.paused}/>:<small>请由其他管理员审核。</small>)}
  </article>)}
 </div>;
}

const settlementLabels={pending:'待复核',approved:'待到账',paid:'已到账',rejected:'已驳回'};
export function Earnings({state,send,busy}:{state:MarketState;send:SendMarketCommand;busy:boolean}){
 const {actor,settlements}=state;
 const manage=settlements?.enabled&&actor?.role==='管理端'&&actor.permissions.includes('credits:manage');
 function release(row:SettlementBatch){
  const {status,batch,digest,ownerId,units}=row;
  if(window.confirm(tr('确认向作者发放积分？')+' '+ownerId+' · '+units/10000+' '+tr('积分')+'\n'+batch)){
   void send({action:status==='pending'?'settlement-approve':'settlement-retry',batch,digest});
  }
 }
 return <div className="sm-stack">
  {!state.earnings.length&&<p>暂无服务结算记录</p>}
  {state.earnings.length>0&&<small>作者绩效为累计计提，实际到账以钱包流水为准。</small>}
  {state.earnings.map(item=>{
   const {id,version}=item;
   const match=(r:{id:string;version:number})=>r.id===id&&r.version===version;
   const preview=settlements?.previews.find(match);
   return <article key={versionKey(item)} className="sm-box sm-stack">
   <strong>{item.name} · v{item.version} · {item.ownerId}</strong>
   <div className="sm-row"><span>已计提 {item.count} 次</span><span>扣款 {item.chargedUnits/10000} 积分</span>
    <span>作者绩效 {item.authorUnits/10000} 积分</span><span>平台留存 {item.platformUnits/10000} 积分</span></div>
   {preview&&<div className="sm-row">
    <span>待提交 {preview.count} 次 · {preview.units/10000} 积分</span>
    {manage&&<button disabled={busy} onClick={()=>void send({action:'settlement-propose',id,version,digest:preview.digest})}>提交结算</button>}
   </div>}
   {settlements?.batches.filter(match).map(row=><div key={row.batch} className="sm-stack">
    <div className="sm-row">
     <strong>{tr(settlementLabels[row.status])}</strong><span>{row.count} 次 · {row.units/10000} 积分</span>
     <small>{new Date(row.createdAt).toLocaleString()}</small>
     {row.proposer&&<small>提交人 {row.proposer}</small>}
     {row.reviewer&&<small>复核人 {row.reviewer}</small>}
     {manage&&row.status==='pending'&&<>
      {actor?.sub!==row.proposer&&<button disabled={busy} onClick={()=>release(row)}>复核并发放</button>}
      <button disabled={busy} onClick={()=>void send({action:'settlement-reject',batch:row.batch,digest:row.digest})}>驳回结算</button>
     </>}
     {manage&&row.status==='approved'&&actor?.sub===row.reviewer&&
      <button disabled={busy} onClick={()=>release(row)}>按原批次重试</button>}
    </div>
    <small>结算批次 {row.batch}</small>
    {row.attempt&&<small>钱包流水号 {row.attempt}</small>}
   </div>)}
  </article>})}
 </div>;
}
