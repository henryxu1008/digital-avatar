import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {EventEmitter,once} from 'node:events';
import {waitForStored} from './persisted-store.mjs';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {serveSkillGateway} from '../server/chat-stream.mjs';
import {studioRequest,studioDigestInput,studioItem,studioBatchOutput} from '../shared/studio-batch.mjs';
import {STORE_KEY} from '../src/identity.ts';
import {legacySeedStore} from './legacy-demo-store.ts';

const stored=(page,ready=()=>true)=>waitForStored(page,ready);
const rates={inputRate:'1',outputRate:'2'};
const config={modelId:9,model:'fixture',revision:1,enabled:true,...rates};
const calls=[],errors=[],reads=new EventEmitter(),cards=[];
let task;
function record(type,step){
 task.updatedAt=new Date().toISOString();
 task.events.push({type,step,at:Date.now()});
}
function save(){
 const n=cards.length+1,request=studioRequest(task.plan,cards.map(c=>c.heading));
 const input=JSON.parse(request.input),source=input.sources[0];
 const text=JSON.stringify({cards:[{heading:'概念 '+n,text:'复习第 '+n+' 项',source:source.id,evidence:source.text.slice(0,12)}]});
 cards.push(studioItem(input,text));
 task.steps.push({...rates,model:config.model,inputTokens:100,outputTokens:50,points:0.2,text,
  digest:createHash('sha256').update(studioDigestInput(request)).digest('hex')});
 record('saved',n);
}
function view(from){
 const {id,digest,state,attempt,events,steps}=task;
 return {id,digest,state,attempt,events,from,steps:steps.slice(from)};
}
// Use the production SSE transport. Only the test controls when a receipt
// becomes available, including while the submitting device is offline.
const gateway={name:'studio-library-fixture',enforce:'pre',configureServer(server){
 server.middlewares.use('/api/skill-gateway',async(req,res)=>{
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  const body=JSON.parse(Buffer.concat(chunks));
  const json=(body,status=200)=>({status,headers:{'Content-Type':'application/json'},body});
  await serveSkillGateway(({sendProgress})=>{
   if(body.action==='course-ai-available')return json({managed:true,configs:[config],studioBatch:true,studioLibrary:true});
   if(body.action==='course-ai-status')return json({config});
   calls.push(body);
   if(body.action!=='course-ai-studio-batch'||body.ownerId!=='S001'||body.courseId!==1)return json({error:'Unexpected request'},403);
   if(body.op==='submit'&&!task){
    const {id,digest,plan,context}=body;
    task={id,digest,plan,context,createdAt:new Date().toISOString(),state:'running',attempt:1,events:[],steps:[]};
    record('queued',0);record('started',1);record('dispatched',1);
    return json(view(0));
   }
   if(body.op==='list'){
    const {id,createdAt,updatedAt,state,plan:{courseId,kind,count,goal}}=task;
    return json({rows:[{id,createdAt,updatedAt,state,courseId,kind,count,goal,saved:cards.length}]});
   }
   if(body.id===task.id&&body.op==='restore')return json(task);
   if(body.id===task.id&&body.op==='read'&&sendProgress)return new Promise(resolve=>{
    res.once('close',()=>resolve(json(null)));
    reads.emit('read',{progress:from=>sendProgress(view(from),{}),done:from=>resolve(json(view(from)))});
   });
   return json({error:'Unexpected operation'},400);
  },{method:req.method,headers:req.headers,body},res);
 });
}};
async function observe(action){
 const [[stream]]=await Promise.all([once(reads,'read',{signal:AbortSignal.timeout(45000)}),action()]);
 return stream;
}
const button=(root,name)=>root.getByRole('button',{name,exact:true});
const row=page=>page.locator('.studio-task-row').filter({hasText:'记忆闪卡'});
async function restore(page){
 await button(page,'找回云端任务').click();
 const region=page.getByRole('region',{name:'云端生成记录'});
 const active=task.state==='running';
 await region.getByText(active?'记忆闪卡 · 生成中':'记忆闪卡 · 已完成',{exact:true}).waitFor();
 await region.getByText(active?/· 1\/2$/:/· 2\/2$/).waitFor();
 await button(region,'找回').click();
 await region.waitFor({state:'hidden'});
}
async function verify(page,before,mastery){
 const show=button(row(page),'查看');
 await show.waitFor();
 await row(page).getByText(/· 已完成$/).waitFor();
 await show.click();
 const dialog=page.getByRole('dialog',{name:'学习产物详情'});
 if(mastery==='mark')await button(dialog,'标记已掌握').click();
 await button(dialog,mastery==='empty'?'标记已掌握':'取消掌握').waitFor();
 for(const [i,card] of cards.entries()){
  if(i)await button(dialog,'下一张').click();
  const flash=button(dialog,'翻开答案');
  assert.ok((await flash.innerText()).includes(card.heading));
  await flash.click();
  assert.ok((await button(dialog,'返回问题面').innerText()).includes(card.text));
 }
 await button(dialog,'关闭产物').click();
 const data=await stored(page,s=>s.personal.S001.learningArtifacts?.some(a=>a.taskId===task.id));
 const student=data.personal.S001;
 assert.deepEqual(student.studioTasks.map(t=>t.id),[task.id]);
 assert.equal(student.studioTasks[0].batchId,task.context.batchId);
 assert.equal(student.studioTasks[0].artifactId,task.artifact.id);
 assert.deepEqual(student.learningArtifacts.map(a=>[a.taskId,a.studio.cards]),[[task.id,cards]]);
 assert.equal(student.studioTasks[0].artifactId,student.learningArtifacts[0].id);
 assert.deepEqual(student.ledger,before.personal.S001.ledger);
 assert.equal(student.points,100);
 assert.deepEqual(data.tokenUsage,before.tokenUsage);
 for(const [owner,p] of Object.entries(data.personal))if(owner!=='S001'){
  assert.ok(!p.studioTasks?.length&&!p.learningArtifacts?.length);
 }
}
const vite=await createServer({plugins:[gateway],cacheDir:'node_modules/.vite-studio-library',
 logLevel:'error',server:{host:'127.0.0.1',port:0,hmr:false}});
let browser;
try{
 await vite.listen();
 const origin=new URL(vite.resolvedUrls.local[0]).origin;
 browser=await chromium.launch();
 async function login(context,original=false){
  const seed=legacySeedStore();
  seed.personal.S001.demoArtifactsSeeded=true;
  if(!original){seed.courses[0].materialAssets={};seed.courses[0].materials=[];}
  seed.models=[{id:config.modelId,name:config.model,enabled:true,provider:'OpenAI',pointRates:rates,
   connection:{kind:'cloud-compatible',endpoint:'https://example.com/v1'}}];
  seed.modelRouting={scenes:{},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false,courseModels:{1:config.modelId}};
  const page=await context.newPage();
  page.setDefaultNavigationTimeout(120000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route(url=>url.origin!==origin,route=>route.abort());
  await page.addInitScript(({seed,key})=>{
   if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify(seed));
  },{seed,key:STORE_KEY});
  await page.goto(origin);
  await button(page,'学生端').click({timeout:120000});
  await button(page,'校园账号').click();
  await page.getByLabel('校园账号',{exact:true}).fill('S001');
  await page.getByPlaceholder('请输入密码').fill('Student@2026');
  await button(page,'登录').click();await button(page,'退出登录').waitFor();
  await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('AI学习工作台'));
  await button(page,'Studio 创作').click();
  assert.equal(await row(page).count(),0);
  return page;
 }
 const deviceA=await browser.newContext(),a=await login(deviceA,true);
 await button(a,'记忆闪卡').click();
 const dialog=a.getByRole('dialog',{name:'生成学习资源'});
 await dialog.getByRole('spinbutton',{name:'闪卡数量',exact:true}).fill('2');
 const first=await observe(()=>button(dialog,'生成').click());
 assert.equal(task.plan.count,2);assert.equal(task.plan.kind,'记忆闪卡');
 save();first.progress(0);
 await row(a).getByText(/已生成 1\/2/).waitFor();
 assert.equal((await stored(a,s=>s.tokenUsage?.length===1)).personal.S001.points,99.8);
 await deviceA.close();

 const deviceB=await browser.newContext(),b=await login(deviceB),before=await stored(b);
 assert.deepEqual(before.courses[0].materialAssets,{});
 const second=await observe(()=>restore(b));
 record('dispatched',2);second.progress(1);
 await row(b).locator('progress[max="2"][value="1"]').waitFor();
 save();second.progress(1);
 await row(b).locator('progress[max="2"][value="2"]').waitFor();
 record('completed',2);task.state='completed';
 task.artifact={id:task.id,createdAt:task.updatedAt,output:studioBatchOutput(task.plan,cards)};
 second.done(2);
 await verify(b,before,'mark');
 await restore(b);
 await verify(b,before,'preserved');

 // Close the page, clear localStorage and IndexedDB, then log in from scratch.
 await b.close();
 const blank=await deviceB.newPage(),cdp=await deviceB.newCDPSession(blank);
 await cdp.send('Storage.clearDataForOrigin',{origin,storageTypes:'all'});
 await blank.close();
 const fresh=await login(deviceB),empty=await stored(fresh);
 assert.ok(!empty.personal.S001.studioTasks?.length&&!empty.personal.S001.learningArtifacts?.length);
 await restore(fresh);
 await verify(fresh,empty,'empty');
 await button(row(fresh),'删除').click();
 const confirmation=fresh.getByRole('dialog',{name:'删除生成记录'});
 await confirmation.getByText('仅删除本机记录和练习进度。云端任务和学习产物仍可找回。').waitFor();
 await button(confirmation,'取消').click();
 assert.deepEqual(calls.map(c=>c.op),['submit','read','list','restore','read','restore','list','restore','list','restore']);
 assert.deepEqual(calls.filter(c=>c.op==='read').map(c=>[c.digest,c.from]),[[task.digest,0],[task.digest,1]]);
 assert.deepEqual(errors,[]);
 console.log('Studio restored a live batch and its two cards on a second device and after clearing storage without another generation or debit.');
}catch(error){
 console.error('Studio requests',calls.map(c=>c.op??c.action),'Page errors',errors);
 throw error;
}finally{await browser?.close();await vite.close()}
