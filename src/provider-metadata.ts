import {modelMedia,taskMedia,taskLabels,featureLabels} from './model-capabilities.ts';
import type {ModelTask,ModelMedia,ModelFeature} from './model-capabilities';
import type {Provider} from './provider-catalog';

export type Discovery={
 tasks:ModelTask[];inputs:ModelMedia[];outputs:ModelMedia[];features:ModelFeature[];
 contextWindow?:number;
};
type Fields=Record<string,unknown>;
function object(v:unknown):Fields{return v&&typeof v==='object'&&!Array.isArray(v)?v as Fields:{}}
function strings(v:unknown):string[]{
 return Array.isArray(v)?v.filter((s):s is string=>typeof s==='string').map(s=>s.toLowerCase()):[];
}
function supported(value:unknown){return value===true||object(value).supported===true}

// Translate explicit catalog metadata only. A model ID, description, or provider name
// alone never implies a usable chat endpoint.
export function discover(p:Provider,record:unknown):Discovery{
 const row=object(record),caps=object(row.capabilities),features=object(row.features);
 const architecture=object(row.architecture),modalities=object(row.modalities);
 const metadata=object(row.inference_metadata),actions=strings(row.supportedGenerationMethods);
 const codes=strings(row.capabilities),flags=strings(row.features),params=strings(row.supported_parameters);
 const incoming=strings(architecture.input_modalities??modalities.input_modalities??metadata.request_modality??row.input_modalities);
 const outgoing=strings(architecture.output_modalities??modalities.output_modalities??metadata.response_modality??row.output_modalities);
 const tasks=new Set<ModelTask>(),inputs=new Set<ModelMedia>(),outputs=new Set<ModelMedia>();
 const tags=new Set<ModelFeature>();
 const add=(task:ModelTask)=>{
  tasks.add(task);
  for(const v of taskMedia[task].inputs)inputs.add(v);
  for(const v of taskMedia[task].outputs)outputs.add(v);
 };
 const messages=p.kind==='anthropic'&&row.type==='model'&&Object.keys(caps).length>0;
 const embedding=actions.includes('embedcontent')||outgoing.includes('embedding')||supported(caps.embeddings);
 if(embedding)add('embedding');
 if(supported(caps.rerank)||outgoing.includes('rerank'))add('rerank');
 if(supported(caps.audio_transcription)||actions.includes('transcribeaudio'))add('transcription');
 if(supported(caps.audio_speech)||actions.includes('generatespeech'))add('speech-synthesis');
 if(actions.includes('generateimages')||incoming.includes('text')&&outgoing.includes('image'))add('image-generation');
 if(actions.includes('generatevideos')||incoming.includes('text')&&outgoing.includes('video'))add('video-generation');
 if(messages||supported(caps.completion_chat)||codes.includes('tg')||
    incoming.includes('text')&&outgoing.includes('text')&&!embedding&&caps.completion_chat!==false&&!tasks.has('rerank')){
  add('chat');
  if(supported(caps.image_input)||supported(caps.vision))inputs.add('image');
  if(supported(caps.function_calling)||supported(caps.tools)||supported(caps.tool_use)||params.includes('tools')||
     flags.includes('function-calling')||object(features.tools).function_calling===true)tags.add('tools');
  if(supported(caps.structured_outputs)||params.includes('structured_outputs')||
     object(features.structured_outputs).json_schema===true)tags.add('structured');
  if(row.thinking===true||supported(caps.thinking)||supported(caps.reasoning)||params.includes('reasoning')||
     codes.includes('reasoning')||object(features.thinking).type==='enabled')tags.add('reasoning');
 }
 if(tasks.size)for(const m of modelMedia){
  if(incoming.includes(m))inputs.add(m);
  if(outgoing.includes(m))outputs.add(m);
 }
 const limit=row.context_length??row.context_window??object(row.token_limits).context_window??
  object(row.model_info).context_window??row.max_context_length;
 const contextWindow=typeof limit==='number'&&Number.isSafeInteger(limit)&&limit>0&&limit<=1e9?limit:undefined;
 return {tasks:[...tasks],inputs:[...inputs],outputs:[...outputs],features:[...tags],...(contextWindow?{contextWindow}:{})};
}

export function discoverySummary(info?:Discovery){
 if(!info?.tasks.length)return '待确认能力';
 return [...info.tasks.map(t=>taskLabels[t]),...info.inputs.filter(m=>m!=='text'&&info.tasks.includes('chat'))
  .map(m=>m==='image'?'视觉理解':m==='video'?'视频理解':'音频理解'),...info.features.map(f=>featureLabels[f])].join(' · ');
}
