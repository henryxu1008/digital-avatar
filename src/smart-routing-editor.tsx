import {useState} from 'react';
import type {Model} from './identity';
import {emptySmartRouting,smartGroups,smartGroupLabels,smartModelEligible} from './smart-model-routing';
import type {SmartGroup,SmartRouting} from './smart-model-routing';

function ModelOrder({group,policy,models,onChange}:{group:SmartGroup;policy:SmartRouting;models:Model[];onChange:(ids:number[])=>void}){
 const [selected,setSelected]=useState('');
 const ids=policy[group],available=models.filter(m=>smartModelEligible(m,group)&&!ids.includes(m.id));
 function move(index:number,delta:number){const next=[...ids];[next[index],next[index+delta]]=[next[index+delta],next[index]];onChange(next)}
 return <div className="smart-order"><h4>{smartGroupLabels[group]}</h4>
  <p className="muted">{{general:'普通文本对话。',reasoning:'识别到推导、证明等请求时，优先使用支持推理的模型。',vision:'上传图片时，使用支持图片输入和文本输出的模型。'}[group]}</p>
  {ids.map((id,i)=><div className="smart-order-row" key={id}><span>{i+1}. {models.find(m=>m.id===id)?.name||'已失效模型'}</span><div className="actions">
   {!!i&&<button aria-label={'上移 '+smartGroupLabels[group]+' '+(i+1)} onClick={()=>move(i,-1)}>上移</button>}
   {i<ids.length-1&&<button aria-label={'下移 '+smartGroupLabels[group]+' '+(i+1)} onClick={()=>move(i,1)}>下移</button>}
   <button aria-label={'移除 '+smartGroupLabels[group]+' '+(i+1)} onClick={()=>onChange(ids.filter(x=>x!==id))}>移除</button></div></div>)}
  {!!available.length&&<div className="smart-add"><select aria-label={smartGroupLabels[group]+'模型'} value={available.some(m=>String(m.id)===selected)?selected:''} onChange={e=>setSelected(e.target.value)}>
   <option value="">选择模型</option>{available.map(m=><option key={m.id} value={m.id}>{m.provider} · {m.name}</option>)}</select>
   <button disabled={!available.some(m=>String(m.id)===selected)} onClick={()=>{onChange([...ids,+selected]);setSelected('')}}>添加</button></div>}
  {!available.length&&!ids.length&&<small className="muted">暂无符合能力要求的已接入模型。</small>}
 </div>
}
export function SmartRoutingEditor({value,models,onChange}:{value?:SmartRouting;models:Model[];onChange:(v:SmartRouting)=>void}){
 const policy=value||emptySmartRouting();
 const ids=[...new Set(smartGroups.flatMap(g=>policy[g]))];
 function updateGroup(group:SmartGroup,next:number[]){
  const updated={...policy,[group]:next},used=new Set(smartGroups.flatMap(g=>updated[g]));
  if(updated.prices)updated.prices=Object.fromEntries(Object.entries(updated.prices).filter(([id])=>used.has(+id)));
  onChange(updated);
 }
 function updatePrice(id:number,field:'input'|'output',raw:string){
  const prices={...policy.prices},price={...prices[id],[field]:raw===''?undefined:Number(raw)};
  if(price.input===undefined&&price.output===undefined)delete prices[id];else prices[id]=price;
  onChange({...policy,prices});
 }
 return <section className="training-table smart-routing-editor"><div className="routing-kicker">按需设置</div><h3>智能模型选择</h3>
  <label className="source"><input type="checkbox" checked={policy.enabled} onChange={e=>onChange({...policy,enabled:e.target.checked})}/>按会话内容自动选择模型</label>
  <p className="muted">课程和平台商品的单独分配优先。其余会话按图片、推理或普通问答匹配，按列表顺序选择可用模型。未匹配时沿用原规则。敏感课程仅匹配本地模型。</p>
  {policy.enabled&&<><div className="smart-order-grid">{smartGroups.map(group=><ModelOrder key={group} group={group} policy={policy} models={models} onChange={next=>updateGroup(group,next)}/>)}</div>
   <label className="source"><input type="checkbox" checked={!!policy.preferLowCost} onChange={e=>onChange({...policy,preferLowCost:e.target.checked})}/>同组内优先选择预计费用较低的模型</label>
   {policy.preferLowCost&&<><p className="muted">读取模型目录中的供应商成本，按输入与输出 3:1 估算。未配置成本的模型排在最后，费用相同时按列表顺序选择。积分计费独立计算。</p>
    {ids.map(id=><div className="smart-price-row" key={id}><strong>{models.find(m=>m.id===id)?.name||'已失效模型'}</strong>
     {!policy.prices?.[id]?<span className="muted">{models.find(m=>m.id===id)?.providerCosts?'已配置供应商成本':'未配置供应商成本'}</span>:<>
     {(['input','output'] as const).map(field=><label className="field" key={field}>{field==='input'?'输入单价':'输出单价'}
      <input type="number" min="0" step="any" value={policy.prices?.[id]?.[field]??''} onChange={e=>updatePrice(id,field,e.target.value)} placeholder="未填写"/></label>)}
     <button onClick={()=>{const prices={...policy.prices};delete prices[id];onChange({...policy,prices})}}>使用模型成本</button></>}</div>)}</>}
   <p className="muted">未配置匹配组时，使用原场景规则。图片请求需要支持图片输入的模型。视频生成、语音合成等任务需要对应的调用功能。</p></>}
 </section>
}
