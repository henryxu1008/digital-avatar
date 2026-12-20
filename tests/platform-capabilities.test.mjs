import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser} from '../src/identity.ts';
import {platformSkills,savePlatformSkill,builtinSkillsFor,platformSkillIssue} from '../src/platform-skills.ts';
import {grsaiSkillInstruction} from '../src/grsai-skill-text.ts';
import {officialSkillTemplates,isOfficialSkill,officialSkillExample} from '../src/platform-skill-templates.ts';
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

test('official templates are available by role and preserve existing edits and disabled state',()=>{
 let s=seedStore();const admin=activeUser(s,'A001'),teacher=activeUser(s,'T001'),student=activeUser(s,'S001');
 assert.ok(officialSkillTemplates.length>=8);
 for(const item of officialSkillTemplates){
  assert.equal(platformSkillIssue(s,item),'');
  const actor=item.roles.includes('教师端')?teacher:student;
  const skill=builtinSkillsFor(s,actor).find(k=>k.id===item.id);
  assert.ok(skill);assert.ok(grsaiSkillInstruction(skill).includes(item.instruction));
 }
 const template=officialSkillTemplates.find(k=>k.id==='builtin-official-lesson-design');
 assert.ok(isOfficialSkill(template.id));assert.ok(officialSkillExample(template.id));
 assert.ok(builtinSkillsFor(s,teacher).some(k=>k.id===template.id));
 assert.ok(!builtinSkillsFor(s,student).some(k=>k.id===template.id));
 s=savePlatformSkill(s,admin,{...template,name:'自定义教学设计',enabled:false});
 assert.equal(platformSkills(s).find(k=>k.id===template.id).name,'自定义教学设计');
 assert.equal(platformSkills(s).find(k=>k.id===template.id).enabled,false);
 assert.equal(platformSkills(s).filter(k=>k.id===template.id).length,1);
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
