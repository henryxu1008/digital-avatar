import test from 'node:test';
import assert from 'node:assert/strict';
import {validateEditor,verifyRouting} from '../server/workspace-settings.mjs';
import {schoolImageEntry} from '../shared/school-image-catalog.ts';
import providers from '../server/providers.json' with {type:'json'};
const provider=providers.find(p=>p.region==='cn-beijing');
function image(roles=['教师端']){
 return {id:72,provider:provider.name,name:'qwen-image-3.0',enabled:true,tasks:['image-generation'],inputs:['text'],outputs:['image'],
  mediaBilling:{scope:'external',endpoint:provider.endpoint,protocol:'openai-image',roles,rates:{'image-generation':'1.2500'}}};
}
const model={id:7,provider:provider.name,name:'test-text',enabled:true,pointRates:{inputRate:'1',outputRate:'2'}};
const text={id:7,provider:provider.name,name:'test-text',inputRate:'1',outputRate:'2'};
const noRoute={scenes:{},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false};
test('per-image metadata and editor are one exact role/rate/catalog snapshot, text prices stay separate',()=>{
 for(const roles of [['教师端'],['学生端'],['学生端','教师端']]){
  const m=image(roles),row=schoolImageEntry(m,providers);
  assert.ok(row);assert.deepEqual(validateEditor([model,m],[text],providers,[row]),[model,m]);
  assert.throws(()=>validateEditor([m],[],providers,[{...row,rate:'1.2501'}]));
  assert.throws(()=>validateEditor([m],[],providers,[{...row,roles:[]}]));
  assert.throws(()=>validateEditor([{...m,enabled:false}],[],providers,[row]));
  assert.throws(()=>validateEditor(undefined,[],providers,[row]));
  assert.throws(()=>validateEditor([m],[],providers,[]));
  assert.throws(()=>validateEditor([m],[{...text,id:m.id}],providers,[row]));
 }
 assert.deepEqual(validateEditor([model],[text],providers),[model]);
});
test('campus image accounts must have explicitly selected roles and an exact supported service',()=>{
 for(const roles of [[],undefined,['访客端'],['学生端','学生端']]){
  const m=image();m.mediaBilling.roles=roles;assert.equal(schoolImageEntry(m,providers),undefined);
 }
 for(const mutate of [m=>m.mediaBilling.scope='local',m=>m.mediaBilling.endpoint='https://other.invalid',
  m=>m.mediaBilling.rates['image-generation']='0',m=>m.tasks=['chat','image-generation'],m=>m.outputs=['text','image'],
  m=>m.mediaBilling.parameters={quality:'other'},m=>m.name='text-model']){
  const m=image();mutate(m);assert.equal(schoolImageEntry(m,providers),undefined);
 }
});
test('image slots and token-priced chat/vision slots cannot substitute for each other',()=>{
 assert.doesNotThrow(()=>verifyRouting({...noRoute,capabilityRoutes:{vision:[7],'image-generation':[72]}},[7],[72]));
 assert.throws(()=>verifyRouting({...noRoute,capabilityRoutes:{'image-generation':[7]}},[7],[72]));
 assert.throws(()=>verifyRouting({...noRoute,defaultModelId:72},[7],[72]));
 assert.throws(()=>verifyRouting({...noRoute,capabilityRoutes:{vision:[72]}},[7],[72]));
});
