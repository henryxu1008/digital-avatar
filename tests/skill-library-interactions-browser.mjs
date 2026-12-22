import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import {zipSync,strToU8} from 'fflate';
import assert from 'node:assert/strict';

const origin='http://127.0.0.1:5497';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','5497','--strictPort'],{stdio:'ignore'});
let browser;
try {
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();
 const page=await browser.newPage({viewport:{width:1440,height:900}});
 await page.addInitScript(()=>sessionStorage.setItem('digital-avatar-session-v2','S001'));
 await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('技能库'));
 const library=page.getByRole('region',{name:'技能库'});
 await library.waitFor();
 await library.getByRole('button',{name:'平台提供'}).click();
 assert.equal(await library.getByLabel('技能类型筛选').count(),0);
 await library.getByRole('button',{name:'全部',exact:true}).click();
 await library.getByLabel('搜索技能').fill('不存在的技能xyz');
 await library.getByRole('heading',{name:'没有匹配的技能'}).waitFor();
 await library.getByRole('button',{name:'清除搜索'}).click();
 assert.equal(await library.getByLabel('搜索技能').inputValue(),'');
 const upload=library.locator('input[type=file]');
 await upload.setInputFiles({name:'invalid.zip',mimeType:'application/zip',buffer:Buffer.from('invalid')});
 await library.getByRole('alert').waitFor();
 await library.getByRole('button',{name:'关闭导入提示'}).click();
 const zip=zipSync({'test-skill/SKILL.md':strToU8('---\nname: test-skill\ndescription: "整理课堂笔记"\n---\n\n整理并输出笔记。\n'),'test-skill/references/guide.txt':strToU8('参考资料')});
 await upload.setInputFiles({name:'test.zip',mimeType:'application/zip',buffer:Buffer.from(zip)});
 const editor=page.getByRole('dialog',{name:'技能包编辑器'});await editor.waitFor();
 await editor.getByRole('button',{name:'保存技能包'}).click();
 await library.waitFor();
 await library.getByRole('button',{name:'我创建的'}).click();
 await library.getByRole('button',{name:'查看技能 test-skill'}).click();
 const detail=page.getByRole('dialog',{name:'技能详情'});
 await detail.getByRole('button',{name:'参数校验'}).click();
 await detail.getByRole('button',{name:'关闭技能详情'}).click();
 await page.setViewportSize({width:390,height:760});
 assert.equal(await library.evaluate(el=>el.scrollWidth>el.clientWidth+1),false);
 console.log('Skill library filters, ZIP import, detail and mobile layout passed');
} finally {await browser?.close();server.kill()}
