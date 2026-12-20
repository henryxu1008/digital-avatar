import type {Model} from './identity';
export const modelMedia=['text','image','audio','video'] as const;
export type ModelMedia=typeof modelMedia[number];
export const mediaLabels:Record<ModelMedia,string>={text:'文本',image:'图片',audio:'音频',video:'视频'};
export const modelTasks=['chat','image-generation','video-generation','transcription','speech-synthesis','embedding','rerank'] as const;
export type ModelTask=typeof modelTasks[number];
export const taskLabels:Record<ModelTask,string>={chat:'对话与理解','image-generation':'图片生成','video-generation':'视频生成',transcription:'语音识别','speech-synthesis':'语音合成',embedding:'向量化',rerank:'重排序'};
export const taskDescriptions:Record<ModelTask,string>={chat:'文本对话、视觉理解等','image-generation':'生成或编辑图片','video-generation':'生成视频',transcription:'音频转文字','speech-synthesis':'文字转语音',embedding:'生成检索向量',rerank:'按相关性排序'};
export const taskMedia:Record<ModelTask,{inputs:ModelMedia[];outputs:ModelMedia[]}>={
 chat:{inputs:['text'],outputs:['text']},'image-generation':{inputs:['text'],outputs:['image']},
 'video-generation':{inputs:['text'],outputs:['video']},transcription:{inputs:['audio'],outputs:['text']},
 'speech-synthesis':{inputs:['text'],outputs:['audio']},embedding:{inputs:['text'],outputs:[]},rerank:{inputs:['text'],outputs:[]}
};
export const modelFeatures=['tools','structured','reasoning'] as const;
export type ModelFeature=typeof modelFeatures[number];
export const featureLabels:Record<ModelFeature,string>={tools:'工具调用',structured:'结构化输出',reasoning:'推理模式'};
export type CapabilityFields=Pick<Model,'inputs'|'outputs'|'tasks'|'features'|'contextWindow'>;
// An absent field denotes a legacy text model. An explicit empty output supports vector and ranking tasks.
export const modelInputs=(m:CapabilityFields):ModelMedia[]=>m.inputs??['text'];
export const modelOutputs=(m:CapabilityFields):ModelMedia[]=>m.outputs??['text'];
export function declaredTasks(m:CapabilityFields):ModelTask[]{
 if(m.tasks)return m.tasks;
 const inputs=modelInputs(m),outputs=modelOutputs(m);
 return modelTasks.filter(t=>taskMedia[t].inputs.every(x=>inputs.includes(x))&&
  (t==='embedding'||t==='rerank'?false:taskMedia[t].outputs.every(x=>outputs.includes(x))));
}
export function validCapabilities(m:CapabilityFields){
 const tasks=declaredTasks(m),inputs=modelInputs(m),outputs=modelOutputs(m);
 return tasks.length>0&&inputs.length>0&&inputs.every(x=>modelMedia.includes(x))&&outputs.every(x=>modelMedia.includes(x))&&
  (m.features||[]).every(f=>modelFeatures.includes(f))&&(!(m.features||[]).length||tasks.includes('chat'))&&
  tasks.every(t=>modelTasks.includes(t)&&taskMedia[t].inputs.every(x=>inputs.includes(x))&&taskMedia[t].outputs.every(x=>outputs.includes(x)))&&
  (m.contextWindow===undefined||Number.isSafeInteger(m.contextWindow)&&m.contextWindow>0&&m.contextWindow<=1000000000);
}
export const supportsText=(m:CapabilityFields)=>declaredTasks(m).includes('chat')&&modelInputs(m).includes('text')&&modelOutputs(m).includes('text');
export const mediaDescription=(m:CapabilityFields)=>modelInputs(m).map(x=>mediaLabels[x]).join('、')+' → '+(modelOutputs(m).map(x=>mediaLabels[x]).join('、')||'向量 / 评分');
