import {once} from 'node:events';

// Keep the runner protocol out of suite arguments (some accept input files).
// Nested forks inherit the environment, but only direct children use our IPC.
export const browserChildEnv=()=>({...process.env,DA_BROWSER_RUNNER_PID:String(process.pid)});
const directChild=()=>process.env.DA_BROWSER_RUNNER_PID===String(process.ppid);
// Accept old shard invocations without treating the marker as a fixture path.
// Only a current direct child may send Testcontainers IPC to its parent.
const legacyFlag='--browser-shard';
export const isBrowserShard=()=>directChild()||process.argv.slice(2).includes(legacyFlag);
export const browserSuiteArgs=()=>process.argv.slice(2).filter(arg=>arg!==legacyFlag);
const request='teaching:prepare-database';

// Testcontainers shares Ryuk across processes. Keep the runner connected until
// the last suite exits, or Docker can remove its network interface during a
// later Chromium navigation. Only a real database fixture requests Docker.
export function keepBrowserReaper(child){
 child.on('message',async message=>{
  if(message!==request)return;
  let ready=false;
  try{
   const {getContainerRuntimeClient,getReaper}=await import('testcontainers');
   await getReaper(await getContainerRuntimeClient());
   ready=true;
  }catch(error){console.error('Browser shard could not start Testcontainers',error)}
  if(child.connected)child.send({type:request,ready});
 });
}

// Start the parent connection first, so even a short-lived child can safely
// stop its own PostgreSQL container. Direct test runs have no shard parent.
export async function prepareBrowserDatabase(){
 if(!process.send||!directChild())return;
 const reply=once(process,'message');
 process.send(request);
 const [message]=await reply;
 if(message?.type!==request||!message.ready)throw Error('Browser shard Testcontainers startup failed');
}
