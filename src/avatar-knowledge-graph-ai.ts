import {courseAIAvailable,courseAIGateway} from './course-ai-gateway';
import {generateAvatarKnowledgeGraph,type AvatarKnowledgeGraph,type KnowledgeGraphExtraction,type KnowledgeGraphSource} from './avatar-knowledge-graph';
import type {Store} from './identity';
import {supportsVision} from './smart-model-routing';
import {renderKnowledgeGraphPdfPage} from './knowledge-ocr';

function compactSourceText(entry:KnowledgeGraphSource['entries'][number]){
 const structured=(entry.sections||[]).map(section=>`${section.label}\n${section.text}`).join('\n\n');
 const text=(structured||entry.content).replace(/\r/g,'').trim();
 if(text.length<=3000)return text;
 const first=text.slice(0,1650),middle=text.slice(Math.floor(text.length/2)-375,Math.floor(text.length/2)+375),last=text.slice(-600);
 return `${first}\n\n[中段摘录]\n${middle}\n\n[结尾摘录]\n${last}`;
}
function parseExtraction(text:string):KnowledgeGraphExtraction{
 let data:unknown;try{data=JSON.parse(text.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''))}catch{throw Error('模型返回的图谱格式无法识别，本次未扣积分。请重试。')}
 if(!data||typeof data!=='object'||!Array.isArray((data as KnowledgeGraphExtraction).concepts)||!Array.isArray((data as KnowledgeGraphExtraction).relations))throw Error('模型返回的图谱结构不完整，本次未扣积分。请重试。');
 return data as KnowledgeGraphExtraction;
}

export async function generateAvatarKnowledgeGraphWithAI(sources:KnowledgeGraphSource[],store?:Store){
 const selected=sources.flatMap(base=>base.entries.filter(entry=>entry.enabled).map(entry=>({base,entry})));
 if(!selected.length)throw Error('请先选择要生成图谱的资料。');
 if(selected.length>24)throw Error('一次最多选择 24 份资料生成知识图谱。');
 const visualSource=selected.find(({entry})=>entry.asset?.kind==='pdf'&&entry.asset.size>0);
 const configs=await courseAIAvailable();
 const model=configs.configs.find(config=>config.enabled&&(!visualSource||!store||!!store.models.find(item=>item.id===config.modelId&&supportsVision(item))));
 if(!model)throw Error(visualSource&&store?'没有已启用且支持图片理解的模型，无法按 PDF 原图识别知识层级。':'平台模型尚未启用，请联系管理员。');
 const visualSourceId=visualSource?`S${selected.indexOf(visualSource)+1}`:undefined;
 const input=JSON.stringify({question:'依据选中资料抽取知识图谱。若随请求提供了 PDF 首页图片，它对应 visualSource 编号的资料；必须把图中的空间层级和连线作为关系证据。',...(visualSourceId?{visualSource:visualSourceId}:{}),sources:selected.map(({base,entry},index)=>({id:`S${index+1}`,material:base.name,section:entry.title||'未命名资料',text:compactSourceText(entry)}))});
 const image=visualSource?await renderKnowledgeGraphPdfPage(visualSource.entry.asset!):undefined;
 const requestId=crypto.randomUUID();
 const result=await courseAIGateway<{text:string;model:string;points:number}>('course-ai-knowledge-graph',{modelId:model.modelId,revision:model.revision,id:requestId,input,...(image?{image}:{})});
 const extraction=parseExtraction(result.text);
 const graph=generateAvatarKnowledgeGraph(sources,extraction);
 return {graph,model:result.model||model.model,points:result.points};
}
