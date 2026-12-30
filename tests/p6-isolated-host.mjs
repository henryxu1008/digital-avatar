import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {GenericContainer,Wait} from 'testcontainers';

// The desktop Docker daemon provides separate Linux network and mount
// namespaces. Only code and dependencies are shared, mounted read-only.
// The only network adapter maps the disposable loopback Redis HTTP port
// to the Docker host. No live host credentials or SQLite state are mounted.
const entry=`
import {once} from 'node:events';
import {createProductionServer} from './server/production.mjs';
const env=JSON.parse(process.env.P6_WEB);
const send=globalThis.fetch;
globalThis.fetch=(input,options)=>{
 const url=new URL(input);
 if(url.origin!==env.SKILL_REDIS_URL)throw Error('External traffic disabled');
 url.hostname='host.docker.internal';
 return send(url,{...options,redirect:'error'});
};
const web=createProductionServer({env});
web.listen(4310,'0.0.0.0');
await once(web,'listening');
console.log('P6_WEB_READY');
process.once('SIGTERM',async()=>{
 web.close();
 await web.teachingClosed;
 process.exit(0);
});
`;

export async function isolatedWeb(t,node,{env}){
 assert.equal(env.PLATFORM_SHARED_STATE,'postgres');
 assert.equal(env.TEACHING_CONVERSATION_MODE,'external');
 const db=new URL(env.TEACHING_DATABASE_URL);
 assert.match(db.hostname,/^(?:localhost|127\.0\.0\.1)$/);
 assert.equal(db.pathname,'/teaching_test');
 assert.match(env.SKILL_REDIS_URL,/^http:\/\/127\.0\.0\.1:\d+$/);
 db.hostname='host.docker.internal';
 const mounts=['server','src','shared','api','deploy','package.json','node_modules'].map(name=>({
  source:fileURLToPath(new URL('../'+name,import.meta.url)),target:'/app/'+name,mode:'ro'
 }));
 const container=await new GenericContainer('node:22-bookworm')
  .withBindMounts(mounts).withWorkingDir('/app').withExposedPorts(4310)
  .withEnvironment({P6_WEB:JSON.stringify({...env,TEACHING_DATABASE_URL:db.href})})
  .withCopyContentToContainer([{content:entry,target:'/app/p6.mjs'}])
  .withCommand(['node','--experimental-strip-types','p6.mjs'])
  .withStartupTimeout(180000).withWaitStrategy(Wait.forLogMessage('P6_WEB_READY')).start();
 let stopped;
 const stop=()=>stopped??=container.stop({timeout:15000});
 t.after(stop);
 assert.ok(['127.0.0.1','localhost'].includes(container.getHost()));
 console.log('P6_HOST '+node+' '+container.getId().slice(0,12));
 return {node,port:container.getMappedPort(4310),stop};
}
