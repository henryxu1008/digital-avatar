// A continuation or repair shares the original generation window. Reserve
// time for settlement and receipt delivery before the client and proxy quit.
export const gatewayProviderTimeoutMs=150_000;
export const gatewayContinuationMs=gatewayProviderTimeoutMs+15_000;
export const gatewayClientTimeoutMs=gatewayContinuationMs+5_000;
// Memory route validation can run vector, rank, chat and extraction in
// sequence (25 + 25 + 90 + 90 s). Nginx sees a single gateway endpoint.
export const memoryGatewayTimeoutMs=235_000;
export const memoryClientTimeoutMs=memoryGatewayTimeoutMs+5_000;
export const gatewayProxyTimeoutMs=Math.max(gatewayClientTimeoutMs,memoryClientTimeoutMs)+10_000;

export const defaultGatewayBytes=64*1024;
export const maxSkillGatewayBytes=256*1024;
export const maxChatStreamOffset=100_000;
const largeTeachingModes=new Set(['批阅','实验验收','备课','学情分析']);

// A reused v2 outline adds up to sixteen quoted topics to the original
// source sample. Legacy cards and non-submission queue actions stay small.
export function isStudioDocumentV2(kind,version){
 return version===2&&(kind==='思维导图'||kind==='课件PPT');
}

// The question limits in teaching-limits are editor limits. HTTP limits
// include the outer envelope, JSON escaping and UTF-8 encoding.
export function gatewayRequestBytes(body){
 if(body?.action==='course-ai-knowledge-graph')return maxSkillGatewayBytes;
 if(body?.action==='course-ai-studio-batch'&&body.op==='submit'&&
    isStudioDocumentV2(body.plan?.kind,body.plan?.document?.version))return maxSkillGatewayBytes;
 if((body?.action==='course-ai-teaching'||body?.action==='course-ai-studio')&&typeof body.input==='string'){
  try{
   const input=JSON.parse(body.input);
   if(body.action==='course-ai-studio'?isStudioDocumentV2(input?.kind,input?.outlineVersion):largeTeachingModes.has(input?.mode))
    return maxSkillGatewayBytes;
  }catch{/* Invalid input cannot opt into a larger request. */}
 }
 return defaultGatewayBytes;
}
