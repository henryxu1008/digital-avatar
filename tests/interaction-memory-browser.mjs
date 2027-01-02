import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash,randomUUID} from 'node:crypto';
import {teachingTestServer,experimentSnapshot} from './teaching-test-server.mjs';
import {executeLibrary} from '../server/teaching/library-graph.ts';
import {executeResource} from '../server/teaching/resource-write.ts';
import {beginResourceFile,completeResourceFile,putResourcePart} from '../server/teaching/resource-uploads.ts';
import {freeBrowser} from './student-free-conversation-browser-fixture.mjs';
import {replaceRoster} from '../server/teaching/roster.ts';
import {createSchoolSession} from '../server/teaching/school-sessions.ts';
import {executeAvatar} from '../server/teaching/avatars.ts';
import {writeRoom} from '../server/teaching/conversations.ts';
import {runNextConversation} from '../server/teaching/conversation-tasks.ts';
import {openMemory} from '../server/memory-service.mjs';

// Companion to interaction-memory-school.test: that suite exercises the real cookie
// gateway. Here the complete page uses independent school sessions on the same
// disposable PostgreSQL database; model answers are controlled local fixtures.
test('school memory page: consent, a settled private avatar turn, two devices, revoke and no replay',{timeout:180000},async t=>{
 const api=await teachingTestServer(t,{browser:false}),roster=experimentSnapshot(2);
 for(const account of roster.accounts)if(account.id==='S001'||account.id==='S002')Object.assign(account,{oidcSubject:account.id,oidcPermissions:['memory:use']});
 await replaceRoster(api.pool,roster);
 const {SKILL_SESSION_ISSUER:iss,SKILL_SESSION_AUDIENCE:aud}=api.env;
 const sign=sub=>createSchoolSession(api.pool,iss,sub,900);
 const first=await sign('S001'),second=await sign('S001'),peer=await sign('S002');
 const memory=openMemory(undefined,iss,aud,api.pool);t.after(()=>memory.close());
 const noInference=async()=>{throw Error('Unexpected memory inference')};
 const device=session=>freeBrowser(t,{api,sub:session.actor.sub,mem:(who,op,body)=>{
  assert.equal(who,session.actor.sub);return memory(session.actor,body,noInference,true);
 }});
 const a=await device(first),b=await device(second),p=await device(peer);
 const open=(d,session,width)=>d.openPage(session.actor.sub,'学生端/记忆管理',width);
 const desktop=await open(a,first,1400),toggle=page=>page.getByRole('switch',{name:'保存本人分身互动记忆'});
 await toggle(desktop).click();await desktop.getByRole('switch',{checked:true}).waitFor();
 const {avatarId}=await executeAvatar(api.pool,first.actor,randomUUID(),{kind:'create',body:{name:'物理助手',identity:'学科助手',intro:'',style:'',values:'',boundaries:'',expectedRevision:0}});
 const {conversationId:id}=await writeRoom(api.pool,first.actor,randomUUID(),{kind:'create',body:{title:'物理复习',participants:[]}});
 await writeRoom(api.pool,first.actor,randomUUID(),{kind:'send',id,body:{text:'怎样开始分析物理情境？',expectedRevision:1,generate:{modelId:91,revision:1,selection:{avatar:{avatarId,avatarRevision:1,mountRevision:0}}}}},undefined,true);
 let calls=0;
 await runNextConversation(api.pool,{issuer:iss,interactionRealm:JSON.stringify([iss,aud]),allowed:async()=>true,enabled:true,gateway:{
  async invoke(_a,_r,{begin,verify}){calls++;const digest='c'.repeat(64);await begin(digest);await verify();return {digest,points:0.01,text:JSON.stringify({answer:'先绘制受力图。',citations:[]})}},async ack(){}
 }});
 const mobile=await open(b,second,390);
 const row=mobile.locator('article.interaction-memory-row');await row.getByText('查看来源会话').click();await row.locator('.interaction-memory-sources').getByText('先绘制受力图。',{exact:false}).waitFor();
 await row.getByRole('button',{name:'编辑'}).click();await mobile.getByLabel('记忆内容').fill('我需要先画图再列式。');await mobile.getByRole('button',{name:'保存',exact:true}).click();
 await desktop.reload();await desktop.getByText('查看互动记忆').click();await desktop.getByText('我需要先画图再列式。',{exact:true}).waitFor();
 const peerPage=await open(p,peer,390);await peerPage.getByText('还没有符合当前授权的互动记忆。').waitFor();assert.equal(await peerPage.locator('article.interaction-memory-row').count(),0);
 const rt=api.pool,admin={iss,sub:'A001',role:'管理端',permissions:['knowledge:manage'],courseIds:[]};
 const original='光合作用通过叶绿素吸收光能产生有机物。',bytes=Buffer.from(original),sha=createHash('sha256').update(bytes).digest('hex');
 const {libraryId}=await executeLibrary(rt,admin,randomUUID(),{kind:'create',body:{scope:'official',name:'原文库',intro:'',enabled:true,visibility:'public',entries:[],entities:[],relations:[],expectedRevision:0}});
 const {fileId}=await beginResourceFile(rt,admin,randomUUID(),{name:'原文.txt',size:bytes.length,purpose:'knowledge',sha256:sha});
 await putResourcePart(rt,admin,fileId,0,sha,bytes);await completeResourceFile(rt,admin,fileId);
 const {resourceId,revision}=await executeResource(rt,admin,randomUUID(),{kind:'resource',body:{kind:'knowledge',title:'生物教材',text:'',fileId,indexed:true,published:true,library:{libraryId,revision:1},links:[],expectedRevision:0}});
 const mount=(n,links)=>executeResource(rt,first.actor,randomUUID(),{kind:'mount',avatarId,body:{avatarRevision:1,expectedRevision:n,links}});
 await mount(0,[{resourceId,revision}]);
 const {conversationId:sourceRoom}=await writeRoom(rt,first.actor,randomUUID(),{kind:'create',body:{title:'知识分身',participants:[]}});
 await writeRoom(rt,first.actor,randomUUID(),{kind:'send',id:sourceRoom,body:{text:'光合作用是什么？',expectedRevision:1,generate:{modelId:91,revision:1,selection:{avatar:{avatarId,avatarRevision:1,mountRevision:1},knowledgeOnly:true}}}},undefined,true);
 await runNextConversation(rt,{issuer:iss,interactionRealm:JSON.stringify([iss,aud]),allowed:async()=>true,enabled:true,gateway:{
  async invoke(_a,r,{begin,verify}){calls++;assert.deepEqual(JSON.parse(r.input).sources.map(x=>x.text),[original]);const digest='a'.repeat(64);await begin(digest);await verify();return {digest,points:0.01,text:JSON.stringify({answer:original,basis:'materials',insufficient:false,citations:['D1']})}},async ack(){}
 }});
 await mobile.reload();
 const pointer=mobile.locator('article.interaction-memory-row').filter({has:mobile.getByRole('button',{name:'打开原会话',includeHidden:true})});
 await pointer.getByText('查看来源会话').click();assert.equal(await pointer.getByRole('button',{name:'编辑'}).count(),0);
 assert.equal(await pointer.getByText(original,{exact:false}).count(),0);
 await pointer.getByRole('button',{name:'打开原会话'}).click();await pointer.locator('.interaction-memory-sources').getByText(original,{exact:false}).waitFor();
 await pointer.getByText('查看来源会话').click();await pointer.locator('.interaction-memory-sources').getByText(original,{exact:false}).waitFor({state:'detached'});
 await mount(1,[]);await pointer.getByText('查看来源会话').click();await pointer.getByRole('button',{name:'打开原会话'}).click();
 await mobile.getByText('当前已无法查看这条来源。').waitFor();assert.equal(await mobile.getByText(original,{exact:false}).count(),0);
 await toggle(desktop).click();await desktop.getByRole('switch',{checked:false}).waitFor();
 await mobile.reload();await mobile.getByText('还没有符合当前授权的互动记忆。').waitFor();
 assert.equal(await mobile.locator('article.interaction-memory-row').count(),0);assert.equal(calls,2);
 assert.deepEqual([...a.state.failures,...b.state.failures,...p.state.failures],[]);
});
