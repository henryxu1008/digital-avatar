import {readPersistedStore} from './persisted-store.mjs';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';

const origin='http://127.0.0.1:5385';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','5385','--strictPort'],{stdio:'ignore'});
let browser;
try {
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();
 const page=await browser.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>sessionStorage.setItem('digital-avatar-session-v2','S001'));
 await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('技能库'));
 await page.getByRole('button',{name:'创建技能'}).click();
 const dialog=page.locator('.personal-skill-studio');
 await dialog.getByRole('heading',{name:'创建技能',exact:true}).waitFor();
 assert.equal(await dialog.getByLabel('技能类型').count(),0);
 assert.equal(await dialog.getByLabel('请求方法').count(),0);
 await dialog.getByLabel('技能名称').fill('课堂概念讲解');
 await dialog.getByLabel('用途说明').fill('讲解知识点并提供例子');
 await dialog.getByLabel('执行指令').fill('根据用户提供的概念先解释定义，再举例。缺少概念时先询问。');
 await dialog.getByText('输入参数与输出结构').click();
 await dialog.getByRole('button',{name:'添加参数'}).click();
 await dialog.getByLabel('参数名称 1').fill('topic');
 const reference='参考资料'.repeat(512);
 await dialog.getByRole('button',{name:'技能包',exact:true}).click();
 await dialog.locator('input[type=file]').setInputFiles({name:'guide.md',mimeType:'text/markdown',buffer:Buffer.from(reference)});
 assert.equal(await dialog.getByLabel('文件内容').inputValue(),reference);
 await dialog.getByRole('button',{name:'保存技能'}).click();
 await page.getByRole('button',{name:'查看技能 课堂概念讲解'}).waitFor();
 const skill=(await readPersistedStore(page)).personal.S001.skills.find(k=>k.name==='课堂概念讲解');
 assert.equal(skill.kind,'prompt');
 assert.equal(skill.fields[0].name,'topic');
 await page.getByRole('button',{name:'选择分身'}).click();
 const usage=page.getByRole('dialog',{name:'技能详情'});
 await usage.getByText('可配置的分身').waitFor();
 await usage.getByRole('button',{name:'配置甲的学习伙伴的能力'}).click();
 await page.getByRole('heading',{name:'能力配置'}).waitFor();
 await page.getByRole('button',{name:'选择技能'}).click();
 const picker=page.getByRole('dialog',{name:'选择技能库'});
 await picker.getByLabel('搜索资源').fill('【演示】实验数据统计');
 assert.equal(await picker.getByRole('checkbox',{name:/实验数据统计/}).isDisabled(),true);
 await picker.getByLabel('搜索资源').fill('课堂概念讲解');
 await picker.getByRole('checkbox',{name:/课堂概念讲解/}).check();
 await picker.getByRole('button',{name:'确认选择'}).click();
 await page.getByRole('button',{name:'保存配置'}).click();
 const linked=(await readPersistedStore(page)).personal.S001.skills.find(k=>k.name==='课堂概念讲解').avatarIds;
 assert.ok(linked.includes(101));
 // A private package may have no references in the root. A fresh page
 // must still resolve its file without inheriting the editor's cache.
 const file=skill.skillPackage.files.find(f=>f.path==='references/guide.md');
 assert.match(file.content,/^skill-asset:v1:[a-f0-9]{64}$/);
 await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('技能库'));
 await page.reload();
 await page.getByRole('button',{name:'查看技能 课堂概念讲解'}).waitFor();
 const restored=await page.evaluate(async id=>{
  const {currentProject}=await import('/src/local-persistence.ts');
  const {packageFileContent}=await import('/src/skill-package.ts');
  const skill=currentProject().personal.S001.skills.find(k=>k.id===id);
  const file=skill.skillPackage.files.find(f=>f.path==='references/guide.md');
  return [localStorage.getItem('digital-avatar-demo-v2').includes(file.content),packageFileContent(file)];
 },skill.id);
 assert.deepEqual(restored,[false,reference]);
 assert.deepEqual(errors,[]);
 console.log('Instruction skill editor and optional parameters passed');
} finally {await browser?.close();server.kill()}
