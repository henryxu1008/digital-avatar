import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {uiLanguagePlugin} from '../ui-language-plugin.mjs';

test('personality sync translates empty, unchanged, rejected and legacy records without translating authored data',async()=>{
 const server=await createServer({configFile:false,plugins:[uiLanguagePlugin()],optimizeDeps:{noDiscovery:true,include:[]},
  server:{middlewareMode:true,hmr:false},appType:'custom'});
 try{
  const {PersonalitySyncDialog,PersonalityHistory}=await server.ssrLoadModule('/src/personality-sync-ui.tsx');
  const {setLanguage,translate}=await server.ssrLoadModule('/src/i18n.ts');
  const {AvatarPersonalityFields}=await server.ssrLoadModule('/src/avatar-editor-fields.tsx');
  const {personalityFields}=await server.ssrLoadModule('/src/personality-fields.ts');
  const {personalitySnapshot}=await server.ssrLoadModule('/src/avatar-personality.ts');
  const user={id:'S001'},avatarId=1,time='2026-01-04T14:30:00Z';
  const candidate=personalitySnapshot({identity:'关闭',values:'保存配置',style:'A & B',boundaries:'取消全选'});
  const owner={avatars:[{id:avatarId,...candidate}],trainingProducts:[]};
  const store={personal:{S001:owner}};
  const render=Component=>renderToStaticMarkup(createElement(Component,{user,store,avatarId,soul:candidate}));
  setLanguage('en');
  const editor=renderToStaticMarkup(createElement(AvatarPersonalityFields,{value:candidate,onChange:()=>{}}));
  for(const field of personalityFields){
   assert.ok(editor.includes('aria-label="'+translate(field.label)+'"'));
   assert.ok(editor.includes('placeholder="'+translate(field.placeholder)+'"'));
   assert.ok(editor.includes(translate(field.desc)));
   assert.doesNotMatch(translate(field.required),/\p{Script=Han}/u);
  }
  assert.doesNotMatch(editor.replace(/关闭|保存配置|取消全选/g,''),/\p{Script=Han}/u);
  const empty=render(PersonalitySyncDialog);
  assert.match(empty,/Published products \(0\)/);
  assert.match(empty,/No published products/i);
  assert.doesNotMatch(empty.replace(/关闭|保存配置|取消全选/g,''),/\p{Script=Han}/u);
  assert.match(empty,/<dd>关闭<\/dd>/);
  assert.match(empty,/<dd>A &amp; B<\/dd>/);
  owner.trainingProducts.push({id:'1',avatarId,name:'关闭',status:'已发布',personality:candidate});
  assert.match(render(PersonalitySyncDialog),/Up to date/i);
  const product=owner.trainingProducts[0];
  product.personalityRevision={candidate,status:'审核未通过',submittedAt:time,note:'保存配置'};
  product.personalityRevisionHistory=['审核未通过','已撤回','已替换','已通过'].map(status=>({status,candidate,reviewedAt:time}));
  store.personalityReviews=['待处理','已驳回','已通过','已撤回'].map((status,i)=>({
   id:String(i),ownerId:user.id,avatarId,candidate,status,createdAt:time,reviewNote:'取消全选',
  }));
  const other=personalitySnapshot({...candidate,style:'Other'});
  owner.trainingProducts.push({id:'2',avatarId,name:'保存配置',status:'已发布',personality:other});
  const original=structuredClone(store);
  const mixed=render(PersonalitySyncDialog);
  assert.match(mixed,/Change: Not approved/);
  assert.match(mixed,/Published products \(2\)/);
  assert.match(mixed,/Products selected: 1/);
  const history=render(PersonalityHistory);
  for(const label of ['Not approved','Withdrawn','Replaced','Approved','Pending','Rejected','保存配置','取消全选',candidate.version])
   assert.ok(history.includes(label),label);
  assert.doesNotMatch(history.replace(/关闭|保存配置|取消全选/g,''),/\p{Script=Han}/u);
  setLanguage('zh');
  const localized=render(PersonalitySyncDialog);
  assert.match(localized,/关联的已发布商品（2）/);
  assert.match(localized,/本次涉及 1 件商品/);
  const chinese=render(PersonalityHistory);
  for(const label of ['旧版人格复核','审核未通过','已撤回','已替换','已通过','待处理','已驳回'])assert.ok(chinese.includes(label),label);
  assert.deepEqual(store,original);
 }finally{await server.close()}
});
