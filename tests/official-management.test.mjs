import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {saveOfficialKnowledge,changeOfficialEntry,removeOfficialKnowledge,officialKnowledgeMatch} from '../src/official-knowledge.ts';
import {saveOfficialAvatar} from '../src/platform-agents.ts';
import {personalitySnapshot,defaultSoul} from '../src/avatar-personality.ts';
import {marketEntries,serviceTurnEstimate} from '../src/market-conversations.ts';
import {saveAvatarProfile,saveAllAvatarCapabilities,testAvatar} from '../src/personal-avatar.ts';
import {productKnowledgeOptions,productKnowledgeMatches,productKnowledgeIssue} from '../src/product-knowledge.ts';
import {grsaiMarketMessages} from '../src/grsai-market.ts';
import {officialAvatarUnavailableReason} from '../src/official-avatar-readiness.ts';
import {officialSystemInstruction,officialReferenceContext} from '../src/official-system.ts';
import {platformSkills,platformSkillDeletionIssue,removePlatformSkill} from '../src/platform-skills.ts';

function setup(){
 let s=seedStore();const admin=activeUser(s,'A001'),teacher=activeUser(s,'T001');
 s={...s,models:[{id:77,name:'local-model',provider:'Local',enabled:true,connection:{kind:'ollama',endpoint:'http://localhost:11434'},inputs:['text'],outputs:['text'],tasks:['chat']}]};
 s=saveOfficialKnowledge(s,admin,{name:'公共经济知识',intro:'教学参考',visibility:'公开使用',enabled:true});
 const base=s.officialKnowledge[0].id;
 s=changeOfficialEntry(s,admin,base,{type:'add',title:'税收原则',sections:[{label:'正文',text:'税收原则包括公平原则和效率原则。'}]});
 return {s,admin,teacher,base};
}
test('official knowledge is permission checked, searchable and protected while mounted',()=>{
 let {s,admin,teacher,base}=setup();
 assert.equal(saveOfficialKnowledge(s,teacher,{name:'非法',intro:'',visibility:'公开使用',enabled:true}),s);
 assert.equal(changeOfficialEntry(s,teacher,base,{type:'repair'}),s);
 assert.match(officialKnowledgeMatch(s,[base],'税收原则')[0].text,/公平/);
 const agent={name:'公共经济助手',intro:'讲解税收',prompt:'解释概念',modelId:77,knowledge:'',skillIds:[],knowledgeIds:[base],welcome:'你好',personality:personalitySnapshot(defaultSoul)};
 const product={agentId:'',name:agent.name,description:agent.intro,category:'经济学与管理学',inputRate:'1',outputRate:'2',pricingMode:'product'};
 assert.equal(saveOfficialAvatar(s,teacher,[],product,agent,true),s);
 s=saveOfficialAvatar(s,admin,[],product,agent,true);
 const listing=s.platformServices[0],entry=marketEntries(s,[{id:s.platformAgents[0].id,name:agent.name,intro:agent.intro,welcome:'',category:'',tags:[],glyph:'',tone:'violet'}])[0];
 assert.ok(entry);assert.equal(removeOfficialKnowledge(s,admin,base),s);
 assert.match(serviceTurnEstimate(s,entry,'visitor:V001','税收原则').knowledgeExcerpt,/公平/);
 assert.match(grsaiMarketMessages(s,entry,'visitor:V001','税收原则','课堂答疑')[0].content,/公平/);
 const updated=saveOfficialAvatar(s,admin,[],{...product,id:listing.id},{...agent,intro:'更新讲解'},true);
 assert.equal(updated.platformServices[0].id,listing.id);
 s=saveOfficialKnowledge(s,admin,{id:base,name:'公共经济知识',intro:'',visibility:'内部使用',enabled:true});
 assert.deepEqual(officialKnowledgeMatch(s,[base],'税收原则'),[]);
 assert.equal(marketEntries(s,[{id:s.platformAgents[0].id,name:agent.name,intro:'',welcome:'',category:'',tags:[],glyph:'',tone:'violet'}]).length,0);
});
test('teachers can mount only public official knowledge and explicitly grant entries to a product',()=>{
 let {s,admin,teacher,base}=setup();
 s=saveAvatarProfile(s,teacher,{name:'教学分身',intro:'讲解',visibility:'仅自己'});
 const id=s.personal[teacher.id].avatars.at(-1).id;
 s=saveAllAvatarCapabilities(s,teacher,id,[],[],[],false,[base]);
 assert.deepEqual(s.personal[teacher.id].avatars.find(a=>a.id===id).officialKnowledgeIds,[base]);
 assert.ok(testAvatar(s,teacher,id,'税收原则').hits.some(h=>h.content.includes('公平')));
 const p={avatarId:id,policy:{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[]}};
 const option=productKnowledgeOptions(s,teacher,p)[0],grant={baseId:option.baseId,entryId:option.entryId,updatedAt:option.updatedAt};
 assert.deepEqual(productKnowledgeMatches(s,teacher.id,p,'税收原则'),[]);
 assert.match(productKnowledgeMatches(s,teacher.id,{...p,knowledgeGrants:[grant]},'税收原则')[0].text,/公平/);
 s=changeOfficialEntry(s,admin,base,{type:'toggle',id:option.entryId});
 assert.ok(productKnowledgeIssue(s,teacher,{...p,knowledgeGrants:[grant]}));
 assert.deepEqual(productKnowledgeMatches(s,teacher.id,{...p,knowledgeGrants:[grant]},'税收原则'),[]);
});
test('repair preserves content versions and existing grants',()=>{
 let {s,admin,teacher,base}=setup();
 s=saveAvatarProfile(s,teacher,{name:'教学分身',intro:'讲解',visibility:'仅自己'});
 const id=s.personal[teacher.id].avatars.at(-1).id;
 s=saveAllAvatarCapabilities(s,teacher,id,[],[],[],false,[base]);
 const p={avatarId:id,policy:{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[]}};
 const option=productKnowledgeOptions(s,teacher,p)[0];
 const grant={baseId:option.baseId,entryId:option.entryId,updatedAt:option.updatedAt};
 const before=s.officialKnowledge[0].entries[0].updatedAt;
 s=changeOfficialEntry(s,admin,base,{type:'repair'});
 assert.equal(s.officialKnowledge[0].entries[0].updatedAt,before);
 assert.equal(productKnowledgeIssue(s,teacher,{...p,knowledgeGrants:[grant]}),undefined);
 assert.match(productKnowledgeMatches(s,teacher.id,{...p,knowledgeGrants:[grant]},'税收原则')[0].text,/公平/);
});
test('published official listing becomes unavailable when its model loses pricing',()=>{
 let {s,admin,base}=setup();
 s={...s,models:s.models.map(m=>({...m,pointRates:{inputRate:'1',outputRate:'2'}}))};
 const agent={name:'经济助手',intro:'讲解',prompt:'解释概念',modelId:77,knowledge:'',skillIds:[],knowledgeIds:[base],welcome:'你好',personality:personalitySnapshot(defaultSoul)};
 s=saveOfficialAvatar(s,admin,[],{agentId:'',name:agent.name,description:agent.intro,category:'经济学与管理学',inputRate:'',outputRate:'',pricingMode:'model'},agent,true);
 const listing=s.platformServices[0];
 assert.ok(listing);assert.equal(officialAvatarUnavailableReason(s,listing),undefined);
 s={...s,models:s.models.map(m=>({...m,pointRates:undefined}))};
 assert.match(officialAvatarUnavailableReason(s,listing),/费率/);
 assert.equal(marketEntries(s,[{id:listing.agentId,name:agent.name,intro:'',welcome:'',category:'',tags:[],glyph:'',tone:'violet'}]).length,0);
});
test('official preview instructions match the public conversation',()=>{
 let {s,admin,base}=setup();
 const agent={name:'经济助手',intro:'讲解经济学',prompt:'解释概念',modelId:77,knowledge:'',skillIds:[],knowledgeIds:[base],welcome:'你好',personality:personalitySnapshot(defaultSoul)};
 s=saveOfficialAvatar(s,admin,[],{agentId:'',name:agent.name,description:agent.intro,category:'经济学与管理学',inputRate:'1',outputRate:'2',pricingMode:'product'},agent,true);
 const p=s.platformServices[0],entry=marketEntries(s,[{id:p.agentId,name:agent.name,intro:agent.intro,welcome:'',category:'',tags:[],glyph:'',tone:'violet'}])[0];
 const hit=officialKnowledgeMatch(s,[base],'税收原则')[0];
 const preview=officialSystemInstruction(s,agent,agent.intro,'税收原则',officialReferenceContext(hit));
 assert.equal(grsaiMarketMessages(s,entry,'visitor:V001','税收原则','课堂答疑')[0].content,preview);
});
test('a skill mounted on an official avatar cannot be deleted',()=>{
 let {s,admin,base}=setup();
 const skill=platformSkills(s).find(k=>k.enabled);
 const agent={name:'经济助手',intro:'讲解经济学',prompt:'解释概念',modelId:77,knowledge:'',skillIds:[skill.id],knowledgeIds:[base],welcome:'你好',personality:personalitySnapshot(defaultSoul)};
 s=saveOfficialAvatar(s,admin,[],{agentId:'',name:agent.name,description:agent.intro,category:'经济学与管理学',inputRate:'1',outputRate:'2',pricingMode:'product'},agent,true);
 assert.ok(s.platformServices[0].published);
 assert.match(platformSkillDeletionIssue(s,skill.id),/分身/);
 assert.equal(removePlatformSkill(s,admin,skill.id),s);
});

test('capability save applies authorized MCP references atomically',()=>{
 let {s,teacher}=setup();
 s=saveAvatarProfile(s,teacher,{name:'工具分身',intro:'',visibility:'仅自己'});
 const id=s.personal[teacher.id].avatars.at(-1).id;
 s={...s,mcpServices:[{id:'mcp-test',name:'教务',endpoint:'https://mcp.example.edu/mcp',enabled:true,updatedAt:'',tools:[
  {name:'lookup',description:'查询',inputSchema:{type:'object'},enabled:true,roles:['教师端'],readOnly:true},
  {name:'restricted',description:'受限',inputSchema:{type:'object'},enabled:true,roles:['学生端'],readOnly:true}
 ]}]};
 const ref={serviceId:'mcp-test',toolName:'lookup'};
 const next=saveAllAvatarCapabilities(s,teacher,id,[],[],[],false,[],[ref]);
 assert.deepEqual(next.personal[teacher.id].avatars.find(a=>a.id===id).mcpTools,[ref]);
 assert.equal(saveAllAvatarCapabilities(s,teacher,id,[],[],[],true,[],[{...ref,toolName:'restricted'}]),s);
});
