import test from 'node:test';
import assert from 'node:assert/strict';
import {officialMcpOptions,officialMcpIssue,officialAgentOptions,officialAgentLinksIssue} from '../src/official-capabilities.ts';

test('official pickers exclude disabled tools and unpublished agents and reject cycles',()=>{
 const store={
  mcpServices:[{id:'mcp-1',name:'Official',enabled:true,tools:[
   {name:'lookup',enabled:true,roles:['教师端']},{name:'hidden',enabled:false,roles:['学生端']},
   {name:'unreleased',enabled:true,roles:[]}]},
   {id:'mcp-2',enabled:false,tools:[{name:'disabled',enabled:true,roles:['教师端']}]}],
  platformAgents:[{id:'a',childAgentIds:['b']},{id:'b',childAgentIds:[]},{id:'draft'}],
  platformServices:[{agentId:'a',published:true},{agentId:'b',published:true},{agentId:'draft',published:false}]
 };
 assert.deepEqual(officialMcpOptions(store).map(x=>x.ref),[{serviceId:'mcp-1',toolName:'lookup'}]);
 assert.equal(officialMcpIssue(store,[{serviceId:'mcp-1',toolName:'lookup'}]),undefined);
 assert.ok(officialMcpIssue(store,[{serviceId:'mcp-1',toolName:'hidden'}]));
 assert.deepEqual(officialAgentOptions(store,'b').map(x=>x.id),['a']);
 assert.ok(officialAgentLinksIssue(store,['a'],'b'));
 assert.ok(officialAgentLinksIssue(store,['draft'],'b'));
 assert.equal(officialAgentLinksIssue(store,['b'],'a'),undefined);
});
