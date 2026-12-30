import {body as readBody} from './server/http-body.mjs';
import {serveSkillGateway} from './server/chat-stream.mjs';
import {buildProfile} from './server/build-profile.mjs';
import {uiLanguagePlugin} from './ui-language-plugin.mjs';
import {handleGrsai} from './server/grsai-proxy.mjs';
import {createSkillGateway,parseSkillGatewayBody} from './server/skill-gateway.mjs';

const managedSkillsDev={name:'managed-skills-dev-api',configureServer(server){
 // The browser demo runs on the local Vite origin, while production keeps
 // its explicitly configured origin allowlist.
 const handle=createSkillGateway({env:{...process.env,SKILL_ALLOWED_ORIGIN:process.env.SKILL_ALLOWED_ORIGIN||'http://127.0.0.1:5175'}});
 server.httpServer?.once('close',()=>handle.close().catch(()=>console.error('Skill gateway shutdown failed')));
 server.middlewares.use('/api/skill-gateway',async(req,res)=>{
  try{
   const body=parseSkillGatewayBody(await readBody(req,'/api/skill-gateway'));
   return await serveSkillGateway(handle,{method:req.method,headers:req.headers,body},res);
  }catch(e){res.writeHead(e.status||500);res.end()}
 });
}};

const grsaiDev={name:'grsai-dev-api',configureServer(server){
 server.middlewares.use('/api/grsai',async(req,res)=>{
  try{
   const raw=await readBody(req,'/api/grsai');
   const url='http://'+(req.headers.host||'localhost')+'/api/grsai';
   const headers=new Headers();for(const [k,v] of Object.entries(req.headers))if(typeof v==='string')headers.set(k,v);
   const response=await handleGrsai(new Request(url,{method:req.method,headers,...(!['GET','HEAD','OPTIONS'].includes(req.method)?{body:raw}:{})}));
   res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
  }catch(e){res.writeHead(e.status||500);res.end()}
 });
}};

const executionTarget=process.env.SKILL_EXECUTION_URL;
const executionProxy=executionTarget?{'/api/learning-execution':{target:executionTarget,changeOrigin:false}}:undefined;

// A relative Vite build is also used by the root-mounted local preview.
// Resolve its chunks against / even when the first request is a nested URL.
// Explicit subpath builds already have fully qualified asset paths.
const historyBase={
 name:'history-entry-base',
 apply:(config,env)=>env.command==='build'&&['','./'].includes(config.base),
 transformIndexHtml(){
  return [{tag:'base',attrs:{href:'/'},injectTo:'head-prepend'}];
 }
};

// Keep the first browser navigation stable by prebundling React's JSX runtimes.
export default {
  ...(process.env.MEMORY_DB?{define:{'import.meta.env.VITE_MEMORY_SERVICE':JSON.stringify('true')}}:{}),
  plugins: [uiLanguagePlugin(),grsaiDev,managedSkillsDev,historyBase,buildProfile()],
  resolve: {dedupe:['react','react-dom']},
  server: {
    // Preserve Vite's default exclusions and keep retired HTML and modules off the dev server.
    fs: {deny: ['.env','.env.*','*.{crt,pem}','**/.git/**','**/archive/pre-upstream-pages/**']},
    proxy:executionProxy,...(process.argv.some(arg=>arg.replaceAll('\\','/').endsWith('/voice-demo.mjs'))?{hmr:false}:{})},
  preview: {proxy:executionProxy},
  worker: {format:'es'},
  ...(process.env.VITE_CACHE_DIR?{cacheDir:process.env.VITE_CACHE_DIR}:{}),
  // Keep unrelated PostCSS configuration in parent directories out of this project.
  css: {postcss: {plugins: []}},
  optimizeDeps: {
    // Saved Studio previews under local-data can reference old build hashes.
    // Only the app's HTML entry should drive dependency discovery.
    entries: ['index.html'],
    include: ['history', 'react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime','lucide-react','quickjs-emscripten-core','@jitl/quickjs-singlefile-browser-release-sync']
  }
};
