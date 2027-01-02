// Only server-persisted provider slots are eligible. Client endpoints and secrets
// never enter an inference request, including when an administrator saves a route.
import providers from './providers.json' with {type:'json'};
const fail=(status,message)=>{throw Object.assign(Error(message),{status})};
export function binding(value,kind){
 const p=providers.find(x=>x.name===value?.provider);
 if(!p||typeof value.model!=='string'||!(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,149}$/).test(value.model)||
   p.kind==='gemini'&&value.model.includes('/')||['vector','rank'].includes(kind)&&p.kind!=='cloud-compatible')
  fail(400,'请选择兼容的已配置模型');
 return {provider:p.name,model:value.model};
}
export function memoryModels({credential,callModel,env,fetcher,onModel}){
 return async (route,kind,data)=>{
  const {provider,model}=binding(route[kind],kind);
  const p=providers.find(x=>x.name===provider);
  const {token,workspace}=await credential(route.publisher,p);
  if(workspace)fail(409,'记忆服务暂不支持独立业务空间，请选择默认空间模型');
  onModel?.(p.name);
  if(kind==='chat'||kind==='extract'){
   const result=await callModel({...p,model},JSON.stringify(data.input),env,fetcher,{system:data.system,credential:token});
   if(result.text.includes(token))fail(502,'模型返回敏感信息');
   return result.text;
  }
  const vector=kind==='vector';
  let result;
  try{
   const res=await fetcher(p.endpoint+(vector?'/embeddings':'/rerank'),{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(25000),
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
   body:JSON.stringify(vector?{model,input:data}:{model,query:data.query,documents:data.documents,top_n:data.documents.length})
   });
   if(!res.ok)throw Error();
   result=await res.json();
  }catch{fail(502,vector?'向量模型调用失败，请核对供应商协议和模型权限':'重排序调用失败，请检查接口或关闭重排序')}
  if(vector){
   const batch=Array.isArray(data),rows=result?.data;
   if(!Array.isArray(rows)||rows.length!==(batch?data.length:1))fail(502,'无效向量');
   const ordered=rows.slice().sort((a,b)=>(Number.isInteger(a?.index)?a.index:0)-(Number.isInteger(b?.index)?b.index:0));
   const vectors=ordered.map(row=>row?.embedding);
   if(vectors.some(v=>!Array.isArray(v)||!v.length||v.length>16384||!v.every(Number.isFinite)))fail(502,'无效向量');
   const normalized=vectors.map(v=>{const norm=Math.hypot(...v);if(!Number.isFinite(norm)||!norm)fail(502,'无效向量范数');return v.map(x=>x/norm)});
   return batch?normalized:normalized[0];
  }
  const rows=result?.results;
  if(!Array.isArray(rows)||rows.length!==data.documents.length||
    rows.some(x=>!Number.isInteger(x?.index)||x.index<0||x.index>=rows.length||!Number.isFinite(x.relevance_score))||
    new Set(rows.map(x=>x.index)).size!==rows.length)fail(502,'无效重排序结果');
  return rows.sort((a,b)=>b.relevance_score-a.relevance_score).map(x=>x.index);
 };
}
