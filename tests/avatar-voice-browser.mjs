import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';

const origin='http://127.0.0.1:4395';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4395','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();
 for(const [id,role] of [['S001','学生端'],['T001','教师端']]){
  const context=await browser.newContext(),page=await context.newPage(),calls=[];let selected=id==='T001'?{kind:'preset',id:'retired'}:null,
   clones=id==='T001'?[{id:'private1',name:'已有私人音色',created:'2026-12-22'}]:[];
  await page.addInitScript(({id})=>{
   sessionStorage.setItem('digital-avatar-session-v2',id);
   Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:async()=>({getTracks:()=>[{stop(){}}]})}});
   window.MediaRecorder=class{
    static isTypeSupported(){return true}
    constructor(){this.mimeType='audio/webm';this.state='inactive'}
    start(){this.state='recording'}
    stop(){this.state='inactive';this.ondataavailable?.({data:new Blob(['recording'],{type:'audio/webm'})});this.onstop?.()}
   };
   window.AudioContext=class{
    constructor(){this.state='running';this.started=Date.now()}
    createAnalyser(){const started=this.started;return {fftSize:1024,getFloatTimeDomainData(a){a.fill(Date.now()-started<1800?0.04:0)}}}
    createMediaStreamSource(){return {connect(){}}}
    close(){this.state='closed';return Promise.resolve()}
   };
  },{id});
  await page.route('**/api/avatar-voice',async route=>{
   const body=route.request().postDataJSON();calls.push(body);
   let result;
   if(!body)result={enabled:true,cloneEnabled:true,presets:[{id:'p1',name:'教学音色',description:'清晰自然'}],clonePoints:2,previewPoints:0.1};
   else if(body.action==='list')result={clones,selected,selectionUnavailable:selected?.id==='retired'};
   else if(body.action==='select'){selected=body.kind==='default'?null:{kind:body.kind,id:body.id};result={selected}}
   else if(body.action==='clone'){assert.equal(body.consent,true);const v={id:'c1',name:body.name,created:'2026-12-22',points:2};clones=[v];result=v}
   else if(body.action==='preview')result={mime:'audio/wav',audioBase64:Buffer.from('RIFF0000WAVE').toString('base64'),points:0.1};
   else if(body.action==='library')result={clones};
   else if(body.action==='library-clone'){assert.equal(body.consent,true);const v={id:'library1',name:body.name,created:'2026-12-22',points:2};clones=[v,...clones];result=v}
   else if(body.action==='library-preview')result={mime:'audio/wav',audioBase64:Buffer.from('RIFF0000WAVE').toString('base64'),points:0.1};
   else if(body.action==='library-rename'){clones=clones.map(v=>v.id===body.id?{...v,name:body.name}:v);result={updated:true}}
   else if(body.action==='library-delete'){clones=clones.filter(v=>v.id!==body.id);selected=null;result={deleted:true}}
   else throw Error('Unexpected request');
   await route.fulfill({json:result});
  });
  await page.goto(origin);
  await page.evaluate(async id=>{const i=await import('/src/identity.ts');if(!localStorage.getItem(i.STORE_KEY))localStorage.setItem(i.STORE_KEY,JSON.stringify(i.seedStore()));sessionStorage.setItem('digital-avatar-session-v2',id)},id);
  await page.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent('我的分身'));await page.reload();
  await page.getByRole('button',{name:'＋ 创建分身'}).click();
  const draft=page.locator('.avatar-config');await draft.getByLabel('分身名称').fill(role+'声音测试');
  if(id==='S001'){
   await draft.locator('.avatar-config-tabs').getByRole('button',{name:'声音设置'}).click();
   await page.getByRole('heading',{name:'声音设置'}).waitFor();
   await page.getByRole('radio',{name:/教学音色/}).check();
   await page.getByRole('button',{name:'保存音色'}).click();
   await page.getByText('分身声音设置已保存。').waitFor();
   assert(calls.some(c=>c?.action==='select'&&c.kind==='preset'&&c.id==='p1'));
   selected=null;
  }else{
   await draft.getByRole('button',{name:'创建分身',exact:true}).click();
  }
  if(id==='S001')await page.getByRole('button',{name:'声音设置',exact:true}).waitFor();
  if(id==='T001'){
   await page.getByRole('button',{name:'← 返回分身列表'}).click();
   await page.getByRole('button',{name:'＋ 创建分身'}).click();
   const removable=page.locator('.avatar-config');await removable.getByLabel('分身名称').fill('可删除测试分身');
   await removable.getByRole('button',{name:'创建分身',exact:true}).click();
  }
  await page.getByRole('button',{name:'声音设置',exact:true}).click();
  if(id==='T001')await page.getByText('原选音色已停用或移除，请重新选择并保存音色。').waitFor();
  assert.equal(await page.getByRole('button',{name:'开始录音'}).count(),0);
  await page.getByRole('radio',{name:/教学音色/}).check();
  await page.getByRole('button',{name:'保存音色'}).click();
  await page.getByText('分身声音设置已保存。').waitFor();
  await page.getByRole('button',{name:/生成试听/}).click();
  await page.getByText(/预览已生成/).waitFor();
  assert.equal(selected.id,'p1');
  if(id==='S001'){
   await page.getByRole('button',{name:/我的声音/}).click();
   await page.getByText('还没有私人音色。').waitFor();
   await page.getByRole('button',{name:'录制私人音色'}).click();
   await page.getByRole('button',{name:'开始录音'}).click();
   await page.getByRole('button',{name:/停止录音/}).waitFor();
   await page.waitForTimeout(5200);
   await page.getByRole('button',{name:/停止录音/}).click();
   await page.getByLabel('音色名称').fill('我的声音');
   const create=page.getByRole('button',{name:/生成私人音色/});
   assert.equal(await create.isDisabled(),true);
   await page.getByRole('checkbox',{name:/我确认这是本人声音/}).check();
   await create.click();await page.getByText(/声音已保存至我的声音库/).waitFor();
   await page.getByRole('button',{name:'保存音色'}).click();
   assert.equal(selected.kind,'clone');
   await page.getByRole('button',{name:'管理我的声音库'}).click();
   await page.getByRole('heading',{name:'我的声音库'}).waitFor();
   await page.getByRole('button',{name:'重命名'}).click();
   await page.getByRole('dialog').getByLabel('音色名称').fill('教学声音');
   await page.getByRole('button',{name:'保存名称'}).click();
   await page.getByRole('heading',{name:'教学声音'}).waitFor();
   page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'删除',exact:true}).click();
   await page.getByText('私人音色已删除。').waitFor();
   await page.getByRole('button',{name:'创建声音'}).click();
   const dialog=page.getByRole('dialog',{name:'录制私人音色'});
   const start=dialog.getByRole('button',{name:'开始录音'});
   assert.equal(await start.isDisabled(),true);
   await dialog.getByLabel('音色名称').fill('资源库声音');
   await dialog.getByRole('checkbox',{name:/我确认这是本人声音/}).check();
   await start.click();
   await dialog.getByRole('button',{name:'取消录音'}).click();
   await start.waitFor();
   assert(!calls.some(c=>c?.action==='library-clone'));
   await start.click();
   await dialog.getByRole('button',{name:/停止录音/}).waitFor();
   await page.getByRole('heading',{name:'资源库声音'}).waitFor({timeout:15000});
   assert(calls.some(c=>c?.action==='library-clone'));
   await page.getByRole('button',{name:'试听',exact:true}).click();
   await page.getByRole('dialog').getByRole('button',{name:/生成试听/}).click();
   await page.getByText(/试听已生成/).waitFor();
   await page.getByRole('dialog').getByRole('button',{name:'关闭',exact:true}).last().click();
   assert(calls.some(c=>c?.action==='clone'));
  }else{
   await page.getByRole('button',{name:'基本信息',exact:true}).click();
   page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'删除分身'}).click();
   await page.getByRole('button',{name:'＋ 创建分身'}).waitFor();
   assert(!calls.some(c=>c?.action==='delete'||c?.action==='library-delete'));
   assert(calls.some(c=>c?.action==='select'&&c.kind==='default'));
  }
  await context.close();
 }
 // A disconnected service must not expose unusable recording controls.
 {
  const page=await browser.newPage({viewport:{width:375,height:850}});
  await page.route('**/api/avatar-voice',r=>r.fulfill({status:503,json:{error:'服务未配置'}}));
  await page.goto(origin);
  await page.evaluate(async()=>{
   const React=(await import('/node_modules/.vite/deps/react.js')).default;
   const {createRoot}=(await import('/node_modules/.vite/deps/react-dom_client.js')).default;
   const {AvatarVoiceSettings}=await import('/src/avatar-voice-settings.tsx');
   const el=document.createElement('div');document.body.replaceChildren(el);
   createRoot(el).render(React.createElement(AvatarVoiceSettings,{avatarId:1,guard:{current:null}}));
  });
  await page.getByText(/声音服务暂不可用/).waitFor();
  assert.equal(await page.getByRole('button',{name:'录制私人音色'}).count(),0);
  await page.getByRole('button',{name:/我的声音/}).click();
  await page.getByText('声音服务未启用，暂时无法创建私人音色。').waitFor();
  assert.equal(await page.getByRole('button',{name:/浏览器朗读/}).count(),0);
  assert.equal(await page.getByRole('button',{name:/生成试听/}).count(),0);
  assert.equal(await page.getByRole('button',{name:'重试连接'}).count(),1);
  assert.equal(await page.locator('.avatar-voice-settings').evaluate(e=>e.scrollWidth<=e.clientWidth),true);
  await page.evaluate(async()=>{
   const React=(await import('/node_modules/.vite/deps/react.js')).default;
   const {createRoot}=(await import('/node_modules/.vite/deps/react-dom_client.js')).default;
   const {VoiceLibraryPanel}=await import('/src/voice-library.tsx');
   const el=document.createElement('div');document.body.replaceChildren(el);
   createRoot(el).render(React.createElement(VoiceLibraryPanel,{leaveGuard:{current:null}}));
  });
  await page.getByText(/声音库暂不可用/).waitFor();
  const createVoice=page.getByRole('button',{name:'创建声音'});
  assert.equal(await createVoice.isEnabled(),true);
  await createVoice.click();
  const setup=page.getByRole('dialog',{name:'声音服务状态'});
  await setup.getByText('声音服务尚未连接，暂时无法录制并生成私人音色。').waitFor();
  await page.unroute('**/api/avatar-voice');
  await page.route('**/api/avatar-voice',r=>r.fulfill({json:r.request().postDataJSON()?{clones:[]}:{enabled:true,cloneEnabled:true,presets:[],clonePoints:2,previewPoints:0.1}}));
  await setup.getByRole('button',{name:'重新检查'}).click();
  await setup.getByRole('button',{name:'继续创建'}).click();
  await page.getByRole('dialog',{name:'录制私人音色'}).waitFor();
  await page.close();
 }
 console.log('Teacher/student voice settings and consent flow passed');
}finally{if(browser)await browser.close();server.kill()}
