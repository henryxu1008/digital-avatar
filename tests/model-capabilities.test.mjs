import test from 'node:test';
import assert from 'node:assert/strict';
import {declaredTasks,validCapabilities,supportsText,mediaDescription} from '../src/model-capabilities.ts';
import {configuredModel} from '../src/model-connection.ts';

const base={id:1,provider:'测试',name:'model',enabled:true,connection:{kind:'cloud-compatible',endpoint:'https://example.com/v1'}};
test('旧模型保留文本对话能力，视觉输入可用于文本路由',()=>{
 assert.deepEqual(declaredTasks(base),['chat']);assert.equal(configuredModel(base),true);
 const vision={...base,inputs:['text','image','audio'],outputs:['text'],tasks:['chat']};
 assert.equal(validCapabilities(vision),true);assert.equal(supportsText(vision),true);
 assert.match(mediaDescription(vision),/音频/);
});
test('向量、重排序及生成任务不能误入文本对话路由',()=>{
 const embedding={...base,inputs:['text'],outputs:[],tasks:['embedding','rerank']};
 assert.equal(validCapabilities(embedding),true);assert.equal(configuredModel(embedding),false);
 const image={...base,inputs:['text'],outputs:['image'],tasks:['image-generation']};
 assert.equal(validCapabilities(image),true);assert.equal(supportsText(image),false);
 const speech={...base,inputs:['audio'],outputs:['text'],tasks:['transcription']};
 assert.equal(validCapabilities(speech),true);assert.equal(supportsText(speech),false);
});
test('拒绝缺少用途所需类型、非法窗口及无对话的工具能力',()=>{
 assert.equal(validCapabilities({tasks:['chat'],inputs:['image'],outputs:['text']}),false);
 assert.equal(validCapabilities({tasks:['embedding'],inputs:['text'],outputs:[],features:['tools']}),false);
 assert.equal(validCapabilities({tasks:['chat'],contextWindow:0}),false);
 assert.equal(validCapabilities({tasks:['chat'],contextWindow:128000,features:['tools']}),true);
});
