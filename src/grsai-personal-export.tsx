import {useState} from 'react';
import type {Store,User} from './identity';
import type {TrainingProduct} from './training-commerce';
import {personalGrsaiProduct} from './grsai-products';
import {isGrsaiProvider,validGrsaiModel} from './grsai-client';
import type {GrsaiRegion} from './grsai-client';

export function GrsaiPersonalExport({store,user,product}:{store:Store;user:User;product:TrainingProduct}){
 const models=store.models.filter(m=>m.enabled&&isGrsaiProvider(m.provider)&&validGrsaiModel(m.name));
 const [modelId,setModelId]=useState(0),[region,setRegion]=useState<GrsaiRegion>('domestic'),[consent,setConsent]=useState(false);
 const model=models.find(m=>m.id===modelId)||models[0];
 const item=model&&personalGrsaiProduct(store,user,product.id,model.id,region);
 if(product.status!=='已发布'||!product.policy||product.policy.courseId!==undefined)return null;
 function download(){if(!item||!consent)return;
  const url=URL.createObjectURL(new Blob([JSON.stringify([item],null,2)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download='grsai-product-'+item.id+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);setConsent(false);
 }
 return <details className="training-table"><summary>导出外部调用配置</summary>
 <p className="muted">仅限已发布的公开文本技能商品。文件包含分身设定和服务说明，交由管理员审核并导入网关后才能调用。</p>
 {!item&&<p role="status">{!model?'请先由管理员登记并启用 Grsai 模型。':'此技能需要工具执行或配置已失效，暂不能导出为文本商品。'}</p>}
 <label className="field">模型<select value={model?.id||''} onChange={e=>{setModelId(+e.target.value);setConsent(false)}}>{models.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
 <label className="field">节点<select value={model?.connection?.region||region} disabled={!!model?.connection?.region} onChange={e=>{setRegion(e.target.value as GrsaiRegion);setConsent(false)}}><option value="domestic">国内直连</option><option value="global">全球节点</option></select></label>
 <label className="source"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/>我同意将上述商品设定导出供外部文本调用</label>
 <button type="button" disabled={!consent||!item} onClick={download}>下载商品配置</button></details>;
}
