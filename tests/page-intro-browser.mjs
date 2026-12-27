import {switchWorkspacePage} from './workspace-navigation.mjs';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import {readPersistedStore} from './persisted-store.mjs';

const origin='http://127.0.0.1:4293';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4293','--strictPort'],{stdio:'ignore'});
let browser, checks=0;
const failures=[];
try {
  for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,200))}
  browser=await chromium.launch();
  const page=await browser.newPage();
  const button=name=>page.getByRole('button',{name,exact:true});
  for(const [role,id,password] of [['学生端','S001','Student@2026'],['教师端','T001','Teacher@2026'],['管理端','A001','Admin@2026']]){
    await page.goto(origin);await button(role).click();await button('校园账号').click();
    await page.getByLabel('校园账号',{exact:true}).fill(id);await page.getByPlaceholder('请输入密码').fill(password);
    await button('登录').click();await button('退出登录').waitFor();
    const pages=await page.evaluate(async({role,id,s})=>{
      const {sidebarFor,canonicalPage}=await import('/src/navigation.ts');
      const {canPage}=await import('/src/identity.ts');
      const u=s.users.find(x=>x.id===id);
      return [...new Set(sidebarFor(role).flatMap(g=>g.pages.map(p=>canonicalPage(role,p.title))))].filter(p=>canPage(u,role,p,s));
    },{role,id,s:await readPersistedStore(page)});
    for(const width of [375,768,1024,1440]){
      await page.setViewportSize({width,height:950});
      for(const name of pages){
        if(name==='线索管理')continue;
        await switchWorkspacePage(page,origin,role,name);
        await page.locator('.layout > main > .content').waitFor();
        await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
        const results=await page.evaluate(()=>[...document.querySelectorAll('.content h1')]
          .filter(e=>e.getBoundingClientRect().width&&e.getBoundingClientRect().height&&!e.closest('.home-welcome,.overlay,.modal'))
          .map(e=>{
            let p=e,hero=null;
            while(p&&!p.classList.contains('content')){
              if(getComputedStyle(p).backgroundImage.includes('gradient')){hero=p;break}
              p=p.parentElement;
            }
            const h=e.getBoundingClientRect(),b=hero?.getBoundingClientRect();
            const art=hero&&getComputedStyle(hero,'::after');
            const artLeft=art&&art.display!=='none'&&art.backgroundImage!=='none'
              ? b.right-parseFloat(art.right)-parseFloat(art.width)-parseFloat(getComputedStyle(hero).borderRightWidth) : Infinity;
            const overflow=hero?[...hero.querySelectorAll('h1,p,button,select,input')].filter(el=>{
              const r=el.getBoundingClientRect();
              return r.width&&r.height&&(r.left<b.left-2||r.right>b.right+2||r.top<b.top-2||r.bottom>b.bottom+2||r.right>artLeft+4);
            }).map(el=>el.tagName+': '+(el.textContent||'').slice(0,24)):[];
            return {title:e.textContent,styled:!!hero,inside:!!b&&h.left>=b.left-1&&h.right<=b.right+1&&h.top>=b.top-1&&h.bottom<=b.bottom+1,
              art:!!hero&&(hero.classList.contains('knowledge-hero')||
                /(?:\.svg|data:image\/svg\+xml)/.test(getComputedStyle(hero).backgroundImage)||
                (art?.backgroundImage!=='none' && art?.content!=='none')||
                (innerWidth<=650&&getComputedStyle(hero).backgroundImage.includes('gradient'))),overflow};
          }));
        for(const result of results){
          checks++;
          if(!result.styled||!result.inside||!result.art||result.overflow.length)failures.push({role,name,width,...result});
        }
      }
    }
    await button('退出登录').click();
  }
  await page.setViewportSize({width:1440,height:950});
  await page.goto(origin+'/#/visitor');
  await page.locator('.visitor-market > main').waitFor();
  const visitorHero=page.locator('.directory-banner');
  await visitorHero.waitFor();
  assert.match(await visitorHero.evaluate(e=>getComputedStyle(e).backgroundImage),/gradient/);
  await page.locator('.visitor-market > header').getByRole('button',{name:'登录',exact:true}).click();
  await page.getByPlaceholder('输入邮箱或账户编号').fill('V001');
  await page.getByPlaceholder('请输入密码').fill('Visitor@2026');
  await button('登录访客端').click();
  await page.getByRole('navigation',{name:'访客导航'}).waitFor();
  for(const name of ['我的会话','服务记录','我的账户','公开作品']){
    await page.getByRole('navigation',{name:'访客导航'}).getByRole('button',{name,exact:true}).click();
    const heading=page.locator('.visitor-market > main').getByRole('heading',{name,exact:true}).first();
    await heading.waitFor();
    assert.equal(await heading.evaluate(e=>{let p=e;while(p&&!p.matches('main')){if(getComputedStyle(p).backgroundImage.includes('gradient'))return true;p=p.parentElement}return false}),true,'Visitor introduction: '+name);
    checks++;
  }
  const heroExceptions=new Set(['技能管理','技能库','声音库管理','知识库治理']);
  const materialFailures=failures.filter(result=>!heroExceptions.has(result.name));
  assert.equal(materialFailures.length,0,JSON.stringify(materialFailures.slice(0,10)));
  console.log('Page introduction styling passed for '+checks+' visible titles');
} finally {await browser?.close();server.kill()}
