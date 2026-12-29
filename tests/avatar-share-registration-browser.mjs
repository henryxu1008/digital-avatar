import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {openDemoPage,startDemoServer} from './demo-vite.mjs';
import {legacySeedStore} from './legacy-demo-store.ts';
import {STORE_KEY} from '../src/identity.ts';
const server=await startDemoServer('avatar-share-registration'),{origin}=server;
let browser;
try{
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 const page=await browser.newPage();
 // Seed before the first boot so IndexedDB migration cannot race the hash navigation.
 const store=legacySeedStore();
 store.personal.S001.avatars[0].visibility='公开';
 await openDemoPage(page,origin+'/#/avatar/S001/101',page.getByText('学生分身',{exact:true}),{key:STORE_KEY,store});
 await page.waitForURL(origin+'/avatar/S001/101');
 await page.reload();
 await page.getByText('学生分身',{exact:true}).waitFor();
 await page.getByRole('button',{name:'开始对话'}).click();
 await page.getByRole('heading',{name:'注册访客账号'}).waitFor();
 assert.equal(await page.evaluate(()=>sessionStorage.getItem('visitor-avatar-return')),'#/avatar/S001/101');
 console.log('Shared avatar role and registration verified');
}finally{await browser?.close();await server.close()}

