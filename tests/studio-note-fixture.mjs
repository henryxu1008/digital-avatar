import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {strToU8,zipSync} from 'fflate';
import {reviewFixture} from './studio-review-fixture.mjs';
import {beginResourceFile,putResourcePart,completeResourceFile} from '../server/teaching/resource-uploads.ts';
import {cardDeckOutput,studioPlanInput} from '../shared/studio-batch.mjs';

const hash=s=>createHash('sha256').update(s).digest('hex');
export const noteCourse='Studio 笔记验收课程',noteMaterial='Studio 原件.docx';
export const noteText='独立测试集用于评估泛化能力，训练集用于模型拟合。';
const source={id:'D1',material:noteMaterial,section:'片段1',text:noteText};
const cards=[['独立测试集','用于评估泛化能力'],['训练集','用于模型拟合'],['泛化能力','在独立数据上核验表现'],['数据用途','区分拟合与评估']];
const raw=JSON.stringify({cards:cards.map(([heading,text])=>({heading,text,source:'D1',evidence:noteText}))});
export const savedNoteTitle=noteCourse+' · 学习笔记';
export const savedNoteText=cards.map(([heading,text])=>heading+'\n'+text+'\n来源：'+noteMaterial+' · '+source.section).join('\n\n');

export async function studioNoteFixture(t){
 let calls=0;
 const f=await reviewFixture(t,{credential:'fixture-only',course:noteCourse,
  sources:[{...source,material:'目录资料'}],
  fetcher:async url=>{
   assert.equal(url,'https://api.openai.com/v1/chat/completions');
   calls++;
   return Response.json({model:'gpt-5.4-mini-2026-03-17',service_tier:'default',
    choices:[{message:{content:raw},finish_reason:'stop'}],
    usage:{prompt_tokens:1000,completion_tokens:500,prompt_tokens_details:{cached_tokens:0}}});
  }});
 // reviewFixture's legacy test configuration is not a school-published
 // model. Seed only its synthetic managed catalogue; the actual gateway
 // and its real PostgreSQL provider/wallet receipts remain in use.
 const issuer=hash(f.issuer),slot='course-ai:config:9',config=JSON.parse(await f.redis(['GET',slot]));
 await f.redis(['SET',slot,JSON.stringify({...config,managedIssuer:issuer})]);
 await f.redis(['SET','platform-models:v1:'+issuer,JSON.stringify({ids:[9]})]);
 const actor={iss:f.issuer,sub:'T001',role:'教师端',courseIds:[f.courseId]};
 const bytes=Buffer.from(zipSync({'word/document.xml':strToU8('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>'+noteText+'</w:t></w:r></w:p></w:body></w:document>')}));
 const sha256=hash(bytes);
 const {fileId}=await beginResourceFile(f.pool,actor,randomUUID(),{name:noteMaterial,purpose:'knowledge',size:bytes.length,sha256});
 await putResourcePart(f.pool,actor,fileId,0,sha256,bytes);
 await completeResourceFile(f.pool,actor,fileId);
 const edition='teacher-'+randomUUID(),content={kind:'material',name:noteMaterial,fileId,text:noteText,book:'课程讲义',chapter:'第一章'};
 const publish=async(expected,remove=false)=>{
  const me=await f.teachingRequest('T001','/me?workspace=upstream');
  assert.equal(me.status,200);
  const targets=me.data.courses.filter(c=>c.id===f.courseId).map(({id,rosterVersion,bankVersion})=>({courseId:id,rosterVersion,bankVersion}));
  const result=await f.teachingRequest('T001','/courses/'+f.courseId+'/editions',{body:{id:edition,expected,remove,targets,content}});
  assert.equal(result.status,200,JSON.stringify(result.data));
 };
 await publish(0);
 const plan=f.plan({kind:'知识卡片与学习笔记',count:1,deckMode:'课后复习',sources:[source],
  sourceRefs:[{material:noteMaterial,edition,revision:1,fileId}]});
 const digest=hash(studioPlanInput(plan)),body={courseId:f.courseId,taskId:plan.id,digest};
 const completed=await f.run(plan);
 assert.equal(completed.state,'completed',JSON.stringify(completed));
 const record=await f.request(plan,'restore');
 assert.deepEqual(record.artifact.output,cardDeckOutput(plan,raw));
 assert.equal(calls,1);
 const batchKey=hash(JSON.stringify([f.issuer,'S001','学生端',plan.id]));
 assert.equal((await f.pool.query("SELECT FROM teaching.ai_settlements WHERE iss=$1 AND request_key=$2 AND state='confirmed'",[f.issuer,batchKey])).rowCount,1);
 return {...f,plan,record,body,fileId,edition,batchKey,publish,calls:()=>calls};
}
