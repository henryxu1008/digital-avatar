import {memoryModel} from './provider-catalog';
import {featureLabels} from './model-capabilities';
import type {Model} from './identity';
import {configuredModel,connectionLabels,connectionScope,modelConnection} from './model-connection';
import {declaredTasks,mediaDescription,modelInputs,modelOutputs,supportsText,taskLabels} from './model-capabilities';
import {mediaTasks,mediaTaskLabels,mediaUnits,validMediaBilling} from './media-billing';
import type {MediaTask} from './media-billing';
import {mediaProtocols} from './media-protocols';
import './model-catalog.css';

export function ModelCatalogRow({model,check,onEdit,onTest,onToggle,onDelete}:{
 model:Model;check?:{snapshot:string;ok:boolean;time:string};onEdit:()=>void;onTest:()=>void;onToggle:()=>void;onDelete:()=>void;
}){
 const text=supportsText(model),connection=modelConnection(model);
 const media=model.mediaBilling,testable=configuredModel(model)||validMediaBilling(model,media),ready=testable||memoryModel(model);
 const scope=connection?connectionScope(connection):media?.scope;
 const protocol=!text&&media?media.protocol==='custom-json'?media.custom?.name||'自定义 JSON 接口':mediaProtocols[media.protocol]?.label||'未知协议':connection?connectionLabels[connection.kind]:'未配置';
 const pending=!declaredTasks(model).length;
 const status=pending?'待确认能力':!ready?text||mediaTasks.some(t=>declaredTasks(model).includes(t))?'待配置':'仅展示能力':model.enabled?'已启用':'已停用';
 const rates=Object.entries(media?.rates||{}) as [MediaTask,string][];
 const tokenRates=media?.protocol==='qwen-audio-tts'?media.tokenRates:undefined;
 const validTokenRates=!!tokenRates&&validMediaBilling(model,media);
 return <tr className="model-catalog-row" role="row">
  <td className="model-catalog-identity" role="cell">
   <div className="model-catalog-name"><span className="model-catalog-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><rect x="6" y="6" width="12" height="12" rx="3"/><path d="M9 2v4m6-4v4M9 18v4m6-4v4M2 9h4m-4 6h4m12-6h4m-4 6h4"/><rect x="10" y="10" width="4" height="4" rx="1"/></svg></span><strong>{model.name}</strong><span className={'model-catalog-status '+(ready&&model.enabled?'active':'')}>{status}</span></div>
   <p>{model.provider}</p>
   <div className="model-catalog-tags">{declaredTasks(model).map(task=><span key={task}>{taskLabels[task]}</span>)}
   {model.inputs?.includes('image')&&<span>视觉理解</span>}
   {model.inputs?.includes('video')&&<span>视频理解</span>}
   {model.inputs?.includes('audio')&&text&&<span>音频理解</span>}
   {model.features?.map(f=><span key={f}>{featureLabels[f]}</span>)}</div>
   <small>{pending?'请先确认用途与输入输出':modelInputs(model).length||modelOutputs(model).length?mediaDescription(model):'未登记输入输出类型'}</small>
  </td>
  <td className="model-catalog-details" role="cell">
   <div><span>接入方式</span><strong>{scope==='local'?'本地接口':scope==='external'?'外部接口':'未配置'}</strong></div>
   <div><span>接口协议</span><strong>{protocol}</strong></div>
   <div><span>积分费率</span><strong>{text?(model.pointRates?'输入 '+model.pointRates.inputRate+' / 输出 '+model.pointRates.outputRate+' 积分 / 千 Token':'文本费率未配置'):tokenRates?(validTokenRates?'输入 '+tokenRates.inputRate+' / 输出 '+tokenRates.outputRate+' 积分 / 千 Token':'Token 费率待完善'):rates.length?'按媒体用量计费':'未配置'}</strong></div>
   {rates.map(([task,rate])=><small key={task}>{mediaTaskLabels[task]} · {rate} 积分 / {mediaUnits[task]}</small>)}
   {check?.snapshot===JSON.stringify(model)&&<small>{check.ok?'本页测试通过':'本页测试失败'} · {check.time}</small>}
  </td>
  <td className="model-catalog-actions" role="cell">
   <div className="actions"><button className="model-catalog-edit" onClick={onEdit}>配置</button>
    {testable&&<button onClick={onTest}>测试</button>}
    {(ready||model.enabled)&&<button onClick={onToggle}>{model.enabled?'停用':'启用'}</button>}
    <button className="model-catalog-delete" onClick={onDelete}>删除</button>
   </div>
  </td>
 </tr>;
}
