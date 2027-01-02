import type {PoolClient} from 'pg';
import {agentInputSchema,conversationAgentInputSchema,agentVoiceSchema,type ConversationAgentInput,type AgentVoice} from '../../shared/agent-api.ts';
import type {Resource,ResourcePin} from '../../shared/resource-api.ts';
import {readPrivateAvatar} from './avatars.ts';
import {fail,type Actor} from './context.ts';
import {account,lockSchool} from './db.ts';
import type {PublicationPolicy} from './library-graph.ts';
import {avatarMounts,missingResource,visible} from './resource-read.ts';

const changed=()=>fail(409,'分身、挂载或资源版本已变化，请核对后重新选择。');
const wrongKind=()=>fail(400,'请核对分身、技能、知识与音色的选择。');

export type Materials={
 persona?:Record<string,string>;
 sources:Resource[];
 skills:Resource[];
 voice?:AgentVoice;
};

// No caller-supplied persona, package instructions, resource title, voice or
// fragment survives the boundary. A mount is a versioned set, not a pointer
// to whatever happens to be available on the day a worker runs.
export async function resolveMaterials(client:PoolClient,actor:Actor,selection:ConversationAgentInput,policy?:PublicationPolicy,lock=true,conversation=false){
 const parsed=(conversation?conversationAgentInputSchema:agentInputSchema).safeParse(selection);
 if(!parsed.success)fail(400,'分身或资源选择无效。');
 const {avatar,officialAvatar,resources=[],memory,voice}=parsed.data;
 if(actor.role!=='学生端'&&actor.role!=='教师端')fail(403,'请使用师生账号。');
 if(lock)await lockSchool(client,actor);
 else await account(client,actor);
 const result:Materials={sources:[],skills:[]};
 let links:ResourcePin[]=[];
 if(avatar){
  const state=await avatarMounts(client,actor,avatar.avatarId,policy,selection.knowledgeOnly?'share':false);
  if(state.avatarRevision!==avatar.avatarRevision||state.revision!==avatar.mountRevision||state.unavailable)changed();
  const item=await readPrivateAvatar(client,actor,avatar.avatarId);
  if(item.revision!==avatar.avatarRevision)changed();
  const {name,intro,identity,values,style,boundaries}=item;
  result.persona={name,intro,identity,values,style,boundaries};
  links=state.links;
 }
 if(officialAvatar){
  const [item]=await visible(client,actor,policy,{ids:[officialAvatar.resourceId],detail:true});
  if(!item)missingResource();
  if(item.kind!=='officialAvatar')wrongKind();
  if(!item.available||!item.published||item.revision!==officialAvatar.revision)changed();
  result.persona={name:item.title,identity:item.text};
  links=item.links;
 }
 // Pin overlap is common when the same item is explicitly checked and
 // mounted. Execute it once. A conflicting explicit revision is never merged.
 const pins=new Map<string,number>();
 for(const pin of [...links,...resources,...voice?[voice]:[]]){
  const prior=pins.get(pin.resourceId);
  if(prior!==undefined&&prior!==pin.revision)changed();
  pins.set(pin.resourceId,pin.revision);
 }
 const explicit=new Set(resources.map(p=>p.resourceId));
 if(selection.knowledgeOnly&&pins.size){
  // Serialize both the original's head and its containing library with a
  // revision change/withdrawal for this dispatch/read transaction.
  const params=[actor.iss,[...pins.keys()]];
  await client.query('SELECT id FROM teaching.asset_heads WHERE iss=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR SHARE',params);
  await client.query(`SELECT l.id FROM teaching.libraries l WHERE l.iss=$1 AND EXISTS (
   SELECT FROM teaching.asset_heads h JOIN teaching.asset_versions v ON v.iss=h.iss AND v.resource_id=h.id AND v.revision=h.revision
    WHERE h.iss=l.iss AND v.library_id=l.id AND h.id=ANY($2::uuid[])) ORDER BY l.id FOR SHARE`,params);
 }
 const rows=await visible(client,actor,policy,{ids:[...pins.keys()]});
 if(rows.length!==pins.size)missingResource();
 for(const item of rows){
  if(!item.available||pins.get(item.resourceId)!==item.revision)changed();
  if(voice?.resourceId===item.resourceId&&item.kind!=='voice')wrongKind();
  const selected=explicit.has(item.resourceId);
  switch(item.kind){
   case 'knowledge':
   case 'note':
    if(item.indexed&&(item.kind==='knowledge'||memory))result.sources.push(item);
    else if(selected)fail(403,'仅允许使用已授权检索的资料，私人笔记还需本次明确同意。');
    break;
   case 'skill':
    if(!item.file||item.file.purpose!=='skill')missingResource();
    result.skills.push(item);
    break;
   case 'voice':
    if(selected)wrongKind();
    if(voice?.resourceId===item.resourceId){
     const [full]=await visible(client,actor,policy,{ids:[item.resourceId],detail:true});
     if(!full||!full.available||full.revision!==voice.revision)changed();
     const checked=agentVoiceSchema.safeParse({...voice,alias:full.text});
     if(!checked.success)fail(400,'音色需要有效的别名。');
     result.voice=checked.data;
    }
    break;
   default:wrongKind();
  }
 }
 return result;
}
