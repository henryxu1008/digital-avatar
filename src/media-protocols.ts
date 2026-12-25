import type {MediaTask} from './media-billing.ts';
import type {MediaPaths} from './media-channel.ts';

export const mediaProtocols={
 'custom-json':{label:'自定义 JSON 接口',tasks:['image-generation','speech-synthesis','video-generation'],help:'适用于一次请求直接返回 JSON 的接口。可映射字段和鉴权方式。异步任务请使用媒体任务网关。'},
 gateway:{label:'媒体任务网关',tasks:['image-generation','speech-synthesis','video-generation'],help:'默认使用 POST /jobs 和 GET /jobs/{id}，可在自定义接口路径中调整。'},
 'openai-image':{label:'OpenAI 兼容图片生成',tasks:['image-generation'],help:'默认追加 /images/generations，支持 b64_json 或 HTTPS 图片 URL。'},
 'grsai-image':{label:'Grsai 原生图片生成',tasks:['image-generation'],help:'基础地址填写节点根地址，如 https://grsaiapi.com。自动调用 /v1/api/generate 和 /v1/api/result。'},
 'openai-speech':{label:'OpenAI 兼容语音合成',tasks:['speech-synthesis'],help:'默认追加 /audio/speech，服务须支持 WAV 输出。'},
 'qwen-audio-tts':{label:'阿里云百炼 Qwen-Audio-TTS',tasks:['speech-synthesis'],help:'使用供应商服务端密钥和业务空间。按实际输入、输出 Token 结算。'}
 ,'wan-t2v':{label:'阿里云百炼万相 2.7 文生视频',tasks:['video-generation'],help:'使用百炼服务端密钥和业务空间。异步生成 720P、16:9 视频，支持 2–15 秒。'}
} as const;
export type MediaProtocol=keyof typeof mediaProtocols;
export function isMediaProtocol(value:unknown):value is MediaProtocol{return typeof value==='string'&&Object.hasOwn(mediaProtocols,value)}
export function protocolSupports(protocol:MediaProtocol,task:MediaTask){return (mediaProtocols[protocol].tasks as readonly string[]).includes(task)}
export type ImageOptions={size?:string;quality?:string};
export function validImageOptions(o:ImageOptions|undefined){
 return o===undefined||!!o&&typeof o==='object'&&
  (o.size===undefined||typeof o.size==='string'&&/^(?:[1-9]\d{0,3}(?:x|:)[1-9]\d{0,3}|[1-9]\d?K)$/i.test(o.size))&&
  (o.quality===undefined||typeof o.quality==='string'&&/^[a-zA-Z0-9_-]{1,24}$/.test(o.quality));
}


export function mediaRequestDestination(protocol:MediaProtocol,endpoint:string,paths?:MediaPaths){
 const base=endpoint.trim().replace(/\/+$/,'');
 if(!base)return '';
 if(protocol==='qwen-audio-tts')return '百炼业务空间 /api/v1/services/audio/tts/SpeechSynthesizer';
 if(protocol==='wan-t2v')return '百炼业务空间 /api/v1/services/aigc/video-generation/video-synthesis';
 if(protocol==='grsai-image')return base.replace(/\/v1$/i,'')+'/v1/api/generate';
 return base+(paths?.create||(protocol==='custom-json'?'/generate':protocol==='gateway'?'/jobs':protocol==='openai-image'?'/images/generations':'/audio/speech'));
}
export function mediaEndpointIssue(protocol:MediaProtocol,endpoint:string){
 const path=endpoint.trim().replace(/\/+$/,'');
 if(!path)return '请填写媒体接口基础地址。';
 if(/\/(?:images\/generations|audio\/speech|api\/(?:generate|result)|jobs)$/i.test(path))return '请填写基础地址，系统会自动追加请求路径。';
 if(protocol==='grsai-image'&&/\/(?:v1\/)?api$/i.test(path))return 'Grsai 请填写节点根地址或 /v1 基础地址。';
 return '';
}
