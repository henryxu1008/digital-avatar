import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import type {Room} from '../../shared/conversation-api.ts';
import {filePartBytes,type FileInfo} from '../../shared/resource-files.ts';
import type {AgentInput} from '../../shared/agent-api.ts';
import {beginResourceFile,putResourcePart} from './resource-uploads.ts';
import {describeVisionImage} from '../vision-input.ts';
import {sha256} from './resource-file-store.ts';
import {fail,type Actor} from './context.ts';

export type StagedImage=Pick<FileInfo,'fileId'|'sha256'|'size'|'name'>;
export function privateImageRoom(actor:Actor,room:Room,selection:AgentInput,hasSession:boolean){
 if(!hasSession||!['学生端','教师端'].includes(actor.role)||room.ownerId!==actor.sub||(room.ownerRole!==undefined&&room.ownerRole!==actor.role)||
  room.isGroup||room.participants.length!==1||room.participants[0]!==actor.sub||room.courseId!=null||room.discussionId||
  room.personalAvatarId||Object.keys(selection).length)fail(403,'校园生图仅限本人普通私聊，不支持课程、群聊或分身。');
}

// The gateway hands original bytes to the existing private, quota-limited
// file store. An opaque server-created upload key is never a chat/room key.
// Staging has no published asset, reachable content URL or user receipt.
export async function writeGeneratedParts(pool:Pool,actor:Actor,bytes:Buffer,mime:'image/jpeg'|'image/png'):Promise<StagedImage>{
 const descriptor=await describeVisionImage(bytes,mime);
 const name=mime==='image/jpeg'?'学习图片.jpg':'学习图片.png';
 const init=await beginResourceFile(pool,actor,randomUUID(),{purpose:'workspace',name,size:bytes.length,sha256:descriptor.sha256});
 for(let offset=0;offset<bytes.length;offset+=filePartBytes){
  const part=bytes.subarray(offset,offset+filePartBytes);
  await putResourcePart(pool,actor,init.fileId,offset/filePartBytes,sha256(part),part);
 }
 return {fileId:init.fileId,name,sha256:descriptor.sha256,size:bytes.length};
}
