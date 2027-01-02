// Only server-persisted provider slots are eligible. Client endpoints and secrets
// never enter an inference request, including when an administrator saves a route.
import providers from './providers.json' with {type:'json'};
import {meterService} from './ai-accounting.mjs';
const fail=(status,message)=>{throw Object.assign(Error(message),{status})};
export function binding(value,kind){
 const p=providers.find(x=>x.name===value?.provider);
 if(!p||typeof value.model!=='string'||!(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,149}$/).test(value.model)||
   p.kind==='gemini'&&value.model.includes('/')||['vector','rank'].includes(kind)&&p.kind!=='cloud-compatible')
  fail(400,'请选择兼容的已配置模型');
 return {provider:p.name,model:value.model};
}
export function memoryModels({credential,callModel,timeoutMs,env,fetcher,onModel}){
 return async (route,kind,data)=>{
  const {provider,model}=binding(route[kind],kind);
  const p=providers.find(x=>x.name===provider);
  // Embeddings and reranking have no matching OpenAI reservation in the
  // school profile. Reject before reading a credential or starting a model call.
  if(env.PILOT_ISOLATION==='true'&&p.name==='OpenAI'&&['vector','rank'].includes(kind))
   fail(503,'OpenAI 记忆向量与重排序尚未纳入试点核账。');
  const {token,workspace}=await credential(route.publisher,p);
  if(workspace)fail(409,'记忆服务暂不支持独立业务空间，请选择默认空间模型');
  const text=kind==='chat'||kind==='extract';
  const remaining=timeoutMs(text?90000:25000);
  onModel?.(p.name);
  if(text){
   const result=await callModel({...p,model},JSON.stringify(data.input),env,fetcher,{system:data.system,credential:token},undefined,undefined,{timeoutMs:remaining});
   if(result.text.includes(token))fail(502,'模型返回敏感信息');
   return result.text;
  }
  const vector=kind==='vector';
  const result=await meterService(p.name,model,async request=>{
   try{
    const res=await request(p.endpoint+(vector?'/embeddings':'/rerank'),{
     method:'POST',redirect:'error',signal:AbortSignal.timeout(remaining),
     headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
     body:JSON.stringify(vector?{model,input:data}:{model,query:data.query,documents:data.documents,top_n:data.documents.length})
    });
    if(!res.ok)throw Error();
    return await res.json();
   }catch{fail(502,vector?'向量模型调用失败，请核对供应商协议和模型权限':'重排序调用失败，请检查接口或关闭重排序')}
  },{fetcher,timeoutMs:remaining,inputOnly:true});
  if(vector){
   const batch=Array.isArray(data),size=batch?data.length:1,rows=result?.data;
   if(!size||!Array.isArray(rows)||rows.length!==size)fail(502,'无效向量');
   const vectors=new Array(size),seen=new Set();
   for(const row of rows){
    // Preserve the original input index even when a provider returns rows out of order.
    const index=!batch&&row?.index===undefined?0:row?.index,v=row?.embedding;
    if(!Number.isInteger(index)||index<0||index>=size||seen.has(index)||
       !Array.isArray(v)||!v.length||v.length>16384||!v.every(Number.isFinite))fail(502,'无效向量');
    const norm=Math.hypot(...v);if(!Number.isFinite(norm)||!norm)fail(502,'无效向量范数');
    seen.add(index);vectors[index]=v.map(value=>value/norm);
   }
   if(vectors.some(v=>v.length!==vectors[0].length))fail(502,'无效向量维度');
   return batch?vectors:vectors[0];
  }
  const rows=result?.results;
  if(!Array.isArray(rows)||rows.length!==data.documents.length||
    rows.some(x=>!Number.isInteger(x?.index)||x.index<0||x.index>=rows.length||!Number.isFinite(x.relevance_score))||
    new Set(rows.map(x=>x.index)).size!==rows.length)fail(502,'无效重排序结果');
  return rows.sort((a,b)=>b.relevance_score-a.relevance_score).map(x=>x.index);
 };
}
