import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {saveAvatarProfile} from '../src/personal-avatar.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor} from '../src/training-commerce.ts';

let store=legacySeedStore();const seller=activeUser(store,'S001'),admin=activeUser(store,'A001');
store=saveAvatarProfile(store,seller,{name:'分析分身',intro:'分析案例',visibility:'仅自己'});
const avatarId=store.personal[seller.id].avatars.at(-1).id;
store=bindSkill(store,seller,'builtin-outline',avatarId,true);
for(const name of ['公共经济分析','财政案例分析']){
 store=saveTrainingProduct(store,seller,{name,description:'分析案例',avatarId,skillId:'builtin-outline',price:'1',policy:{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[]}});
 const id=productsFor(store,seller).find(p=>p.name===name).id;
 store=changeTrainingProduct(store,seller,id,'submit');store=reviewTrainingProduct(store,admin,seller.id,id,true,'通过');
}
const origin='http://127.0.0.1:4261',server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4261','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 const route=(role,name)=>origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(name);
 await page.goto(origin);await page.evaluate(s=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','T001')},store);
 await page.goto(route('教师端','资源广场'));await page.reload();
 await page.locator('article').filter({hasText:'公共经济分析'}).getByRole('button',{name:'开始对话'}).click();
 await page.waitForFunction(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')).pageVisits?.some(v=>v.productId));
 await page.getByRole('button',{name:'返回资源广场'}).click();
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','S001'));
 await page.goto(route('学生端','经营看板'));await page.reload();
 const panel=page.locator('.product-overview');await panel.waitFor();
 const rows=panel.locator('tbody tr');assert.equal(await rows.count(),2);
 assert.equal(await rows.filter({hasText:'公共经济分析'}).locator('td').nth(2).innerText(),'1');
 assert.equal(await rows.filter({hasText:'财政案例分析'}).locator('td').nth(2).innerText(),'0');
 await panel.getByRole('button',{name:'查看 公共经济分析 明细'}).click();
 await panel.getByRole('heading',{name:'服务对话明细'}).waitFor();
 assert.equal(await panel.getByLabel('商品',{exact:true}).inputValue(),'');
 assert.equal(await rows.count(),2);
 await panel.getByRole('button',{name:'查看当前范围全部商品'}).click();
 await panel.getByRole('button',{name:'收起'}).click();
 assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('aria-label')),'查看 公共经济分析 明细');
 await panel.getByLabel('商品',{exact:true}).selectOption({label:'公共经济分析'});assert.equal(await rows.count(),1);
 await panel.getByRole('button',{name:/商品访问量/}).click();await panel.getByRole('heading',{name:'商品访问明细'}).waitFor();
 await panel.getByRole('button',{name:'收益',exact:true}).click();await panel.getByRole('heading',{name:'收益明细'}).waitFor();
 await panel.getByRole('button',{name:'收起'}).click();await page.setViewportSize({width:390,height:844});
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));assert.deepEqual(errors,[]);
 console.log('Product overview browser flow passed');
}finally{await browser?.close();server.kill()}
