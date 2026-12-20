import type {CustomMediaProtocol} from './custom-media-protocol';
import {customMediaInvalidField} from './custom-media-protocol';

const fieldLabels:Record<keyof CustomMediaProtocol,string>={name:'协议名称',auth:'鉴权方式',output:'返回格式',modelField:'模型字段',promptField:'内容字段',taskField:'用途字段',unitsField:'时长字段',dataPath:'文件数据路径',mimePath:'MIME 路径',unitsPath:'实际时长路径'};
export function CustomMediaFields({value,onChange,timed,multiple}:{value:CustomMediaProtocol;onChange:(v:CustomMediaProtocol)=>void;timed:boolean;multiple:boolean}){
 const invalid=customMediaInvalidField(value);
 const update=(key:keyof CustomMediaProtocol,v:string)=>{
  const next={...value,[key]:v};
  if(key==='output'&&['data.0.b64_json','data.0.url'].includes(value.dataPath))next.dataPath=v==='image-url'?'data.0.url':'data.0.b64_json';
  onChange(next);
 };
 return <section className="media-custom-panel">
  <div className="media-section-heading"><b>自定义协议映射</b><small>按供应商文档填写。接口须同步返回 JSON，异步任务可使用媒体任务网关。</small></div>
  <label className="field">协议名称<input data-media-field="custom-name" value={value.name} maxLength={40} placeholder="例如供应商图片接口" onChange={e=>update('name',e.target.value)}/></label>
  <div className="media-config-grid">
   <label className="field">鉴权方式<select data-media-field="custom-auth" value={value.auth} onChange={e=>update('auth',e.target.value)}><option value="bearer">Bearer Authorization</option><option value="api-key">X-API-Key</option></select></label>
   <label className="field">返回格式<select data-media-field="custom-output" value={value.output} onChange={e=>update('output',e.target.value)}><option value="base64">Base64 文件</option><option value="image-url" disabled={timed&&value.output!=='image-url'}>图片 URL</option></select></label>
  </div>
  <details className="media-mapping-details">
   <summary>请求与响应字段映射 <span>高级</span></summary>
  <div className="media-subheading">请求字段</div>
  <div className="media-config-grid">
   {([['modelField','模型字段'],['promptField','内容字段'],['taskField',multiple?'用途字段（多用途必填）':'用途字段（选填）'],['unitsField','时长字段']] as const).filter(([key])=>timed||key!=='unitsField'||invalid===key).map(([key,label])=><label className="field" key={key}>{label}<input data-media-field={'custom-'+key} value={value[key]} maxLength={48} onChange={e=>update(key,e.target.value)}/></label>)}
  </div>
  <div className="media-subheading">响应字段路径</div>
  <div className="media-config-grid">
   {([['dataPath','文件数据路径',value.output==='image-url'?'例如 data.0.url':'例如 data.0.b64_json'],['mimePath','MIME 路径（选填）','留空使用 PNG / WAV / MP4'],['unitsPath','实际时长路径','例如 usage.seconds']] as const).filter(([key])=>timed||key!=='unitsPath'||invalid===key).map(([key,label,hint])=><label className="field" key={key}>{label}<input data-media-field={'custom-'+key} value={value[key]} maxLength={160} onChange={e=>update(key,e.target.value)}/><small>{hint}</small></label>)}
  </div>
  </details>
  {invalid&&<p role="alert">请检查{fieldLabels[invalid]}。请求字段须使用不同的有效名称，响应路径用点分隔。</p>}
  <small>{timed?'音视频须返回实际整秒数。':'图片 URL 仅支持可公开访问的 HTTPS 地址。'}</small>
 </section>;
}
