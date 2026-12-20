import {useEffect,useRef,useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Store,User} from './identity';
import {AttachmentView,storeChatAttachment,removeChatAttachment} from './chat-attachments';
import {mediaTasks,mediaTaskLabels,mediaUnits,mediaModelAvailable,mediaPoints,mediaSpendIssue,mediaSignature,settleMedia} from './media-billing';
import type {MediaTask} from './media-billing';
import {generateMedia} from './media-client';
import {mediaRequestDestination} from './media-protocols';
import {spendablePoints} from './wallet-allocation';

async function durationOf(blob:Blob,task:MediaTask,signal:AbortSignal):Promise<number>{
 if(task==='image-generation')return 1;
 return new Promise((resolve,reject)=>{
  const element=document.createElement(task==='speech-synthesis'?'audio':'video'),url=URL.createObjectURL(blob);
  const finish=(value?:number)=>{clearTimeout(timer);signal.removeEventListener('abort',abort);element.onerror=null;element.onloadedmetadata=null;element.removeAttribute('src');URL.revokeObjectURL(url);value?resolve(value):reject(Error('无法读取媒体时长。'))};
  const abort=()=>finish();
  const timer=setTimeout(abort,10000);
  signal.addEventListener('abort',abort,{once:true});
  element.onloadedmetadata=()=>finish(Number.isFinite(element.duration)&&element.duration>0?Math.ceil(element.duration):undefined);
  element.onerror=abort;element.preload='metadata';element.src=url;
  if(signal.aborted)abort();
 });
}
export function MediaStudio({store,user,setStore}:{store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>}){
 const [task,setTask]=useState<MediaTask>('image-generation'),[modelId,setModelId]=useState(0),[units,setUnits]=useState(5);
 const [prompt,setPrompt]=useState(''),[key,setKey]=useState(''),[consent,setConsent]=useState(false),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 const [historyPage,setHistoryPage]=useState(1);
 const controller=useRef<AbortController|null>(null),latest=useRef(store);latest.current=store;
 useEffect(()=>()=>controller.current?.abort(),[]);
 const models=store.models.filter(m=>mediaModelAvailable(m,task)),model=modelId?models.find(m=>m.id===modelId):models[0],billing=model?.mediaBilling;
 const connectionIdentity=JSON.stringify([model?.id,billing]);
 useEffect(()=>{setKey('');setConsent(false)},[connectionIdentity]);
 const quantity=task==='image-generation'?1:units,rate=billing?.rates[task];
 const estimate=rate?mediaPoints(rate,quantity):undefined;
 const wallet=store.personal[user.id],balance=wallet?Math.min(wallet.points,spendablePoints(wallet.ledger)):0;
 const issue=model?mediaSpendIssue(store,user.id,model,task,quantity,prompt):models.length?'所选模型已失效，请重新选择。':'暂无已配置的媒体模型，请联系管理员。';
 const ready=!!model&&!!billing&&!issue&&consent&&(billing.scope==='local'||!!key.trim());
 function resetCredentials(){setKey('');setConsent(false);setNotice('')}
 function changedInput(){setConsent(false);setNotice('')}
 async function send(){
  if(!ready||!model||!billing||controller.current)return;
  const signature=mediaSignature(model),id=crypto.randomUUID(),abort=new AbortController();controller.current=abort;setBusy(true);setNotice('');
  let attachment;
  try{
   const result=await generateMedia(billing,model.name,task,prompt.trim(),quantity,key,abort.signal);
   const actual=await durationOf(result.blob,task,abort.signal);
   if(abort.signal.aborted)throw Error('已停止等待。');
   if(actual>quantity||result.units!==undefined&&actual!==result.units)throw Error('返回的媒体时长与计费用量不一致，本轮不结算。');
   attachment=await storeChatAttachment(new File([result.blob],'生成结果-'+id+'.'+result.extension,{type:result.blob.type}));
   if(abort.signal.aborted)throw Error('已停止等待。');
   const current=latest.current,next=settleMedia(current,user.id,model.id,task,quantity,actual,prompt.trim(),signature,attachment,id);
   if(next===current)throw Error('模型配置、权限或积分已变更，本轮未扣分。');
   setStore(next);setPrompt('');setHistoryPage(1);setNotice('生成完成，已扣除 '+mediaPoints(rate!,actual).toFixed(4)+' 积分。');
  }catch(e){
   if(attachment)await removeChatAttachment(attachment.id).catch(()=>{});
   setNotice(abort.signal.aborted?'已停止等待，供应商可能已处理请求。':e instanceof Error?e.message:'生成失败，本轮未扣分。');
  }finally{controller.current=null;setBusy(false);setKey('');setConsent(false)}
 }
 const history=(store.mediaUsage||[]).filter(u=>u.userId===user.id);
 const pages=Math.max(1,Math.ceil(history.length/10)),currentPage=Math.min(historyPage,pages);
 return <section className="table-wrap"><h2>媒体生成</h2><p className="muted">使用已配置的模型生成图片、语音或视频，费用从共享积分扣除。</p>
  <form onSubmit={e=>{e.preventDefault();void send()}}>
   <fieldset disabled={busy}>
    <div className="training-form-grid">
     <label className="field">生成类型<select value={task} onChange={e=>{setTask(e.target.value as MediaTask);setModelId(0);resetCredentials()}}>{mediaTasks.map(t=><option key={t} value={t}>{mediaTaskLabels[t]}</option>)}</select></label>
     <label className="field">模型<select value={model?.id||''} onChange={e=>{setModelId(+e.target.value);resetCredentials()}}>{!model&&<option value="">{models.length?'请选择有效模型':'暂无可用模型'}</option>}{models.map(m=><option key={m.id} value={m.id}>{m.name} · {m.provider} · {m.mediaBilling?.scope==='local'?'本地':'外部'} · {m.mediaBilling?.rates[task]} 积分 / {mediaUnits[task]}</option>)}</select></label>
    </div>
    {task!=='image-generation'&&<label className="field">最长时长（秒）<input type="number" min="1" max="120" step="1" value={units||''} onChange={e=>{setUnits(+e.target.value);changedInput()}}/></label>}
    <label className="field">{task==='speech-synthesis'?'朗读文本':'生成内容'}<textarea aria-label={task==='speech-synthesis'?'朗读文本':'生成内容'} maxLength={2000} value={prompt} onChange={e=>{setPrompt(e.target.value);changedInput()}} placeholder={task==='speech-synthesis'?'输入要朗读的文字':'描述希望生成的内容'}/></label>
    {billing&&<><p className="muted">请求地址 · {mediaRequestDestination(billing.protocol,billing.endpoint)}</p>
     {billing.scope==='external'&&<label className="field">API Key<input type="password" autoComplete="off" value={key} onChange={e=>setKey(e.target.value)}/></label>}
     {billing.scope==='local'&&<label className="field">API Key（可选）<input type="password" autoComplete="off" value={key} onChange={e=>setKey(e.target.value)}/></label>}
     {task==='image-generation'&&billing.imageOptions?.size&&<p className="muted">图片尺寸或比例 · {billing.imageOptions.size}</p>}
     <p className="muted">请求可能产生供应商费用。停止等待或平台结算失败时，供应商仍可能收费。</p>
     <label className="source"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/>同意将生成内容发送至此接口，并按实际用量扣除积分</label></>}
    <p className="muted">费率 {rate||'未配置'} 积分 / {mediaUnits[task]} · 预计最高 {estimate!==undefined&&Number.isFinite(estimate)?estimate.toFixed(4):'—'} 积分 · 共享余额 {balance.toFixed(4)}</p>
    {issue&&<p role="status">{issue}</p>}
    {!issue&&billing&&!consent&&<p className="muted">确认发送内容及预计费用后，勾选同意即可生成。</p>}
    {!issue&&billing?.scope==='external'&&!key.trim()&&<p className="muted">请填写本次调用的 API Key。</p>}
   </fieldset>
   {busy?<button type="button" onClick={()=>controller.current?.abort()}>停止等待</button>:<button className="primary" type="submit" disabled={!ready}>生成并扣费</button>}
   {busy&&<p className="muted">停止等待后，供应商仍可能产生费用。</p>}
   {notice&&<p role="status">{notice}</p>}
  </form>
  <h3>生成记录</h3>{history.length?history.slice((currentPage-1)*10,currentPage*10).map((h,i)=><article className="training-table" key={h.id}><strong>{h.modelName} · {mediaTaskLabels[h.task]}</strong><p className="muted">{h.units} {mediaUnits[h.task]} × {h.rate} · 扣除 {h.points.toFixed(4)} 积分 · {new Date(h.time).toLocaleString('zh-CN')}</p><AttachmentView attachment={h.attachment} autoPreview={currentPage===1&&i===0}/></article>):<p className="muted">暂无生成记录。</p>}
  {pages>1&&<div className="points-pagination"><span>第 {currentPage}/{pages} 页</span><button disabled={currentPage===1} onClick={()=>setHistoryPage(currentPage-1)}>上一页</button><button disabled={currentPage===pages} onClick={()=>setHistoryPage(currentPage+1)}>下一页</button></div>}
 </section>;
}
