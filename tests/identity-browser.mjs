import {waitForProject} from './project-ready.mjs';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import {readPersistedStore,seedPersistedStore} from './persisted-store.mjs';

// Current login and role isolation smoke test. The previous UI flow is retained
// in identity-legacy-browser.mjs for reference.
const origin='http://127.0.0.1:4179';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4179','--strictPort'],{stdio:'ignore'});
const route=(role,page)=>origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(page);
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 const button=name=>page.getByRole('button',{name,exact:true});
 async function login(role,id,password){
  await button(role).click();await button('校园账号').click();await page.getByLabel('校园账号',{exact:true}).fill(id);
  await page.getByPlaceholder('请输入密码').fill(password);await button('登录').click();await button('退出登录').waitFor();
 }
 // The first visit may have to import a project before React mounts.
 // Keep the login and role assertions independent of cold Vite startup.
 await page.goto(origin);
 await waitForProject(page);
 page.setDefaultTimeout(10000);
 await page.getByText('湖北经济学院',{exact:true}).first().waitFor();
 await page.setViewportSize({width:375,height:812});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 await page.setViewportSize({width:1440,height:900});
 await button('校园账号').click();await page.getByLabel('校园账号',{exact:true}).fill('S001');await page.getByPlaceholder('请输入密码').fill('wrong-password');await button('登录').click();
 await page.getByText('账号或密码错误，或当前角色未获授权',{exact:true}).waitFor();
 await page.getByPlaceholder('请输入密码').fill('Student@2026');await button('登录').click();await button('退出登录').waitFor();
 await page.getByRole('heading',{name:'你好，学生甲'}).waitFor();await page.getByRole('button',{name:'选择智能服务',exact:true}).waitFor();
 await page.reload();await page.getByRole('heading',{name:'你好，学生甲'}).waitFor();
 await page.goto(route('管理端','用户管理'));assert.equal(await page.getByRole('navigation',{name:'管理端导航'}).count(),0);
 await button('退出登录').click();await button('校园账号').waitFor();
 const fixture=await page.evaluate(async store=>{
  const {makeAdminCredential}=await import('/src/admin-accounts.ts'),{emptyPersonal}=await import('/src/identity.ts');
  const admin=store.users.find(u=>u.id==='A001');
  store.users.push({...admin,id:'A-TEST',name:'测试管理员',phone:'19900009998',access:'受限管理'});
  store.personal['A-TEST']=emptyPersonal(0);
  store.adminCredentials={...store.adminCredentials,'A-TEST':await makeAdminCredential('StrongPassword123')};
  return store;
 },await readPersistedStore(page));
 await seedPersistedStore(page,fixture);
 await page.reload(); await login('管理端','A-TEST','StrongPassword123');
 await page.goto(route('管理端','额度与兑换码'));assert.equal(await page.getByRole('heading',{name:'平台抽成规则'}).count(),0);
 await button('退出登录').click();await login('教师端','T001','Teacher@2026');
 await page.getByRole('heading',{name:/你好，.*老师/}).first().waitFor();await page.getByRole('button',{name:'选择智能服务',exact:true}).waitFor();
 await button('退出登录').click();
 await page.getByRole('link',{name:'访客登录',exact:true}).click();
 await page.getByRole('heading',{name:'资源广场'}).waitFor();
 assert.deepEqual(errors,[]);console.log('Current identity and role browser flows passed');
}finally{await browser?.close();server.kill()}
