import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {schoolVisionFixture,png} from './school-vision-fixture.mjs';
import providers from '../server/providers.json' with {type:'json'};
import {schoolImageEntry} from '../shared/school-image-catalog.ts';

const provider=providers.find(p=>p.region==='cn-beijing'),name='qwen-image-3.0';
export const imageEditor={id:72,provider:provider.name,name,enabled:true,tasks:['image-generation'],inputs:['text'],outputs:['image'],
 mediaBilling:{scope:'external',endpoint:provider.endpoint,protocol:'openai-image',roles:['学生端','教师端'],rates:{'image-generation':'1.25'}}};
export const imageRouting={scenes:{},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false,capabilityRoutes:{'image-generation':[72]}};
export async function schoolImageFixture(t){
 return schoolVisionFixture(t,{imageGeneration:{
  async publish(gw){
   await gw('A001',{action:'provider-save',owner:'A001',provider:provider.name,apiKey:'local-image-key',workspace:'fixtureimage'});
   await gw('A001',{action:'platform-model-sync',models:[],editor:[imageEditor],imageModels:[schoolImageEntry(imageEditor,providers)],expectedRevision:0,requestId:randomUUID()});
   await gw('A001',{action:'platform-workspace-publish',routing:imageRouting,expectedRevision:1,requestId:randomUUID()});
  },
  async provide(url,options,state){
   assert.equal(String(url),'https://fixtureimage.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/images/generations');
   assert.equal(new Headers(options.headers).get('authorization'),'Bearer local-image-key');
   const body=JSON.parse(options.body);assert.deepEqual(Object.keys(body).sort(),['model','prompt','n','response_format'].sort());
   assert.equal(body.model,name);assert.equal(body.n,1);assert.equal(body.response_format,'b64_json');
   state.calls++;state.payloads.push(body);await state.during?.();
   if(state.throwProvider)throw Error('Unknown provider outcome');
   return Response.json({data:state.badData??[{b64_json:png.toString('base64')}]});
  }
 }});
}
