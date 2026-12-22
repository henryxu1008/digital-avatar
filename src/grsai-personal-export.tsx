import {useState} from 'react';
import type {Store,User} from './identity';
import type {TrainingProduct} from './training-commerce';
import {personalGrsaiProduct,grsaiRegionForModel} from './grsai-products';
import type {GrsaiRegion} from './grsai-client';
import {effectivePointRates} from './model-point-pricing';
import {retailPointRates} from './creator-pricing';

export function GrsaiPersonalExport({store,user,product}:{store:Store;user:User;product:TrainingProduct}){
 const models=store.models.filter(m=>{
  if(!m.enabled||!grsaiRegionForModel(m,'domestic')||!product.policy)return false;
  const base=effectivePointRates(store,product.policy,m.id);if(!base)return false;
  const rates=retailPointRates(product.policy,base);
  return Number(rates.inputRate)<=9999&&Number(rates.outputRate)<=9999;
 });
 const [modelId,setModelId]=useState(0),[region,setRegion]=useState<GrsaiRegion>('domestic'),[consent,setConsent]=useState(false);
 const model=models.find(m=>m.id===modelId)||models[0];
 const item=model&&personalGrsaiProduct(store,user,product.id,model.id,region);
 if(product.status!=='已发布'||!product.policy||product.policy.courseId!==undefined)return null;
 function download(){if(!item||!consent)return;
  const url=URL.createObjectURL(new Blob([JSON.stringify([item],null,2)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download='grsai-product-'+item.id+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);setConsent(false);
 }
 return <details className="training-table"><summary>导出外部调用配置</summary>
 <p className="muted">仅限已发布的公开文本智能服务。文件包含分身设定和服务说明，交由管理员审核并导入网关后才能调用。</p>
 <p className="muted">导出的是当前售价快照。外部网关调用不会自动写入本平台的创作者收益账本，需由管理员另行核对结算。费率变更后需重新导出。</p>
 {!item&&<p role="status">{!model?'暂无满足计费要求的 Grsai 模型。请检查模型费率及网关费率上限。':'此技能需要工具执行或配置已失效，暂不能导出为文本服务。'}</p>}
 <label className="field">模型<select value={model?.id||''} onChange={e=>{setModelId(+e.target.value);setConsent(false)}}>{models.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
 <label className="field">节点<select value={model?grsaiRegionForModel(model,region):region} disabled={!!model?.connection} onChange={e=>{setRegion(e.target.value as GrsaiRegion);setConsent(false)}}><option value="domestic">国内直连</option><option value="global">全球节点</option></select></label>
 <label className="source"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/>我同意将上述服务设定导出供外部文本调用</label>
 <button type="button" disabled={!consent||!item} onClick={download}>下载服务配置</button></details>;
}
