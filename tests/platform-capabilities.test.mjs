import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser} from '../src/identity.ts';
import {platformSkills,savePlatformSkill,builtinSkillsFor,platformSkillIssue} from '../src/platform-skills.ts';
import {skillsFor,bindSkill} from '../src/student-skills.ts';
import {saveMcpService,availableMcpTools,saveAvatarMcp,callAuthorizedMcp,discoverMcpTools,validMcpEndpoint,validateMcpInput,mcpResultFailed} from '../src/platform-mcp.ts';

test('platform skills are managed by authorized admins and exposed by role',()=>{
 let s=seedStore();const admin=activeUser(s,'A001'),teacher=activeUser(s,'T001'),student=activeUser(s,'S001');
 const item={...platformSkills(s)[0],name:'教学提纲',roles:['教师端']};
 assert.equal(savePlatformSkill(s,teacher,item),s);
 s=savePlatformSkill(s,admin,item);
 assert.equal(builtinSkillsFor(s,teacher)[0].name,'教学提纲');
 assert.equal(builtinSkillsFor(s,student).some(k=>k.id===item.id),false);
 assert.equal(skillsFor(s,student).some(k=>k.id===item.id),false);
 s=savePlatformSkill(s,admin,{...item,enabled:false});
 assert.equal(builtinSkillsFor(s,teacher)[0].enabled,false);
});

test('role removal clears only that role’s bindings and protects published products',()=>{
 const s=seedStore(),admin=activeUser(s,'A001'),student=activeUser(s,'S001'),teacher=activeUser(s,'T001');
 const skill=platformSkills(s).find(k=>k.id==='builtin-outline');
 s.personal[student.id].skillBindings={[skill.id]:[101]};
 s.personal[teacher.id].skillBindings={[skill.id]:[999]};
 const updated={...skill,roles:['教师端']};
 s.personal[student.id].trainingProducts=[{id:'test',skillId:skill.id,status:'已发布'}];
 assert.match(platformSkillIssue(s,updated),/已发布/);
 assert.equal(savePlatformSkill(s,admin,updated),s);
 s.personal[student.id].trainingProducts=[];
 const next=savePlatformSkill(s,admin,updated);
 assert.equal(next.personal[student.id].skillBindings[skill.id],undefined);
 assert.deepEqual(next.personal[teacher.id].skillBindings[skill.id],[999]);
 assert.ok(!builtinSkillsFor(next,student).some(k=>k.id===skill.id));
 assert.ok(builtinSkillsFor(next,teacher).some(k=>k.id===skill.id));
});

test('MCP tools require service, role and avatar authorization',async()=>{
 let s=seedStore();const admin=activeUser(s,'A001'),teacher=activeUser(s,'T001'),student=activeUser(s,'S001');
 const tool={name:'course_lookup',description:'查询课程',inputSchema:{type:'object'},enabled:true,roles:['教师端'],readOnly:true};
 const service={id:'mcp-test',name:'教务',endpoint:'https://mcp.example.edu/mcp',enabled:true,tools:[tool],updatedAt:''};
 assert.equal(validMcpEndpoint('http://example.edu/mcp'),false);
 assert.equal(validMcpEndpoint('https://user:pass@example.edu/mcp'),false);
 assert.equal(saveMcpService(s,teacher,service),s);
 s=saveMcpService(s,admin,service);
 assert.equal(saveMcpService(s,admin,{...service,endpoint:'https://other.example.edu/mcp'}),s);
 assert.equal(availableMcpTools(s,teacher).length,1);
 assert.equal(availableMcpTools(s,student).length,0);
 const avatarId=s.personal[teacher.id].avatars[0]?.id;
 if(avatarId===undefined){s.personal[teacher.id].avatars.push({id:900,name:'测试分身',intro:'',identity:'',style:'',visibility:'仅自己可用'})}
 const id=avatarId??900,ref={serviceId:service.id,toolName:tool.name};
 assert.equal(saveAvatarMcp(s,student,id,[ref]),s);
 await assert.rejects(callAuthorizedMcp(s,teacher,id,ref,'{}'),/未授权或未挂载/);
 s=saveAvatarMcp(s,teacher,id,[ref]);
 s=saveMcpService(s,admin,{...service,enabled:false});
 await assert.rejects(callAuthorizedMcp(s,teacher,id,ref,'{}'),/未授权或未挂载/);
});

test('MCP discovery initializes and reads tool schemas without enabling tools',async()=>{
 const original=globalThis.fetch,methods=[];
 globalThis.fetch=async(_url,options)=>{
  const body=JSON.parse(options.body);methods.push(body.method);
  if(body.method==='notifications/initialized')return new Response(null,{status:202});
  const result=body.method==='initialize'?{protocolVersion:'2025-03-26'}:{tools:[{name:'lookup',inputSchema:{type:'object'},annotations:{readOnlyHint:true}}]};
  return Response.json({jsonrpc:'2.0',id:body.id,result});
 };
 try{const tools=await discoverMcpTools('https://mcp.example.edu/mcp');assert.deepEqual(methods,['initialize','notifications/initialized','tools/list']);assert.equal(tools[0].enabled,false);assert.deepEqual(tools[0].roles,[])}finally{globalThis.fetch=original}
});

test('MCP validates required and typed arguments before calling',()=>{
 const schema={type:'object',properties:{count:{type:'integer'},topic:{type:'string'}},required:['topic'],additionalProperties:false};
 assert.throws(()=>validateMcpInput('{}',schema),/必填/);
 assert.throws(()=>validateMcpInput('{"topic":"课程","count":1.5}',schema),/类型/);
 assert.throws(()=>validateMcpInput('{"topic":"课程","extra":1}',schema),/未知/);
 assert.deepEqual(validateMcpInput('{"topic":"课程","count":2}',schema),{topic:'课程',count:2});
 assert.equal(mcpResultFailed({isError:true}),true);
 assert.equal(mcpResultFailed({content:[]}),false);
});
