import {useState} from 'react';
import type {Store} from './identity';
import type {PlatformAgentInput} from './platform-agents';
import {ResourcePicker,type ResourceOption} from './resource-picker';
import {platformSkillOptions} from './platform-agents';
import {officialMcpOptions,officialAgentOptions} from './official-capabilities';
import {mcpRefKey} from './platform-mcp';
import './official-capabilities.css';

type Kind='知识库'|'技能'|'MCP 工具'|'智能体';
export function OfficialCapabilities({store,agent,selfId,onChange}:{store:Store;agent:PlatformAgentInput;selfId?:string;onChange:(patch:Partial<PlatformAgentInput>)=>void}){
 const [picker,setPicker]=useState<Kind|null>(null);
 const knowledge:ResourceOption[]=(store.officialKnowledge||[]).filter(k=>k.enabled&&k.visibility==='公开使用').map(k=>({id:k.id,name:k.name,description:k.intro,source:'官方知识库'}));
 const skills:ResourceOption[]=platformSkillOptions(store).map(k=>({id:k.id,name:k.name,description:k.description,source:k.category}));
 const tools=officialMcpOptions(store);
 const mcp:ResourceOption[]=tools.map(x=>({id:mcpRefKey(x.ref),name:x.tool.name,description:x.tool.description,source:x.service.name}));
 const agents:ResourceOption[]=officialAgentOptions(store,selfId).map(a=>({id:a.id,name:a.name,description:a.intro,source:'官方智能体'}));
 const groups:{kind:Kind;options:ResourceOption[];ids:string[];description:string;apply:(ids:string[])=>void}[]=[
  {kind:'知识库',options:knowledge,ids:agent.knowledgeIds||[],description:'为分身提供公开的官方参考资料。',apply:ids=>onChange({knowledgeIds:ids})},
  {kind:'技能',options:skills,ids:agent.skillIds,description:'选择平台启用的任务指引与技能。',apply:ids=>onChange({skillIds:ids})},
  {kind:'MCP 工具',options:mcp,ids:(agent.mcpTools||[]).map(mcpRefKey),description:'保存平台工具关联及授权范围。对话中自动调用尚未接入。',apply:ids=>onChange({mcpTools:tools.filter(x=>ids.includes(mcpRefKey(x.ref))).map(x=>x.ref)})},
  {kind:'智能体',options:agents,ids:agent.childAgentIds||[],description:'关联已发布的官方智能体。多级协作执行尚未接入。',apply:ids=>onChange({childAgentIds:ids})}
 ];
 const active=groups.find(g=>g.kind===picker);
 return <><p className="official-note">选择官方资源。个人知识库、个人技能和私人音色不会出现在这里。</p>
  <div className="official-capability-grid">{groups.map(g=><section className="avatar-feature" key={g.kind}>
   <div className="avatar-capability-heading"><h2>{g.kind}</h2><small>已选 {g.ids.length} 个</small></div>
   <p>{g.description}</p>
   <div className="avatar-selected-summary avatar-resource-summary">{g.ids.length?g.ids.map(id=><span key={id}>{g.options.find(o=>o.id===id)?.name||'已失效的资源'}</span>):<small>暂未关联{g.kind}</small>}</div>
   <div className="actions"><button type="button" onClick={()=>setPicker(g.kind)}>选择{g.kind}</button></div>
  </section>)}<section className="avatar-feature avatar-interaction-memory">
   <div className="avatar-capability-heading"><h2>互动记忆</h2><small>{agent.interactionMemoryEnabled?'已开启':'已关闭'}</small></div>
   <p>开启后自动整理该官方分身与各互动对象的交流摘要，并在同一对象的后续会话中召回；不同对象的记忆相互隔离。关闭后停止新增与召回，已有记录仍可在记忆治理中查看和删除。</p>
   <label className="avatar-memory-switch"><input type="checkbox" role="switch" aria-label="启用官方分身互动记忆" checked={agent.interactionMemoryEnabled===true} onChange={event=>onChange({interactionMemoryEnabled:event.target.checked})}/><span>启用互动记忆</span></label>
  </section></div>
  {active&&<ResourcePicker key={active.kind} title={'选择'+active.kind} options={active.options} selected={active.ids} onClose={()=>setPicker(null)}
   onConfirm={ids=>{active.apply(ids);setPicker(null)}}/>}
 </>;
}
