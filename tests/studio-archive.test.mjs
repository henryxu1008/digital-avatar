import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {teachingTestServer} from './teaching-test-server.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {contend} from './teaching-postgres.mjs';

test('browser, manual and review archives are scoped, versioned and independent of generation',async t=>{
 const {request,courseId,pool,restart}=await teachingTestServer(t,{browser:false});
 const path='/courses/'+courseId+'/studio';
 const call=(route='',options={},sub='S001')=>request(sub,path+route,options);
 async function check(status,...args){
  const result=await call(...args);
  assert.equal(result.status,status,JSON.stringify(result.data));
  return result.data;
 }
 const source={kind:'browser',sourceId:'old-artifact-324',title:'离线自测',template:'课堂自测 v1',
  materials:['第一章.pdf'],body:'训练误差与验证误差',citations:[{title:'第一章.pdf',location:'1',quote:'模型评估'}]};
 const key=randomUUID(),first=await check(200,'',{body:source,key});
 const id=first.workId,url='/entry/work/'+id;
 await restart();
 assert.deepEqual(await check(200,'/receipts/'+key),first);
 assert.deepEqual(await check(200,'',{body:source,key}),first);
 assert.equal((await check(200,'',{body:source})).workId,id);
 await check(409,'',{body:{...source,title:'重写'},key});
 await check(409,'',{body:{...source,title:'重写'}});
 await check(404,url,{},'S002');
 await check(404,'/receipts/'+key,{},'S002');
 const edit={kind:'manual',title:'修订',template:'第二版',body:'归纳',expectedRevision:1,workId:id};
 const attempts=[0,1].map(i=>({key:randomUUID(),body:{...edit,body:'修订'+i}}));
 const race=await contend(pool,'LOCK TABLE teaching.studio_editions IN SHARE MODE',
  attempts.map(cmd=>()=>call('',cmd)));
 assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
 const win=race.findIndex(r=>r.status===200);
 assert.equal((await check(200,url)).body,attempts[win].body.body);
 assert.equal((await check(200,url+'?revision=1')).body,source.body);
 assert.deepEqual((await check(200,url)).citations,source.citations);
 assert.deepEqual(await check(200,'',attempts[win]),race[win].data);
 await check(404,'/receipts/'+attempts[1-win].key);
 const review={kind:'review',workId:id,revision:2,status:'复习中',expectedRevision:0};
 const command={body:review,key:randomUUID()};
 const saved=await check(200,'',command);
 assert.deepEqual(await check(200,'',command),saved);
 await check(409,'',{body:{...review,status:'已掌握'}});
 await check(200,'',{body:{...review,status:'已掌握',expectedRevision:1}});
 assert.equal((await check(200,url)).status,'已掌握');
 assert.equal((await check(200,url+'?revision=1')).status,undefined);
 assert.equal((await check(200,'?tab=work')).items.length,1);
 assert.equal((await check(200,'?tab=batch')).items.length,0);
 assert.equal((await pool.query('SELECT * FROM teaching.studio_provider_calls')).rowCount,0);
 const roster=teachingSnapshot(2);
 roster.courses[0].materials=[];
 roster.courses[0].questions=[];
 await replaceRoster(pool,roster);
 await check(404,url);
 await check(404,'/receipts/'+key);
 await check(404,'',attempts[win]);
 assert.equal((await check(200,'?tab=work')).items.length,0);
});
