import {createServer} from 'vite';

// Each suite gets its own dependency cache. Load the same async entry points
// used on a full page refresh before timing any interactions.
export async function startDemoServer(name){
 const server=await createServer({cacheDir:'node_modules/.vite-'+name,logLevel:'error',
  server:{host:'127.0.0.1',port:0,hmr:false}});
 try{
  await server.listen();
  await server.warmupRequest('/src/bootstrap.tsx');
  await server.warmupRequest('/src/main.tsx');
  await server.waitForRequestsIdle();
  return {origin:new URL(server.resolvedUrls.local[0]).origin,close:()=>server.close()};
 }catch(error){
  await server.close();
  throw error;
 }
}

// The load event can precede both the main import and the first IndexedDB
// transaction. Seed once, before boot, and time the UI only after it mounts.
// Keep the suite's original timeouts for every subsequent interaction.
export async function openDemoPage(page,url,ready,seed){
 page.on('requestfailed',r=>{
  if(r.resourceType()==='script')console.error('Module failed',new URL(r.url()).pathname,r.failure()?.errorText);
 });
 page.on('pageerror',e=>console.error(e.message));
 if(seed)await page.addInitScript(({key,store})=>{
  if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify(store));
 },seed);
 await page.goto(url,{waitUntil:'domcontentloaded',timeout:60000});
 await ready.waitFor({timeout:60000});
}

// Complete the previous actor's writes before replacing a demo session.
// One full navigation is enough to load the next actor's scoped records.
export async function switchDemoUser(page,key,actor,url){
 await page.evaluate(async({actor,key})=>{
  await (await import('/src/local-persistence.ts')).flushLearningWrites();
  sessionStorage.setItem(key,actor);
 },{actor,key});
 await page.goto(url,{waitUntil:'domcontentloaded'});
}
