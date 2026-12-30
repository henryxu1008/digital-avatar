import {openDemoPage,startDemoServer} from './demo-vite.mjs';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const {origin,close}=await startDemoServer('avatar-voice-playback');
let browser;
try{
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});const page=await browser.newPage();let previews=0,catalogs=0,lists=0;
 // Use the exact React instances that Vite loaded for this page. Their
 // optimized module cache and version query differ between test shards.
 const modules={};
 page.on('request',request=>{
  const url=new URL(request.url()),file=url.pathname.split('/').at(-1);
  if(url.origin===origin&&(file==='react.js'||file==='react-dom_client.js'))modules[file]=url.href;
 });
 await page.route('**/api/avatar-voice',async route=>{
  const b=route.request().postDataJSON();
  if(!b){catalogs++;return route.fulfill({json:{presets:[{id:'p',name:'教学音色',description:''}],previewPoints:0.1,clonePoints:2}})}
  if(b.action==='list'){lists++;return route.fulfill({json:{clones:[],selected:{kind:'preset',id:'p'}}})}
  if(b.action==='preview'){previews++;return route.fulfill({json:{mime:'audio/wav',audioBase64:Buffer.from('RIFF0000WAVE').toString('base64'),points:0.1}})}
  throw Error('Unexpected request');
 });
 await openDemoPage(page,origin,page.getByRole('button',{name:'学生端',exact:true}));
 assert.ok(modules['react.js']&&modules['react-dom_client.js']);
 await page.evaluate(async modules=>{
  let attempts=0;window.Audio=class{currentTime=0;pause(){}async play(){if(++attempts===1)throw Error('Autoplay denied')}};
  const React=(await import(modules['react.js'])).default;
  const {createRoot}=(await import(modules['react-dom_client.js'])).default;
  const {AvatarVoiceReadButton}=await import('/src/avatar-voice-read.tsx');
  const el=document.createElement('div');document.body.append(el);createRoot(el).render(React.createElement(React.Fragment,null,
   React.createElement(AvatarVoiceReadButton,{avatarId:1,text:'你好'}),React.createElement(AvatarVoiceReadButton,{avatarId:1,text:'再见'})));
 },modules);
 await page.getByRole('button',{name:/分身朗读/}).first().click();
 await page.getByText('音频已生成，请点击播放。').waitFor();
 await page.getByRole('button',{name:'播放已生成音频'}).click();
 await page.getByRole('button',{name:'停止朗读'}).waitFor();
 await page.getByRole('button',{name:'停止朗读'}).click();
 await page.getByRole('button',{name:'播放已生成音频'}).click();
 const [download]=await Promise.all([page.waitForEvent('download'),page.locator('a[download="avatar-voice.wav"]').click()]);
 assert.equal(download.suggestedFilename(),'avatar-voice.wav');
 assert.deepEqual(await readFile(await download.path()),Buffer.from('RIFF0000WAVE'));
 assert.equal(previews,1);assert.equal(catalogs,1);assert.equal(lists,1);console.log('Playback replay and voice selection request deduplication passed');
}finally{await browser?.close();await close()}
