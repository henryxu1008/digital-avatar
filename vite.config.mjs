import {uiLanguagePlugin} from './ui-language-plugin.mjs';
import {handleGrsai} from './server/grsai-proxy.mjs';

const grsaiDev={name:'grsai-dev-api',configureServer(server){
 server.middlewares.use('/api/grsai',async(req,res)=>{
  try{
   const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>65536){res.writeHead(413);res.end();return}chunks.push(chunk)}
   const url='http://'+(req.headers.host||'localhost')+'/api/grsai';
   const headers=new Headers();for(const [k,v] of Object.entries(req.headers))if(typeof v==='string')headers.set(k,v);
   const response=await handleGrsai(new Request(url,{method:req.method,headers,...(!['GET','HEAD','OPTIONS'].includes(req.method)?{body:Buffer.concat(chunks)}:{})}));
   res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
  }catch{res.writeHead(500);res.end()}
 });
}};

// Keep the first browser navigation stable by prebundling React's JSX runtimes.
const executionTarget=process.env.SKILL_EXECUTION_URL;
const executionProxy=executionTarget?{'/api/learning-execution':{target:executionTarget,changeOrigin:false}}:undefined;
export default {
  plugins: [uiLanguagePlugin(),grsaiDev],
  worker: {format:'es'},
  server: {proxy:executionProxy},
  preview: {proxy:executionProxy},
  // Keep unrelated PostCSS configuration in parent directories out of this project.
  css: {postcss: {plugins: []}},
  optimizeDeps: {
    include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime','quickjs-emscripten-core','@jitl/quickjs-singlefile-browser-release-sync']
  }
};
