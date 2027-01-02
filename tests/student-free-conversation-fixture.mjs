import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {teachingTestServer} from './teaching-test-server.mjs';
import {beginResourceFile,putResourcePart,completeResourceFile} from '../server/teaching/resource-uploads.ts';
import {openMemory} from '../server/memory-service.mjs';

export async function freeConversationFixture(t,sub='S001'){
 const api=await teachingTestServer(t,{browser:false});api.env.P3_TEST_MODEL='true';await api.restart();
 const actor=sub=>({iss:api.env.SKILL_SESSION_ISSUER,sub,role:sub.startsWith('T')?'教师端':'学生端',permissions:['memory:use'],courseIds:[api.courseId],exp:Math.floor(Date.now()/1000)+1000});
 const prompt='整理学习方法',edited='先观察，再比较，最后自己总结。';
 const ok=async (path,body,options={})=>{const r=await api.request(sub,path,{body,...options});assert.equal(r.status,200,path+': '+JSON.stringify(r.data));return r.data};
 const textFile=async(text,name='knowledge.txt')=>{
  const bytes=Buffer.from(text),sha256=createHash('sha256').update(bytes).digest('hex');
  const {fileId}=await beginResourceFile(api.pool,actor(sub),randomUUID(),{name,size:bytes.length,sha256,purpose:'knowledge'});
  await putResourcePart(api.pool,actor(sub),fileId,0,sha256,bytes);await completeResourceFile(api.pool,actor(sub),fileId);return fileId;
 };
 const {libraryId}=await ok('/library-graphs',{scope:'personal',name:'实验方法库',intro:'',enabled:true,visibility:'internal',entries:[],entities:[],relations:[],expectedRevision:0});
 const library={libraryId,revision:1},base={kind:'knowledge',title:'课程以外的学习方法',text:'学习方法',published:false,indexed:true,links:[],expectedRevision:0,library,privateMeta:{kind:'knowledge',source:'手工文本',enabled:true}};
 const original=await ok('/resources',{...base,fileId:await textFile(base.text)});
 const avatarFields={name:'我的私人助手',identity:'私人学习伙伴',intro:'',style:'',values:'',boundaries:'',expectedRevision:0};
 const {avatarId}=await ok('/avatars',avatarFields),mountPath='/avatars/'+avatarId+'/resources';
 const firstLink={resourceId:original.resourceId,revision:original.revision};
 await ok(mountPath,{avatarRevision:1,expectedRevision:0,links:[firstLink]});
 const memory=openMemory(undefined,actor(sub).iss,api.env.SKILL_SESSION_AUDIENCE,api.pool);t.after(()=>memory.close());
 const calls=[];let failVector=false;
 const infer=async(_,op)=>{calls.push(op);if(op==='vector'&&failVector){failVector=false;throw Error('确认前连接中断')}return op==='vector'?[0,1]:op==='extract'?'{"content":"","scope":"personal"}':'确认'};
 const node2=openMemory(undefined,actor(sub).iss,api.env.SKILL_SESSION_AUDIENCE,api.pool);t.after(()=>node2.close());
 const mem=(who,op,body={},node=memory)=>node(actor(who),{...body,owner:who,role:actor(who).role,op},infer,true);
 const admin={...actor('admin'),role:'管理端',permissions:['memory:manage','models:manage']},ref=model=>({provider:'OpenAI',model});
 await memory(admin,{owner:'admin',role:admin.role,op:'configure',chat:ref('chat'),extract:ref('extract'),vector:ref('vector'),revision:0},infer,true);calls.length=0;
 const createTurn=async()=>{
  const {conversationId:roomId}=await ok('/conversations',{title:prompt,participants:[]});
  const ack=await ok('/conversations/'+roomId+'/messages',{text:prompt,expectedRevision:1,generate:{modelId:91,revision:1,selection:{}}});
  for(let i=0;i<100;i++){const data=await ok('/conversations/'+roomId);if(data.messages.at(-1)?.role==='assistant'){
   const last=data.messages.at(-1);return {source:{roomId,seq:last.seq,avatarId},ack,answer:last.text};}await delay(100)}
  assert.fail('No completed original reply');
 };
 return {api,sub,actor,ok,textFile,base,prompt,edited,firstLink,mountPath,avatarId,avatarFields,library,mem,memory,node2,calls,failNext:()=>{failVector=true},createTurn};
}
