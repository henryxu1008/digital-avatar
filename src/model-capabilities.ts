import type {Model} from './identity';
export const modelMedia=['text','image','video'] as const;
export type ModelMedia=typeof modelMedia[number];
export const mediaLabels:Record<ModelMedia,string>={text:'文本',image:'图片',video:'视频'};
// Existing models use the text adapter. Inputs and outputs are declared separately.
export const modelInputs=(m:Model):ModelMedia[]=>m.inputs?.length?m.inputs:['text'];
export const modelOutputs=(m:Model):ModelMedia[]=>m.outputs?.length?m.outputs:['text'];
export const supportsText=(m:Model)=>modelInputs(m).includes('text')&&modelOutputs(m).includes('text');
export const mediaDescription=(m:Model)=>modelInputs(m).map(x=>mediaLabels[x]).join('、')+' → '+modelOutputs(m).map(x=>mediaLabels[x]).join('、');
