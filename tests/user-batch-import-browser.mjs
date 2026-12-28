import assert from 'node:assert/strict';
import getPort from 'get-port';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {STORE_KEY,SESSION_KEY,initialStore} from '../src/identity.ts';
import {workspaceHref} from '../src/app-routes.ts';

const host='127.0.0.1',port=await getPort({host}),origin='http://'+host+':'+port;
const server=await createServer({cacheDir:'node_modules/.vite-user-import',logLevel:'error',server:{host,port,strictPort:true,hmr:false}});
let browser;
try{
 await server.listen();
 browser=await chromium.launch();
 for(const paged of [false,true]){
  const page=await browser.newPage();
  page.on('pageerror',e=>console.error(e.message));
  const seed=initialStore();
  if(paged)for(let i=0;i<501;i++){
   const id='import-'+i;
   seed.users.push({id,role:'学生端',status:'启用',access:'普通',orgId:'O01',name:id,phone:'1990000'+(3000+i)});
  }
  await page.addInitScript(({seed,key,session})=>{
   if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify(seed));
   sessionStorage.setItem(session,'A001');
  },{seed,key:STORE_KEY,session:SESSION_KEY});
  const button=name=>page.getByRole('button',{name,exact:true});
  const route=new URL(workspaceHref('管理端','用户管理'),origin).href;
  await page.goto(route);
  await button('批量导入').click();
  const dialog=page.getByRole('dialog',{name:'批量新增用户'}),csv=dialog.getByLabel('批量账号 CSV 内容');
  await dialog.getByLabel('账号类型').selectOption('教师端');
  await dialog.getByRole('checkbox',{name:/人工智能实验班甲/}).check();
  await csv.fill('姓名,手机号,工号,职称\n教师丙,19900008801,IMP001,讲师');
  await button('创建 1 个账号').click();
  await dialog.waitFor({state:'hidden'});
  await page.reload();
  await button('批量导入').waitFor();
  const result=await page.evaluate(async paged=>{
   const repo=await import('/src/local-persistence.ts');
   const {activeUser}=await import('/src/identity.ts');
   const {queryDirectory,importDirectoryUsers}=await import('/src/directory-management.ts');
   const store=repo.currentProject(),actor=activeUser(store,'A001');
   async function byPhone(value){
    return (await queryDirectory(store,actor,'users',{by:'phone',value})).rows.map(x=>x.row);
   }
   const teacher=(await byPhone('19900008801'))[0];
   const cls=(await queryDirectory(store,actor,'classes',{by:'id',value:'C01'})).rows[0].row;
   const courses=(await queryDirectory(store,actor,'courses',{by:'classId',value:'C01'})).rows;
   const first={name:'学生丁',phone:'19900008802',line:2,issue:''};
   const duplicate={name:'学生戊',phone:paged?'19900003500':'19900000001',line:3,issue:''};
   let rejected=false;
   try{await importDirectoryUsers(store,actor,'学生端','O01',[first,duplicate],['C01'])}catch{rejected=true}
   const after=(await queryDirectory(repo.currentProject(),actor,'classes',{by:'id',value:'C01'})).rows[0].row;
   return {teacher:teacher?.employeeNumber,inClass:cls.teacherIds.includes(teacher.id),
    allCourses:courses.length>0&&courses.every(({row})=>row.teacherIds.includes(teacher.id)),
    rejected,created:(await byPhone(first.phone)).length,unchanged:JSON.stringify(cls.studentIds)===JSON.stringify(after.studentIds)};
  },paged);
  assert.deepEqual(result,{teacher:'IMP001',inClass:true,allCourses:true,rejected:true,created:0,unchanged:true});
  await page.close();
 }
 console.log('Whole and paged directories import teacher permissions atomically and roll back conflicting students');
}finally{await browser?.close();await server.close()}
