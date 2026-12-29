import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {EventEmitter,once} from 'node:events';
import {waitForStored} from './persisted-store.mjs';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {serveSkillGateway} from '../server/chat-stream.mjs';
import {documentOutput,studioRequest,studioDigestInput,studioItem,studioBatchOutput} from '../shared/studio-batch.mjs';
import {STORE_KEY} from '../src/identity.ts';
import {legacySeedStore} from './legacy-demo-store.ts';
import {studioBrowserCache} from './studio-browser-cache.mjs';

const stored=(page,ready=()=>true)=>waitForStored(page,ready);
const rates={inputRate:'1',outputRate:'2'};
const config={modelId:9,model:'fixture',revision:1,enabled:true,...rates};
const calls=[],errors=[],reads=new EventEmitter(),cards=[];
let task,showVolumes=false;
function record(type,step){
 task.updatedAt=new Date().toISOString();
 task.events.push({type,step,at:Date.now()});
}
function save(){
 const n=cards.length+1,request=studioRequest(task.plan,cards.map(c=>c.heading));
 const input=JSON.parse(request.input),source=input.sources[0];
 const text=JSON.stringify({cards:[{heading:'概念 '+n,text:'复习第 '+n+' 项',source:source.id,evidence:source.text.slice(0,12)}]});
 cards.push(studioItem(input,text));
 saveReceipt(request,text,n);
}
function saveReceipt(request,text,n){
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
   if(body.action==='course-ai-available')return json({managed:true,configs:[config],studioBatch:true,studioLibrary:true,studioOutlineBatch:true});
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
    const row={id,createdAt,updatedAt,state,courseId,kind,count,goal,saved:task.steps.length};
    if(!showVolumes)return json({rows:[row]});
    return json({rows:[{...row,id:id+'-old'},...[0,1,2].map(part=>({...row,
     id:part===2?id:id+'-part-'+part,selection:{available:13,part}}))]});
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
const row=(page,kind='记忆闪卡')=>page.locator('.studio-task-row').filter({hasText:kind});
async function restore(page){
 await button(page,'找回云端任务').click();
 const region=page.getByRole('region',{name:'云端生成记录'});
 const {kind,count}=task.plan;
 await region.getByText(kind+' · '+(task.state==='running'?'生成中':'已完成'),{exact:true}).waitFor();
 await region.getByText(new RegExp('· '+task.steps.length+'/'+count+'$')).waitFor();
 await button(region,'找回').click();
 await region.waitFor({state:'hidden'});
}
function completeDocument(){
 const {plan,id}=task,request=studioRequest(plan,[]),source=plan.sources[0];
 const [,workflow,practice]=source.text.split('\n');
 const outline=plan.document.outline??['智能体工作流程','规划目标','调用工具','工程实践'].map((heading,i)=>({
  id:'K'+(i+1),parent:[null,'K1','K2','K1'][i],heading,source:source.id,
  text:['理解智能体的任务流程','感知环境后规划任务','使用工具并检查执行结果','复核任务回执'][i],
  evidence:i===3?practice:workflow
 }));
 const nodes=outline.map(({id:topic,heading,text})=>({topic,heading,text}));
 const slides=nodes.map(({topic,heading,text},i)=>({topic,heading,bullets:[text],type:['objective','concept','example','summary'][i]}));
 const text=JSON.stringify(plan.kind==='思维导图'?{outline,nodes}:{slides});
 const output=documentOutput(plan,text);
 assert.ok(output);
 saveReceipt(request,text,1);
 record('completed',1);task.state='completed';
 task.artifact={id,createdAt:task.updatedAt,output};
}
async function verifyDocument(page,before){
 const {id,plan:{kind,sources},artifact:{output}}=task;
 await button(row(page,kind),'查看').click();
 const dialog=page.getByRole('dialog',{name:'学习产物详情'});
 await dialog.getByText(/资料覆盖 · 1\/1 份资料 · 1\/1 个片段 · 引用 1 份资料/).waitFor();
 if(output.nodes){
  await dialog.getByRole('combobox',{name:'定位节点'}).selectOption('2');
  const detail=dialog.getByRole('region',{name:'节点详情'});
  await detail.getByRole('heading',{name:output.nodes[2].heading}).waitFor();
  await detail.getByText(output.nodes[2].text,{exact:true}).waitFor();
 }else{
  const deck=dialog.getByRole('region',{name:'课件预览'});
  await button(deck,'下一页').click();
  await deck.getByRole('img',{name:output.slides[1].heading}).waitFor();
  assert.ok((await deck.locator('.studio-deck-reading').innerText()).includes(output.slides[1].bullets[0]));
 }
 const citation=dialog.locator('.studio-citation');
 assert.equal(await citation.innerText(),'来源：'+sources[0].material+' · '+sources[0].section);
 assert.equal(await citation.locator('a,button').count(),0);
 await button(dialog,'关闭产物').click();
 const data=await stored(page,s=>s.personal.S001.learningArtifacts?.some(a=>a.taskId===id));
 const student=data.personal.S001;
 const docs=student.learningArtifacts.filter(a=>a.taskId===id);
 assert.equal(docs.length,1);
 assert.deepEqual(docs[0].studio,output);
 assert.equal(docs[0].sourceVersions,undefined);
 assert.deepEqual(student.studioTasks.filter(t=>t.id===id).map(t=>[t.templateVersion,t.run.restored.saved,t.outlineScope]),[[2,1,undefined]]);
 assert.equal(student.points,before.personal.S001.points);
 assert.deepEqual(student.ledger,before.personal.S001.ledger);
 assert.deepEqual(data.tokenUsage,before.tokenUsage);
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
const cache=await studioBrowserCache();
const vite=await createServer({plugins:[gateway],cacheDir:cache.cacheDir,optimizeDeps:{entries:['index.html']},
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
  if(original==='document')seed.courses[0].materials=seed.courses[0].materials.filter(name=>name.endsWith('.docx'));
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
 // A device with the course DOCX creates both documents. The device without
 // the file joins the live map, then imports the already finished slide deck.
 const producer=await login(await browser.newContext(),'document');
 let outline;
 for(const kind of ['思维导图','课件PPT']){
  const offset=calls.length;
  task=undefined;
  await button(producer,kind).click();
  const form=producer.getByRole('dialog',{name:'生成学习资源'});
  const stream=await observe(()=>button(form,'生成').click());
  assert.equal(task.plan.kind,kind);
  assert.equal(task.plan.count,1);
  assert.deepEqual(task.plan.document.outline,outline);
  const joined=kind==='思维导图'?await observe(()=>restore(fresh)):undefined;
  if(joined)await row(fresh,kind).locator('progress[max="1"][value="0"]').waitFor();
  completeDocument();
  outline=task.artifact.output.outline;
  stream.done(0);
  if(joined)joined.done(0);
  else await restore(fresh);
  await button(row(producer,kind),'查看').waitFor();
  await verifyDocument(fresh,empty);
  await restore(fresh);
  await verifyDocument(fresh,empty);
  assert.deepEqual(calls.slice(offset).map(c=>c.op),['submit','read','list','restore',...(joined?['read','restore']:[]),'list','restore']);
 }
 const paid=await stored(producer,s=>s.tokenUsage?.length===2);
 assert.equal(paid.personal.S001.points,99.6);
 // Same course, kind, goal, timestamps and saved count. Only the selection
 // differs. An old record cannot be imported under a mislabeled volume.
 showVolumes=true;
 await button(fresh,'找回云端任务').click();
 const library=fresh.getByRole('region',{name:'云端生成记录'});
 await library.getByText('课件PPT · 分册 2 · 已完成',{exact:true}).waitFor();
 assert.deepEqual(await library.locator('.studio-library-row b').allTextContents(),[
  '课件PPT · 已完成','课件PPT · 全书概览 · 已完成','课件PPT · 分册 1 · 已完成','课件PPT · 分册 2 · 已完成'
 ]);
 await button(library.locator('.studio-library-row').filter({hasText:'分册 2'}),'找回').click();
 await library.getByRole('alert').filter({hasText:'云端生成记录与原任务不匹配。'}).waitFor();
 assert.equal(calls.at(-1).op,'restore');
 assert.equal(calls.at(-1).id,task.id);
 assert.deepEqual(errors,[]);
 console.log('Studio restored flashcards, a live mind map and a completed deck without local files, another generation or another debit.');
}catch(error){
 console.error('Studio requests',calls.map(c=>c.op??c.action),'Page errors',errors);
 throw error;
}finally{await browser?.close();await vite.close();await cache.close()}
