import {browserSuiteArgs,isBrowserShard} from './browser-reaper.mjs';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {createOutlineSampler} from '../src/studio-outline-sources.ts';
import {studioBrowserCache} from './studio-browser-cache.mjs';

const [supplied]=browserSuiteArgs();
const fixture=supplied??'local-data/studio-semantic-books/paired.json';
const textbook='local-data/studio-books/learning.json';
const files=['transformers.min.js','ort-wasm-simd-threaded.jsep.mjs','ort-wasm-simd-threaded.jsep.wasm',
 'model/config.json','model/tokenizer_config.json','model/tokenizer.json','model/onnx/model_quantized.onnx'];
const ready=!isBrowserShard()&&files.every(f=>existsSync('public/studio-vectors/'+f));
async function course(path){
 const {sources}=JSON.parse(await readFile(path,'utf8'));
 const sampler=createOutlineSampler({course:true,semantic:true});
 for(const [name,rows] of Map.groupBy(sources,r=>r.material))
  sampler.add({name,assetId:name,sections:rows.map(({section:label,text})=>({label,text}))});
 return sampler.result().courseIndex.chapters;
}
function verify(rows,part,result){
 assert.ok(result.matches?.length&&result.matches.length<=12);
 const chapters=new Map(rows.map(r=>[r.id,r])),pairs=new Set();
 let prior=1;
 for(const item of result.matches){
  const {from,to,score}=item,src=chapters.get(from),dst=chapters.get(to);
  assert.deepEqual(Object.keys(item).sort(),['from','score','to']);
  assert.ok(from!==to&&src?.part===part&&dst);
  const key=[from,to].sort((a,b)=>a-b).join('-');
  assert.ok(!pairs.has(key));
  pairs.add(key);
  const cross=src.part!==dst.part||src.material!==dst.material;
  assert.ok(Number.isFinite(score)&&score<=prior&&score>=(cross?0.45:0.55));
  prior=score;
 }
 assert.equal(result.progress.at(-1),100);
 assert.ok(result.progress.every((n,i,a)=>n>=0&&n<=100&&(!i||n>=a[i-1])));
 return pairs;
}
const cache=await studioBrowserCache();
const server=await createServer({
 configFile:false,envFile:false,publicDir:ready?'public':false,cacheDir:cache.cacheDir,logLevel:'error',optimizeDeps:{noDiscovery:true},
 server:{host:'127.0.0.1',port:0,hmr:false,ws:false,watch:null,
  headers:{'Content-Security-Policy':"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; worker-src 'self'"}},
 plugins:[{name:'vector-test',configureServer(vite){
  vite.middlewares.use('/vector-test.html',(_,res)=>{
   res.setHeader('Content-Type','text/html');
   res.end('<!doctype html><title>Offline vector regression</title>');
  });
 }}]
});
let browser;
try{
 await server.listen();
 const origin=new URL(server.resolvedUrls.local[0]).origin;
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||(process.platform==='win32'?'msedge':undefined)});
 const context=await browser.newContext({serviceWorkers:'block'});
 const requested=new Set(),foreign=[];
 let blocked='',weights=0;
 await context.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.origin!==origin){foreign.push(url.origin);return route.abort()}
  requested.add(url.pathname);
  if(blocked&&url.pathname.startsWith(blocked))return route.abort();
  if(url.pathname.endsWith('.onnx'))weights++;
  return route.continue();
 });
 const page=await context.newPage();
 page.on('console',message=>{if(!blocked&&message.type()==='error')console.error(message.text())});
 await page.goto(origin+'/vector-test.html');
 const run=(rows,part=1)=>page.evaluate(job=>new Promise((resolve,reject)=>{
  const w=window.vectorWorker??=new Worker('/src/studio-vector-worker.ts',{type:'module'});
  const start=performance.now(),progress=[];
  const stop=()=>{w.terminate();delete window.vectorWorker;clearTimeout(timer)};
  const timer=setTimeout(()=>{stop();reject(Error('Vector worker timeout'))},120000);
  w.onerror=e=>{stop();reject(Error(e.message))};
  w.onmessage=({data})=>{
   if(data.progress!==undefined){progress.push(data.progress);return}
   if(data.error)stop();else clearTimeout(timer);
   resolve({...data,progress,elapsed:Math.round(performance.now()-start)});
  };
  w.postMessage(job);
 }),{rows,part});
 const example={id:1,part:1,material:'教材',section:'回归分析'};
 assert.equal((await run(Array.from({length:1001},(_,i)=>({...example,id:i+1,part:Math.floor(i/12)+1})))).error,true);
 assert.equal((await run(Array.from({length:13},(_,i)=>({...example,id:i+1})))).error,true);
 assert.equal((await run([example,example])).error,true);
 assert.equal((await run([{...example,section:' '}])).error,true);
 assert.equal((await run([example],2)).error,true);
 assert.deepEqual((await run([example])).matches,[]);
 assert.ok(![...requested].some(s=>s.startsWith('/studio-vectors/')));
 blocked='/studio-vectors/';
 assert.equal((await run([example,{...example,id:2}])).error,true);
 if(ready){
  blocked='/studio-vectors/model/';
  assert.equal((await run([example,{...example,id:2}])).error,true);
 }
 blocked='';
 requested.clear();
 if(ready&&(existsSync(fixture)||existsSync(textbook))){
  if(existsSync(fixture)){
   const rows=await course(fixture);
   const result=await run(rows);
   console.log('Paired textbooks',result);
   const pairs=verify(rows,1,result);
   // A relevant nearest neighbour is a suggestion, not proof of a synonym.
   if(!supplied)for(const pair of ['5-12','5-11','4-9','3-7'])assert.ok(pairs.has(pair),pair);
  }
  if(existsSync(textbook)){
   const deep=await course(textbook);
   assert.equal(deep.length,20);
   const later=await run(deep,2);
   console.log('Deep learning, volume 2',later);
   const pairs=verify(deep,2,later);
   assert.ok(pairs.has('6-18'),'Chapter 4.5 and chapter 2.6 both address generalization');
   assert.ok(later.matches.some(({to})=>deep.find(r=>r.id===to).part===1));
  }
  for(const file of files)assert.ok(requested.has('/studio-vectors/'+file),file);
  assert.equal(weights,1);
 }else console.log('Offline vector worker checks passed. No model quality evaluation performed.');
 assert.deepEqual(foreign,[]);
}finally{
 await browser?.close();
 await server.close();
 await cache.close();
}
