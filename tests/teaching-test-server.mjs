import {fork} from 'node:child_process';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {teachingTestClient} from './teaching-test-client.mjs';
import {teachingDatabase} from './teaching-postgres.mjs';
import {seedTeaching,teachingSnapshot} from './teaching-fixture.ts';
import {migrate} from '../server/teaching/db.ts';
import {replaceRoster} from '../server/teaching/roster.ts';

const issuer='https://school.test',audience='teaching-test';
// A cold Vite build can take longer than a workflow action, especially
// with multiple isolated workspaces. Wait for the first authorized read,
// keeping each suite's regular interaction timeout intact.
export async function openClassroom(page,origin){
 page.setDefaultNavigationTimeout(60000);
 await page.goto(origin+'/?teaching=remote',{waitUntil:'domcontentloaded'});
 await page.getByRole('heading',{name:'作业列表',exact:true}).waitFor({timeout:30000});
}

// The ordinary teaching fixture has no platform reviewer. Opt into this
// account only in suites that exercise the experiment workflow.
export function experimentSnapshot(revision=1){
 const snapshot=teachingSnapshot(revision);
 snapshot.accounts.push({id:'A001',name:'实验管理员',enabled:true,role:'管理端'});
 return snapshot;
}
async function seedExperiments(pool){
 const snapshot=experimentSnapshot();
 const ids=await replaceRoster(pool,snapshot);
 return {courseId:ids.get(snapshot.courses[0].externalId),otherCourseId:ids.get(snapshot.courses[1].externalId)};
}
export async function teachingTestServer(t,{browser=true,port:browserPort=4918,experiments=false}={}){
 let child,vite,port=0;
 const stop=async()=>{
  if(child?.exitCode===null&&child.signalCode===null){
   const exited=once(child,'exit');
   child.kill();
   await exited;
  }
 };
 t.after(async()=>{await vite?.close();await stop()});
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 const {courseId,otherCourseId}=await (experiments?seedExperiments(pool):seedTeaching(pool));
 const secret=randomUUID();
 const browserOrigin='http://127.0.0.1:'+browserPort;
 const appOrigin=browser?browserOrigin:'https://school.test';
 const env={PLATFORM_ORIGIN:appOrigin,TEACHING_DATABASE_URL:connectionString,
  SKILL_SESSION_ISSUER:issuer,SKILL_SESSION_AUDIENCE:audience,SKILL_SESSION_SECRET:secret};
 const built=browser&&process.argv.includes('--production');
 if(built)port=browserPort;
 async function start(){
  child=fork(new URL('./teaching-http-child.mjs',import.meta.url),[],{execArgv:['--experimental-strip-types']});
  const ready=new Promise((resolve,reject)=>{
   child.once('message',resolve);
   child.once('error',reject);
   child.once('exit',code=>reject(Error('Teaching server exited '+code)));
  });
  child.send({port,env});
  port=await ready;
 }
 await start();
 const serverOrigin='http://127.0.0.1:'+port;
 if(browser&&!built){
  const {createServer}=await import('vite');
  vite=await createServer({cacheDir:'node_modules/.vite-remote-teaching-'+browserPort,logLevel:'error',
   server:{host:'127.0.0.1',port:browserPort,strictPort:true,hmr:false,proxy:{'/api/teaching':serverOrigin}}});
  await vite.listen();
 }
 const origin=browser?browserOrigin:serverOrigin;
 const {login,requestFor,authorization}=teachingTestClient({courseId,otherCourseId,origin,env,experiments});
 async function restart(){await stop();await start()}
 return {origin,login,request:requestFor(port,appOrigin,issuer),requestFor,restart,pool,courseId,otherCourseId,env,authorization};
}
