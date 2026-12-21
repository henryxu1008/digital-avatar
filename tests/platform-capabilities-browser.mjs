import {openNewPlatformForm,openAssistantSettings} from './skill-management-navigation.mjs';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import path from 'node:path';

const origin='http://127.0.0.1:4296';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4296','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>{if(!sessionStorage.getItem('digital-avatar-session-v2'))sessionStorage.setItem('digital-avatar-session-v2','A001')});
 const headers={'access-control-allow-origin':'*','access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'*','content-type':'application/json'};
 await page.route('https://mcp.example.edu/mcp',async route=>{
  if(route.request().method()==='OPTIONS'){await route.fulfill({status:204,headers});return}
  const body=route.request().postDataJSON();
  if(body.method==='notifications/initialized'){await route.fulfill({status:202,headers});return}
  const result=body.method==='initialize'?{protocolVersion:'2025-03-26'}:body.method==='tools/list'?{tools:[{name:'course_lookup',description:'查询课程',inputSchema:{type:'object'},annotations:{readOnlyHint:true}}]}:{content:[{type:'text',text:'测试结果'}]};
  await route.fulfill({status:200,headers,body:JSON.stringify({jsonrpc:'2.0',id:body.id,result})});
 });
 const route=(role,name)=>origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(name);
 await page.goto(route('管理端','技能管理'));
 await openNewPlatformForm(page);
 if(process.env.CAP_SCREENSHOT_DIR){await page.getByText('内置技能目录',{exact:true}).waitFor();await page.screenshot({path:path.join(process.env.CAP_SCREENSHOT_DIR,'01-skills.png')})}

 const skill=page.getByRole('dialog',{name:'新增内置技能'});
 await skill.getByLabel('技能创建指令').fill('根据主题整理教学案例。');
 await skill.getByRole('button',{name:'按原指令生成草稿'}).click();
 await skill.getByRole('button',{name:'填入技能表单'}).click();
 await skill.getByLabel('技能名称').fill('教学案例整理');
 await skill.getByLabel('用途说明').fill('整理教学案例');
 await skill.getByLabel('执行说明').fill('根据主题整理案例。');
 await skill.getByRole('button',{name:'保存技能'}).click();
 await page.getByText('教学案例整理',{exact:true}).waitFor();
 await page.goto(route('管理端','MCP工具管理'));
 if(process.env.CAP_SCREENSHOT_DIR){await page.getByText('MCP 服务与工具',{exact:true}).waitFor();await page.getByText('内置技能已保存',{exact:true}).waitFor({state:'hidden'});await page.screenshot({path:path.join(process.env.CAP_SCREENSHOT_DIR,'02-mcp.png')})}
 await page.getByRole('button',{name:/接入服务/}).click();
 const service=page.getByRole('dialog',{name:'MCP 服务配置'});
 await service.getByLabel('服务名称').fill('教务服务');
 await service.getByLabel('Streamable HTTP 地址').fill('https://mcp.example.edu/mcp');
 await service.getByRole('button',{name:'连接并发现工具'}).click();
 await service.getByText('course_lookup',{exact:true}).waitFor();
 await service.getByLabel('启用工具').check();
 await service.getByLabel('教师端').check();
 await service.getByLabel('启用服务').check();
 if(process.env.CAP_SCREENSHOT_DIR){await page.getByText(/已发现 1 个工具/).waitFor({state:'hidden'});await page.screenshot({path:path.join(process.env.CAP_SCREENSHOT_DIR,'03-service.png')})}
 await service.getByRole('button',{name:'保存服务'}).click();
 await page.getByText('教务服务',{exact:true}).waitFor();
 await page.evaluate(()=>{
  const key='digital-avatar-demo-v2',s=JSON.parse(localStorage.getItem(key)),p=s.personal.T001;
  if(!p.avatars.length)p.avatars.push({id:900,name:'测试分身',intro:'',identity:'',style:'',visibility:'仅自己'});
  localStorage.setItem(key,JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','T001');
 });
 await page.goto(route('教师端','我的分身'));
 await page.reload();
 await page.getByRole('button',{name:/配置/}).first().click();
 await page.getByRole('button',{name:'能力配置'}).click();
 await page.getByRole('button',{name:'选择 MCP 工具'}).click();
 const picker=page.getByRole('dialog',{name:'选择 MCP 工具'});
 await picker.getByRole('checkbox',{name:/course_lookup/}).check();
 await picker.getByRole('button',{name:'确认选择'}).click();
 await page.getByRole('button',{name:'保存配置',exact:true}).click();
 await page.getByRole('button',{name:'测试 course_lookup'}).click();
 const test=page.getByRole('dialog',{name:'测试 MCP 工具'});
 page.once('dialog',d=>d.accept());
 await test.getByRole('button',{name:'确认调用'}).click();
 await test.getByText(/测试结果/).waitFor();
 await test.getByRole('button',{name:'关闭',exact:true}).last().click();
 assert.deepEqual(errors,[]);
 console.log('Platform skill and MCP management flows passed');
}finally{await browser?.close();server.kill()}
