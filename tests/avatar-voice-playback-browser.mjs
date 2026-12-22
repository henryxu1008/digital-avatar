import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4397';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4397','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage();let previews=0,catalogs=0,lists=0;
 await page.route('**/api/avatar-voice',async route=>{
  const b=route.request().postDataJSON();
  if(!b){catalogs++;return route.fulfill({json:{presets:[{id:'p',name:'教学音色',description:''}],previewPoints:0.1,clonePoints:2}})}
  if(b.action==='list'){lists++;return route.fulfill({json:{clones:[],selected:{kind:'preset',id:'p'}}})}
  if(b.action==='preview'){previews++;return route.fulfill({json:{mime:'audio/wav',audioBase64:Buffer.from('RIFF0000WAVE').toString('base64'),points:0.1}})}
  throw Error('Unexpected request');
 });
 await page.goto(origin);
 await page.evaluate(async()=>{
  let attempts=0;window.Audio=class{currentTime=0;pause(){}async play(){if(++attempts===1)throw Error('Autoplay denied')}};
  const React=(await import('/node_modules/.vite/deps/react.js')).default;
  const {createRoot}=(await import('/node_modules/.vite/deps/react-dom_client.js')).default;
  const {AvatarVoiceReadButton}=await import('/src/avatar-voice-read.tsx');
  const el=document.createElement('div');document.body.append(el);createRoot(el).render(React.createElement(React.Fragment,null,
   React.createElement(AvatarVoiceReadButton,{avatarId:1,text:'你好'}),React.createElement(AvatarVoiceReadButton,{avatarId:1,text:'再见'})));
 });
 await page.getByRole('button',{name:/分身朗读/}).first().click();
 await page.getByText('音频已生成，请点击播放。').waitFor();
 await page.getByRole('button',{name:'播放已生成音频'}).click();
 await page.getByRole('button',{name:'停止朗读'}).waitFor();
 await page.getByRole('button',{name:'停止朗读'}).click();
 await page.getByRole('button',{name:'播放已生成音频'}).click();
 assert.equal(previews,1);assert.equal(catalogs,1);assert.equal(lists,1);console.log('Playback replay and voice selection request deduplication passed');
}finally{await browser?.close();server.kill()}
