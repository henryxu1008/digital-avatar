import {switchWorkspacePage} from './workspace-navigation.mjs';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import {readPersistedStore} from './persisted-store.mjs';

const origin='http://127.0.0.1:4292';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4292','--strictPort'],{stdio:'ignore'});
const accounts=[['学生端','S001','Student@2026'],['教师端','T001','Teacher@2026'],['管理端','A001','Admin@2026']];
const failures=[];let checks=0;
let browser;
try{
  for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,200))}
  browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||(process.platform==='win32'?'msedge':undefined)});const page=await browser.newPage();
  const button=name=>page.getByRole('button',{name,exact:true});
  for(const [role,id,password] of accounts){
    await page.goto(origin);await button(role).click();await button('校园账号').click();
    await page.getByLabel('校园账号',{exact:true}).fill(id);await page.getByPlaceholder('请输入密码').fill(password);
    await button('登录').click();await button('退出登录').waitFor();
    const pages=await page.evaluate(async({role,id,store})=>{
      const {sidebarFor,canonicalPage}=await import('/src/navigation.ts');
      const {canPage}=await import('/src/identity.ts');
      const user=store.users.find(u=>u.id===id);
      return [...new Set(sidebarFor(role).flatMap(g=>g.pages.map(p=>canonicalPage(role,p.title))))].filter(p=>canPage(user,role,p,store));
    },{role,id,store:await readPersistedStore(page)});
    for(const width of [375,1024,1440,2300]){
      await page.setViewportSize({width,height:950});
      for(const name of pages){
        await switchWorkspacePage(page,origin,role,name);
        await page.locator('.layout > main > .content').waitFor();
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        const geometry=await page.evaluate(()=>{
          const canvas=document.querySelector('.layout > main > .content'),style=getComputedStyle(canvas),box=canvas.getBoundingClientRect();
          const main=canvas.parentElement.getBoundingClientRect(),crumb=document.querySelector('.layout > main > header .crumb')?.getBoundingClientRect();
          const left=box.left+parseFloat(style.paddingLeft),right=box.right-parseFloat(style.paddingRight);
          const visibleRoots=[...canvas.children].flatMap(e=>getComputedStyle(e).display==='contents'?[...e.children]:[e]);
          const roots=visibleRoots.filter(e=>e.matches('div,section,article,form,details')&&!e.matches('.overlay,.modal')&&getComputedStyle(e).position!=='fixed'&&e.getBoundingClientRect().width>0);
          return {left,right,canvasWidth:box.width,mainWidth:main.width,canvasCenter:(box.left+box.right)/2,mainCenter:(main.left+main.right)/2,crumbLeft:crumb?.left,documentWidth:document.documentElement.scrollWidth,viewport:innerWidth,roots:roots.map(e=>({name:e.className,left:e.getBoundingClientRect().left,right:e.getBoundingClientRect().right}))};
        });
        checks++;
        if(Math.abs(geometry.canvasWidth-Math.min(1680,geometry.mainWidth))>2||Math.abs(geometry.canvasCenter-geometry.mainCenter)>2)
          failures.push(`${role} ${name} ${width} canvas is not centered`);
        if(geometry.crumbLeft===undefined||Math.abs(geometry.crumbLeft-geometry.left)>2)
          failures.push(`${role} ${name} ${width} header alignment ${geometry.crumbLeft} vs ${geometry.left}`);
        if(!geometry.roots.length)failures.push(role+' '+name+' missing page');
        if(geometry.documentWidth>geometry.viewport+2)failures.push(`${role} ${name} ${width} document overflow ${geometry.documentWidth}`);
        for(const root of geometry.roots){
          if(Math.abs(root.left-geometry.left)>2||Math.abs(root.right-geometry.right)>2)
            failures.push(`${role} ${name} ${width} ${JSON.stringify(root)} expected ${geometry.left}–${geometry.right}`);
        }
        if(name==='记忆管理'&&role!=='管理端'){
          const g=await page.evaluate(()=>{
            const box=e=>{const b=e.getBoundingClientRect();return [b.left,b.right]};
            const workspace=document.querySelector('.memory-workspace'),interaction=workspace?.querySelector('.interaction-memory-panel'),
             records=workspace?.querySelector('.memory-records'),scroll=records?.querySelector('.memory-table-scroll');
            if(!interaction||!records||!scroll)return null;
            const before=scroll.scrollLeft;
            scroll.scrollLeft=scroll.scrollWidth;
            const reachable=scroll.scrollLeft>before;
            scroll.scrollLeft=before;
            return {workspace:box(workspace),interaction:box(interaction),records:box(records),scroll:box(scroll),
             scrollWidth:scroll.scrollWidth,clientWidth:scroll.clientWidth,overflow:getComputedStyle(scroll).overflowX,reachable};
          });
          const aligned=g&&[g.interaction,g.records].every(([left,right])=>Math.abs(left-g.workspace[0])<=2&&Math.abs(right-g.workspace[1])<=2);
          if(!aligned)failures.push(role+' '+name+' '+width+' memory sections not aligned '+JSON.stringify(g));
          if(g&&(g.scroll[0]<geometry.left-2||g.scroll[1]>geometry.right+2))failures.push(role+' '+name+' '+width+' memory scroll outside canvas');
          if(width<=1024&&(!g||g.scrollWidth<=g.clientWidth+2||!['auto','scroll'].includes(g.overflow)||!g.reachable))
            failures.push(role+' '+name+' '+width+' personal record table is not locally scrollable '+JSON.stringify(g));
        }
      }
      const language=page.locator('.language-switch').first();
      const english=language.getByRole('button',{name:'English'});
      if(await english.isVisible()){await english.click();await language.getByRole('button',{name:'中文'}).click()}
      const desktopLogout=page.getByRole('button',{name:/退出登录|Log out/i});
      if(await desktopLogout.count())await desktopLogout.click({trial:true});
    }
    await page.getByRole('button',{name:/退出登录|Log out/i}).click();
  }
  assert.deepEqual(failures,[]);
  console.log(`Shared workspace widths passed for ${checks} role/page/viewport combinations`);
}finally{await browser?.close();server.kill()}
