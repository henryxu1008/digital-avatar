import type {MediaTask} from '../src/media-billing.ts';

// Match explicit generation requests only. Questions about a medium remain text.
export function marketMediaIntent(text:string):MediaTask|undefined{
 const value=text.trim();
 if(/^(?:请(?:你|帮我)?|帮我|给我|麻烦(?:你)?|为我)?\s*(?:生成|制作|绘制|画)(?:(?:一张|一幅|一个|张|幅)\s*[^，,。：:\n]{0,40}?)?\s*(?:图片|图像|插画|海报|示意图|图表|图)(?:[，,。\s：:]|用于|展示|说明|表现|$)/.test(value))return 'image-generation';
 if(/^(?:请(?:你|帮我)?|帮我|给我|麻烦(?:你)?|为我)?\s*(?:生成|制作|合成)(?:一段|一个)?\s*(?:语音|音频|朗读音频)(?:[，,。\s：:]|$)/.test(value)||/^(?:请(?:你)?|帮我)?\s*朗读(?:以下|这段|下面|：|:)/.test(value))return 'speech-synthesis';
 if(/^(?:请(?:你|帮我)?|帮我|给我|麻烦(?:你)?|为我)?\s*(?:生成|制作)(?:一段|一个)?\s*(?:视频|短视频|动画视频)(?:[，,。\s：:]|$)/.test(value))return 'video-generation';
 return undefined;
}
export const marketVersionCapabilityNotice='此版本仅支持文字输入与答复，图片、音频和视频生成暂不可用。';
export const textOnlyMarketNotice='当前商品只提供文字答复，不能生成图片、音频或视频。本次请求未扣费。';
