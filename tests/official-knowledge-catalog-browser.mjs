import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {STORE_KEY} from '../src/identity.ts';
import {saveOfficialKnowledge,changeOfficialEntry} from '../src/official-knowledge.ts';

const origin='http://127.0.0.1:4394';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4394','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 let store=legacySeedStore();const admin=store.users.find(u=>u.id==='A001');
 store=saveOfficialKnowledge(store,admin,{name:'公共经济学官方资料',intro:'课程参考',visibility:'公开使用',enabled:true});
 store=changeOfficialEntry(store,admin,store.officialKnowledge[0].id,{type:'add',title:'税收原则',sections:[{label:'正文',text:'公平与效率。'}]});
 store=saveOfficialKnowledge(store,admin,{name:'内部资料',intro:'',visibility:'内部使用',enabled:true});
 browser=await chromium.launch();
 for(const [id,role] of [['S001','学生端'],['T001','教师端']]){
  const context=await browser.newContext(),page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(({store,key,id})=>{localStorage.setItem(key,JSON.stringify(store));sessionStorage.setItem('digital-avatar-session-v2',id)},{store,key:STORE_KEY,id});
  await page.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent('知识库'));
  await page.getByRole('button',{name:'官方知识库',exact:true}).click();
  await page.getByLabel('搜索官方知识库').fill('公共经济');
  assert.equal(await page.getByText('内部资料',{exact:true}).count(),0);
  await page.getByRole('button',{name:'查看资料',exact:true}).click();
  await page.getByRole('button',{name:/税收原则/}).click();
  await page.getByText('公平与效率。',{exact:true}).waitFor();
  await page.getByRole('button',{name:'返回资料列表',exact:false}).click();
  await page.getByRole('button',{name:'个人知识库',exact:true}).click();
  await page.getByRole('button',{name:/新建知识库/}).waitFor();
  assert.deepEqual(errors,[]);await context.close();
 }
 console.log('Official knowledge catalog teacher/student browsing passed');
}finally{if(browser)await browser.close();server.kill()}
