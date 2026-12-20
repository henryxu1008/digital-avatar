import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser} from '../src/identity.ts';
import {emptyRouting,saveRouting,previewConversationRoute,pruneRoutingReferences} from '../src/model-routing.ts';
import {emptySmartRouting,classifyConversation,chooseSmartModel,smartModelEligible} from '../src/smart-model-routing.ts';
import {grsaiMarketModels} from '../src/grsai-market.ts';
import {modelReferences,removeModel} from '../src/model-deletion.ts';
import {requestModelConnection} from '../src/model-connection.ts';
import {readModelImage} from '../src/model-image-input.ts';

function fixture(){
 const s=seedStore();s.models.slice(0,4).forEach((m,i)=>Object.assign(m,{name:'model-'+i,enabled:true,
  connection:i===2?{kind:'ollama',endpoint:'http://localhost:11434'}:{kind:'cloud-compatible',endpoint:'https://example.com/v1'},
  inputs:i===3?['text','image']:['text'],outputs:['text'],tasks:['chat'],features:i===1?['reasoning']:[]}));
 return s;
}
test('按内容和图片识别任务，按优先级与本地限制选择',()=>{
 const s=fixture(),policy={enabled:true,general:[1],reasoning:[2],vision:[4]};
 assert.equal(classifyConversation('请推导公式',false),'reasoning');
 assert.equal(classifyConversation('分析图片',true),'vision');
 assert.equal(classifyConversation('你好',false),'general');
 assert.equal(chooseSmartModel(s,policy,'reasoning')?.id,2);
 assert.equal(chooseSmartModel(s,policy,'vision',true),undefined);
 assert.equal(smartModelEligible(s.models[0],'reasoning'),false);
 const priced={...policy,general:[1,3],preferLowCost:true,prices:{1:{input:2,output:4},3:{input:1,output:1}}};
 assert.equal(chooseSmartModel(s,priced,'general')?.id,3);
 assert.equal(chooseSmartModel(s,{...priced,prices:{1:{input:2,output:4}}},'general')?.id,1);
});
test('智能分配保存校验与模型引用保护',()=>{
 const s=fixture(),admin=activeUser(s,'A001');
 const policy={...emptySmartRouting(),enabled:true,general:[1],reasoning:[2],vision:[4]};
 const config={...emptyRouting(),defaultModelId:1,smartRouting:policy};
 const next=saveRouting(s,admin,config);assert.notEqual(next,s);
 assert.ok(modelReferences(next,4).some(x=>x.includes('图片理解')));
 assert.equal(removeModel(next,admin,4),next);
 assert.equal(saveRouting(s,admin,{...config,smartRouting:{...policy,vision:[1]}}),s);
 assert.equal(saveRouting(s,admin,{...config,smartRouting:{...policy,preferLowCost:true,prices:{1:{input:1}}}}),s);
});
test('会话按需选择，单独分配优先且敏感课程仅使用本地模型',()=>{
 const s=fixture(),student=activeUser(s,'S001');
 const entry={key:'course-service:1',name:'课程',intro:'',kind:'智能体',products:[{id:'p',policy:{courseId:1}}]};
 s.modelRouting={...emptyRouting(),defaultModelId:1,smartRouting:{enabled:true,general:[1,3],reasoning:[2],vision:[4]}};
 const select=(text,hasImage=false)=>grsaiMarketModels(s,{userId:student.id},entry,'课堂答疑',{text,hasImage}).map(m=>m.id);
 assert.deepEqual(select('请推导公式'),[2]);assert.deepEqual(select('看图',true),[4]);
 s.modelRouting.sensitiveCourseIds=[1];assert.deepEqual(select('你好'),[3]);assert.deepEqual(select('看图',true),[]);
 s.modelRouting.sensitiveCourseIds=[];s.modelRouting.courseModels={1:1};
 assert.deepEqual(select('请推导公式'),[1]);assert.deepEqual(select('看图',true),[]);
});
test('模拟路由复用智能规则并遵守权限，清理失效价格',()=>{
 const s=fixture(),student=activeUser(s,'S001'),other={...student,id:'unknown-user'};
 s.modelRouting={...emptyRouting(),defaultModelId:1,smartRouting:{enabled:true,general:[1,3],reasoning:[2],vision:[4],prices:{4:{input:1}}}};
 assert.equal(previewConversationRoute(s,student,'课堂答疑',{text:'请推导',hasImage:false},1).modelId,2);
 assert.match(previewConversationRoute(s,other,'课堂答疑',{text:'请推导',hasImage:false},1).error,/权限/);
 s.modelRouting.courseModels={1:1};
 assert.equal(previewConversationRoute(s,student,'课堂答疑',{text:'请推导',hasImage:false},1).source,'pinned');
 const pruned=pruneRoutingReferences(s,s.modelRouting);assert.deepEqual(pruned.smartRouting.prices,{});
});
test('图片读取限制和多协议请求携带图片',async()=>{
 const file=new File([new Uint8Array([0x89,0x50,0x4e,0x47,1,2])],'a.png');
 const image=await readModelImage(file);assert.equal(image.mime,'image/png');
 await assert.rejects(readModelImage(new File(['bad'],'a.png')),/支持/);
 const original=globalThis.fetch;
 try{
  for(const kind of ['cloud-compatible','anthropic','gemini','ollama']){
   let body;
   globalThis.fetch=async(_url,init)=>{body=JSON.parse(init.body);return new Response(JSON.stringify({
    choices:[{message:{content:'ok'}}],usage:{prompt_tokens:1,completion_tokens:1,input_tokens:1,output_tokens:1},
    content:[{type:'text',text:'ok'}],message:{content:'ok'},prompt_eval_count:1,eval_count:1,
    candidates:[{content:{parts:[{text:'ok'}]}}],usageMetadata:{promptTokenCount:1,candidatesTokenCount:1}
   }),{status:200})};
   const endpoint=kind==='ollama'?'http://localhost:11434':'https://example.com/v1';
   const result=await requestModelConnection({kind,endpoint},'model','key',[{role:'user',content:'看图'}],undefined,true,image);
   assert.equal(result.text,'ok');assert.ok(JSON.stringify(body).includes(image.base64));
  }
 }finally{globalThis.fetch=original}
});
