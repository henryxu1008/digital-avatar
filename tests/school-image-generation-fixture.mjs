import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {schoolVisionFixture,png} from './school-vision-fixture.mjs';
import providers from '../server/providers.json' with {type:'json'};
import {schoolImageEntry} from '../shared/school-image-catalog.ts';

const provider=providers.find(p=>p.region==='cn-beijing'),name='qwen-image-3.0';
export const imageEditor={id:72,provider:provider.name,name,enabled:true,tasks:['image-generation'],inputs:['text'],outputs:['image'],
 mediaBilling:{scope:'external',endpoint:provider.endpoint,protocol:'openai-image',roles:['学生端','教师端'],rates:{'image-generation':'1.25'}}};
export const imageRouting={scenes:{},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false,capabilityRoutes:{'image-generation':[72]}};
export const preferredImageEditor={...imageEditor,id:73,name:'qwen-image-3.0-pro',
 mediaBilling:{...imageEditor.mediaBilling,roles:['学生端'],rates:{'image-generation':'2.50'}}};
 const textModel={id:17,provider:'Anthropic',name:'claude-sonnet-4-6',inputRate:'2',outputRate:'4'};
 const textEditor={id:textModel.id,provider:textModel.provider,name:textModel.name,enabled:true,inputs:['text'],outputs:['text'],tasks:['chat'],
  pointRates:{inputRate:textModel.inputRate,outputRate:textModel.outputRate}};
 export const textAnswer='后续正式文字对话已正常完成。';
 export async function schoolImageFixture(t,{withText=false,ordered=false}={}){
 return schoolVisionFixture(t,{imageGeneration:{
  async publish(gw){
   await gw('A001',{action:'provider-save',owner:'A001',provider:provider.name,apiKey:'local-image-key',workspace:'fixtureimage'});
   if(withText)await gw('A001',{action:'provider-save',owner:'A001',provider:textModel.provider,apiKey:'local-text-key'});
   const media=ordered?[imageEditor,preferredImageEditor]:[imageEditor];
   await gw('A001',{action:'platform-model-sync',models:withText?[textModel]:[],editor:[...media,...(withText?[textEditor]:[])],
    imageModels:media.map(x=>schoolImageEntry(x,providers)),expectedRevision:0,requestId:randomUUID()});
   const routing={...imageRouting,capabilityRoutes:{'image-generation':ordered?[73,72]:[72]}};
   await gw('A001',{action:'platform-workspace-publish',routing,expectedRevision:1,requestId:randomUUID()});
  },
  async provide(url,options,state){
   if(withText&&String(url)==='https://api.anthropic.com/v1/messages'){
    assert.equal(new Headers(options.headers).get('x-api-key'),'local-text-key');
    assert.equal(new Headers(options.headers).get('anthropic-version'),'2023-06-01');
    const body=JSON.parse(options.body);assert.equal(body.model,textModel.name);
    state.textCalls=(state.textCalls??0)+1;
    const text=JSON.stringify({answer:textAnswer,insufficient:false,basis:'general',citations:[]});
    return Response.json({model:body.model,content:[{type:'text',text}],stop_reason:'end_turn',usage:{input_tokens:1000,output_tokens:500}});
   }
   if(String(url)==='https://fixture.oss-cn-beijing.aliyuncs.com/output'){
    assert.equal(options.redirect,'error');assert.ok(state.download);
    return state.download();
   }
   assert.equal(String(url),'https://fixtureimage.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/images/generations');
   assert.equal(new Headers(options.headers).get('authorization'),'Bearer local-image-key');
   const body=JSON.parse(options.body);assert.deepEqual(Object.keys(body).sort(),['model','prompt','n','response_format'].sort());
   assert.ok(body.model===name||ordered&&body.model===preferredImageEditor.name);assert.equal(body.n,1);assert.equal(body.response_format,'b64_json');
   state.calls++;state.payloads.push(body);await state.during?.();
   if(state.throwProvider)throw Error('Unknown provider outcome');
   if(state.imageResponse)return state.imageResponse();
   return Response.json({data:state.badData??[{b64_json:png.toString('base64')}]});
  }
 }});
}
