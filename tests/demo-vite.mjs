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
