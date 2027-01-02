// Exercise the upstream screen, not a synthetic select in a test mount.
// node --experimental-strip-types tests/teacher-149-course-filters-browser.mjs
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {startDemoServer,openDemoPage} from './demo-vite.mjs';
import {seedStore,activeUser,STORE_KEY,courseIds} from '../src/identity.ts';
import {clearLegacyOfficialExperiments,saveExperimentTemplate,assignMultiExperiment} from '../src/experiments.ts';

let s=clearLegacyOfficialExperiments(seedStore());
const teacher=activeUser(s,'T001'),c=s.courses.find(x=>x.id===1),cls=s.classes.find(x=>x.id===c.classId);
Object.assign(c,{courseGroupId:'filter149',name:'筛选验收',academicYear:'2026',semester:'秋'});
const pupil=activeUser(s,'S001');s.users.push({...pupil,id:'S982',name:'第二班学生',studentNumber:'S982'});
for(const [id,term,label,our] of [[982,'秋','第二班',true],[983,'春','上学期',true],[984,'秋','未授权班',false]]){
 const classId='C149-'+id;
 s.classes.push({...cls,id:classId,name:label,studentIds:id===982?['S982']:[],...(our?{}:{teacherId:'T-OTHER',teacherIds:['T-OTHER']})});
 s.courses.push({...c,id,classId,semester:term});
}
assert.ok(courseIds(s,teacher).includes(982));assert.ok(!courseIds(s,teacher).includes(984));
for(const [courseId,title] of [[1,'第一班专属实验'],[982,'第二班专属实验'],[983,'上学期实验']]){
 s=saveExperimentTemplate(s,teacher,{courseId,title,references:'已选资料',guide:'阅读资料',acceptance:'提交结果',enabled:true});
}
s=saveExperimentTemplate(s,teacher,{title:'跨班活动核对',references:'资料',guide:'操作',acceptance:'成果',enabled:true});
const shared=s.experimentTemplates.find(row=>row.title==='跨班活动核对');
s=assignMultiExperiment(s,teacher,1,shared.id,'2099-01-31',[cls.id,'C149-982'],['S001','S982']);
assert.equal(s.experimentAssignments.find(a=>a.templateId===shared.id)?.courseIds?.length,2);
const t=s.experimentTemplates.find(t=>t.title==='第一班专属实验');
assert.ok(t);
// Promote the real paged IndexedDB workspace. A filter must not be run on just the first page.
s.experimentTemplates.unshift(...Array.from({length:76},(_,i)=>({...t,id:'149-scope-'+i,courseId:983,title:'上学期索引行 '+i})));
s.experimentTemplates.push({...t,id:'149-foreign',courseId:984,title:'未授权实验'});
const server=await startDemoServer('teacher-149-course-filters'),{origin}=server;
let browser;
try{
 browser=await chromium.launch(process.env.DIGITAL_AVATAR_BROWSER_CHANNEL?{channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL}:{});
 const page=await browser.newPage({viewport:{width:1280,height:920}});
 await page.route(/^https?:/,route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
 const btn=(label)=>page.getByRole('button',{name:label,exact:true});
 await openDemoPage(page,origin,btn('教师端'),{key:STORE_KEY,store:s});
 await btn('教师端').click();await btn('校园账号').click();
 await page.getByLabel('校园账号',{exact:true}).fill('T001');await page.getByPlaceholder('请输入密码').fill('Teacher@2026');await btn('登录').click();
 await btn('退出登录').waitFor();
 await page.evaluate(()=>{location.hash='#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent('实验项目库')});
 const choice=page.getByLabel('选择课程',{exact:true}),group=label=>choice.getByRole('option',{name:label,exact:true});
 await choice.waitFor();
 assert.equal(await group('筛选验收 · 2026 · 秋').count(),1);
 assert.equal(await group('筛选验收 · 2026 · 春').count(),1);
 await choice.selectOption({label:'筛选验收 · 2026 · 秋'});
 const heading=label=>page.getByRole('heading',{name:label,exact:true});
 await heading('第一班专属实验').waitFor();await heading('第二班专属实验').waitFor();
 const classes=page.locator('.experiment-class-filter');
 await classes.locator('summary').click();
 const boxes=classes.getByRole('checkbox');
 assert.equal(await boxes.count(),2);assert.ok(await boxes.nth(0).isChecked()&&await boxes.nth(1).isChecked());
 assert.equal(await classes.getByText('未授权班',{exact:true}).count(),0);
 await classes.getByRole('checkbox',{name:'第二班'}).uncheck();
 await heading('第二班专属实验').waitFor({state:'hidden'});await heading('第一班专属实验').waitFor();
 await classes.getByRole('button',{name:'清空'}).click();await heading('所选班级暂无关联项目').waitFor();
 await classes.getByRole('button',{name:'全选'}).click();await heading('第二班专属实验').waitFor();
 await classes.locator('summary').click();await choice.selectOption({label:'筛选验收 · 2026 · 春'});
 const search=page.getByRole('textbox',{name:'搜索实验'});await search.fill('上学期实验');await heading('上学期实验').waitFor();
 await heading('第一班专属实验').waitFor({state:'hidden'});await heading('未授权实验').waitFor({state:'hidden'});
 await search.fill('未授权实验');await heading('没有匹配的项目').waitFor();
 await page.evaluate(()=>{location.hash='#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent('实验安排')});
 await choice.selectOption({label:'筛选验收 · 2026 · 秋'});
 const job=page.getByRole('row').filter({hasText:'跨班活动核对'});
 await job.waitFor();await job.getByRole('cell',{name:'2',exact:true}).waitFor();
 if(await classes.getAttribute('open')===null)await classes.locator('summary').click();
 await classes.getByRole('checkbox',{name:'第二班'}).uncheck();
 await job.getByRole('cell',{name:'1',exact:true}).waitFor();await classes.getByRole('button',{name:'清空'}).click();
 await job.waitFor({state:'hidden'});
 console.log('PASS: multi-class assignment count changes 2 → 1 → no row');
 console.log('PASS: teacher experiment library, exact group/term/authorized classes, implicit-all toggling, empty selection, full index before search/page');
}finally{await browser?.close();await server.close()}
