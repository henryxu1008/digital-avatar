import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {EventEmitter,once} from 'node:events';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {serveSkillGateway} from '../server/chat-stream.mjs';
import {studioRequest,studioDigestInput} from '../shared/studio-batch.mjs';
import {SESSION_KEY,STORE_KEY} from '../src/identity.ts';
import {waitForStored} from './persisted-store.mjs';
import {legacySeedStore} from './legacy-demo-store.ts';

const seed=legacySeedStore();
const rates={inputRate:'1',outputRate:'2'};
const config={modelId:9,model:'fixture',revision:1,enabled:true,...rates};
seed.models=[{id:config.modelId,name:config.model,enabled:true,provider:'OpenAI',pointRates:rates,
 connection:{kind:'cloud-compatible',endpoint:'https://example.com/v1'}}];
seed.modelRouting={scenes:{},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false,courseModels:{1:config.modelId}};

// Use the production HTTP writer, with an in-memory queue that advances only
// after the browser has rendered each checkpoint. No external model calls.
const reads=new EventEmitter(),commands=[],errors=[],events=[],titles=[],steps=[];
let task;
function record(type,step){events.push({type,step,at:Date.now()})}
function view(from,state='running'){
 return {id:task.id,digest:task.digest,attempt:1,from,events:[...events],steps:steps.slice(from),state};
}
function save(){
 const n=steps.length+1,request=studioRequest(task.plan,titles),source=JSON.parse(request.input).sources[0];
 const card={heading:'概念 '+n,text:'复习第 '+n+' 项',source:source.id,evidence:source.text.slice(0,12)};
 titles.push(card.heading);
 steps.push({...rates,model:config.model,inputTokens:100,outputTokens:50,points:0.2,text:JSON.stringify({cards:[card]}),
  digest:createHash('sha256').update(studioDigestInput(request)).digest('hex')});
 record('saved',n);
}
const gateway={name:'studio-progress-fixture',enforce:'pre',configureServer(server){
 server.middlewares.use('/api/skill-gateway',async(req,res)=>{
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  const body=JSON.parse(Buffer.concat(chunks));
  const json=data=>({status:200,headers:{'Content-Type':'application/json'},body:data});
  await serveSkillGateway(({sendProgress})=>{
   if(body.action==='course-ai-available')return json({managed:true,configs:[config],studioBatch:true});
   if(body.action==='course-ai-status')return json({config});
   commands.push(body);
   if(body.op==='submit'){
    task=body;record('queued',0);
    // Simulate a truncated acknowledgement after admission. Recovery must only read.
    res.writeHead(200,{'Content-Type':'application/json'});
    res.end('{');
    return json(null);
   }
   // The original admission is not yet visible on the first read.
   if(commands.length===2)return {...json({error:'Not found'}),status:404};
   return new Promise(resolve=>{
    res.once('close',()=>resolve(json(null)));
    reads.emit('read',{body,accept:req.headers.accept,progress:data=>sendProgress(data,{}),
     disconnect:()=>res.destroy(),done:data=>resolve(json(data))});
   });
  },{method:req.method,headers:req.headers,body},res);
 });
}};
async function observe(from,action){
 const [[reader]]=await Promise.all([once(reads,'read',{signal:AbortSignal.timeout(30000)}),action()]);
 assert.match(reader.accept,/text\/event-stream/);
 const {id,digest,courseId,ownerId}=task;
 assert.deepEqual(reader.body,{action:'course-ai-studio-batch',op:'read',from,id,digest,courseId,ownerId});
 return reader;
}

const vite=await createServer({plugins:[gateway],cacheDir:'node_modules/.vite-studio-progress',
 logLevel:'error',server:{host:'127.0.0.1',port:0,hmr:false}});
let browser;
try{
 await vite.listen();
 const origin=new URL(vite.resolvedUrls.local[0]).origin;
 browser=await chromium.launch();
 const page=await browser.newPage({viewport:{width:1440,height:900}});
 page.setDefaultNavigationTimeout(120000);
 page.on('pageerror',e=>errors.push(e.message));
 await page.route(url=>url.origin!==origin,route=>route.abort());
 await page.addInitScript(({seed,key,session})=>{
  if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify(seed));
  sessionStorage.setItem(session,'S001');
 },{seed,key:STORE_KEY,session:SESSION_KEY});
 const stored=n=>waitForStored(page,s=>s.tokenUsage.length===n);
 const open=()=>page.getByRole('button',{name:'Studio 创作',exact:true}).click();
 await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('AI学习工作台'));
 await open();
 await page.getByRole('button',{name:'记忆闪卡',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'生成学习资源'});
 await dialog.getByRole('spinbutton',{name:'闪卡数量',exact:true}).fill('3');
 const first=await observe(0,()=>dialog.getByRole('button',{name:'生成',exact:true}).click());
 const row=page.locator('.studio-task-row').filter({hasText:'记忆闪卡'}).first();
 record('started',1);record('dispatched',1);first.progress(view(0));
 const progress=row.getByRole('progressbar',{name:'生成进度'});
 await progress.waitFor();
 assert.equal(await progress.getAttribute('max'),'3');
 await row.locator('summary').click();
 await row.locator('[data-event="dispatched"]').filter({hasText:'1/3'}).waitFor();
 save();
 const paid=view(0);
 first.progress(paid);
 await row.getByText(/已生成 1\/3/).waitFor();
 // Replay a paid frame and require a later event on the same connection.
 first.progress(paid);
 record('dispatched',2);first.progress(view(1));
 await row.locator('[data-event="dispatched"]').filter({hasText:'2/3'}).waitFor();
 assert.equal((await stored(1)).personal.S001.points,99.8);
 assert.equal(await progress.getAttribute('value'),'1');
 const second=await observe(1,first.disconnect);
 save();second.progress(view(1));
 await row.getByText(/已生成 2\/3/).waitFor();
 assert.equal((await stored(2)).personal.S001.points,99.6);
 const third=await observe(2,()=>page.reload());
 await open();
 await row.getByText(/已生成 2\/3/).waitFor();
 assert.equal(await progress.getAttribute('value'),'2');
 record('dispatched',3);third.progress(view(2));
 await row.locator('summary').click();
 await row.locator('[data-event="dispatched"]').filter({hasText:'3/3'}).waitFor();
 // As observed with OpenAI, the final receipt may arrive before completion.
 save();third.progress(view(2));
 await row.getByText(/已生成 3\/3/).waitFor();
 assert.equal((await stored(3)).personal.S001.points,99.4);
 record('completed',3);third.done(view(3,'completed'));
 await row.getByRole('button',{name:'查看',exact:true}).waitFor();
 await row.getByText(/· 已完成$/).waitFor();
 assert.equal(await progress.count(),0);
 const data=await waitForStored(page,s=>s.personal.S001.learningArtifacts.some(a=>a.taskId===task.id));
 const student=data.personal.S001;
 const artifacts=student.learningArtifacts.filter(a=>a.taskId===task.id);
 assert.equal(artifacts.length,1);
 assert.deepEqual(artifacts[0].studio.cards.map(c=>c.heading),titles);
 assert.equal(student.points,99.4);
 assert.deepEqual(data.tokenUsage.map(u=>u.id).sort(),[1,2,3].map(n=>'studio:S001:'+task.id+'-step-'+n));
 assert.deepEqual(commands.map(c=>[c.op,c.from]),[['submit',0],['read',0],['read',0],['read',1],['read',2]]);
 assert.deepEqual(errors,[]);
 console.log('Studio progress streamed across a replayed receipt, a disconnect and a page reload with one debit per item.');
}finally{await browser?.close();await vite.close()}
