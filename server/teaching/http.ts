import {getRequestListener} from '@hono/node-server';
import {Pool} from 'pg';
import {createTeachingApp} from './api.ts';
import {courseChat} from './course-chat.ts';
import {fail,type Actor} from './context.ts';

type Verify=(request:{headers:Record<string,string>})=>Actor;
export function teachingHttp(connectionString:string,origin:string,verify:Verify){
 const pool=new Pool({connectionString,max:10,connectionTimeoutMillis:5000,statement_timeout:15000});
 pool.on('error',()=>console.error('Teaching database connection lost'));
 const app=createTeachingApp(pool,request=>{
  try{return verify({headers:Object.fromEntries(request.headers)})}
  catch{fail(401,'请先登录校园账户。')}
 },origin);
 return {
  handle:getRequestListener(app.fetch,{overrideGlobalObjects:false}),
  chat:(issuer:string,redis:Parameters<typeof courseChat>[2])=>courseChat(pool,issuer,redis),
  close:()=>pool.end(),
 };
}
