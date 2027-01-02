import {courseAIAvailable,courseAIGateway} from './course-ai-gateway';
import {generateAvatarKnowledgeGraph,type AvatarKnowledgeGraph,type KnowledgeGraphExtraction,type KnowledgeGraphSource} from './avatar-knowledge-graph';

function compactSourceText(entry:KnowledgeGraphSource['entries'][number]){
 const structured=(entry.sections||[]).map(section=>`${section.label}\n${section.text}`).join('\n\n');
 const text=(structured||entry.content).replace(/\r/g,'').trim();
 if(text.length<=3000)return text;
 const first=text.slice(0,1650),middle=text.slice(Math.floor(text.length/2)-375,Math.floor(text.length/2)+375),last=text.slice(-600);
 return `${first}\n\n[中段摘录]\n${middle}\n\n[结尾摘录]\n${last}`;
}
function parseExtraction(text:string):KnowledgeGraphExtraction{
 let data:unknown;try{data=JSON.parse(text.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''))}catch{throw Error('模型返回的图谱格式无法识别，请查看本次调用记录，不要重复提交。')}
 if(!data||typeof data!=='object'||!Array.isArray((data as KnowledgeGraphExtraction).concepts)||!Array.isArray((data as KnowledgeGraphExtraction).relations))throw Error('模型返回的图谱结构不完整，请查看本次调用记录，不要重复提交。');
 return data as KnowledgeGraphExtraction;
}

export async function generateAvatarKnowledgeGraphWithAI(sources:KnowledgeGraphSource[],verify:()=>void|Promise<void>=()=>{}){
 const selected=sources.flatMap(base=>base.entries.filter(entry=>entry.enabled).map(entry=>({base,entry})));
 if(!selected.length)throw Error('请先选择要生成图谱的资料。');
 if(selected.length>24)throw Error('一次最多选择 24 份资料生成知识图谱。');
 const configs=await courseAIAvailable();
 const model=configs.configs.find(config=>config.enabled);
 if(!model)throw Error('平台模型尚未启用，请联系管理员。');
 const input=JSON.stringify({question:'依据选中资料抽取知识图谱',sources:selected.map(({base,entry},index)=>({id:`S${index+1}`,material:base.name,section:entry.title||'未命名资料',text:compactSourceText(entry)}))});
 await verify();
 const requestId=crypto.randomUUID();
 const result=await courseAIGateway<{text:string;model:string;points:number}>('course-ai-knowledge-graph',{modelId:model.modelId,revision:model.revision,id:requestId,input},undefined,{beforeSend:async()=>{await verify()}});
 const extraction=parseExtraction(result.text);
 const graph=generateAvatarKnowledgeGraph(sources,extraction);
 return {graph,model:result.model||model.model,points:result.points};
}
