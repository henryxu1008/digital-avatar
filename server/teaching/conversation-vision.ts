import type {PoolClient} from 'pg';
import type {ResourcePin} from '../../shared/resource-api.ts';
import type {Room} from '../../shared/conversation-api.ts';
import type {AgentInput} from '../../shared/agent-api.ts';
import {visionMime,maxConversationImageBytes,type VisionImage} from '../../shared/conversation-vision.ts';
import {describeVisionImage} from '../vision-input.ts';
import {fail,type Actor} from './context.ts';
import {visible} from './resource-read.ts';
import {openResourceFile,requireResourceFile} from './resource-uploads.ts';
import type {PublicationPolicy} from './library-graph.ts';

export function visionRoomAllowed(actor:Actor,room:Room,selection:AgentInput,hasSession:boolean){
 if(!hasSession||!['学生端','教师端'].includes(actor.role)||room.ownerId!==actor.sub||(room.ownerRole!==undefined&&room.ownerRole!==actor.role)||
  room.isGroup||room.participants.length!==1||room.participants[0]!==actor.sub||room.courseId!=null||room.discussionId||
  room.personalAvatarId||Object.keys(selection).length)
  fail(403,'校园图片理解当前仅限本人普通私聊，不支持课程、小组、服务或分身会话。');
}

// Resolve the current resource version through the existing shared ACL.
// Only the owner's explicitly attached private workspace image may be sent;
// no published, course, derived artifact, avatar or library attachment.
export async function visionPin(c:PoolClient,actor:Actor,links:ResourcePin[],policy?:PublicationPolicy){
 if(links.length!==1)fail(400,'每轮图片理解请选择一张图片。');
 const link=links[0];
 // Lock the head first, then read the current version from a fresh snapshot;
 // a replacement/withdrawal waiting ahead of us must not expose its old join.
 const head=await c.query(`SELECT id FROM teaching.asset_heads WHERE iss=$1 AND id=$2 AND owner_id=$3 AND owner_role=$4 AND kind='workspace' FOR SHARE`,[actor.iss,link.resourceId,actor.sub,actor.role]);
 if(!head.rowCount)fail(404,'图片原件已失效或不属于本人的私人工作区。');
 const [item]=await visible(c,actor,policy,{ids:[link.resourceId],kind:'workspace'});
 if(!item||!item.canEdit||!item.available||item.revision!==link.revision||item.published||item.runId||item.library||item.privateMeta||!item.file)
  fail(404,'图片原件已失效或不属于本人的私人工作区。');
 const file=await requireResourceFile(c,actor,item.file.fileId);
 if(file.fileId!==item.file.fileId||file.sha256!==item.file.sha256||file.name!==item.file.name||file.size!==item.file.size)
  fail(409,'图片原件已变化，请重新选择。');
 if(file.purpose!=='workspace'||!visionMime(file.name)||file.size>maxConversationImageBytes)
  fail(400,'图片输入仅支持不超过 5 MB 的 PNG、JPEG 或 WebP 文件。');
 return {...link,file};
}
export async function readVisionOriginal(c:PoolClient,actor:Actor,links:ResourcePin[],policy?:PublicationPolicy):Promise<VisionImage>{
 const {file}=await visionPin(c,actor,links,policy);
 // openResourceFile verifies each persisted part and the whole original hash.
 // Bound the read again, including storage backends, before building base64.
 const parts:Buffer[]=[];let size=0;
 for await(const part of openResourceFile(c,actor.iss,file.fileId)){
  size+=part.length;if(size>file.size||size>maxConversationImageBytes)fail(409,'图片分片大小不匹配。');
  parts.push(part);
 }
 const bytes=Buffer.concat(parts,size);
 const descriptor=await describeVisionImage(bytes,visionMime(file.name)!);
 if(descriptor.sha256!==file.sha256||descriptor.size!==file.size)fail(409,'图片原件摘要不匹配。');
 return {...descriptor,base64:bytes.toString('base64')};
}
