import {createHash} from 'node:crypto';
import type {Actor} from './context.ts';
// Stable across devices and draft revisions: one current knowledge entry
// per teacher, original Studio task and selected private library.
export function teacherStudioKnowledgeId(actor:Actor,taskId:string,libraryId:string){
 const bytes=createHash('sha256').update(JSON.stringify(['teacher-studio-knowledge/v1',actor.iss,actor.sub,actor.role,taskId,libraryId])).digest('hex').slice(0,32);
 return [bytes.slice(0,8),bytes.slice(8,12),'5'+bytes.slice(13,16),'8'+bytes.slice(17,20),bytes.slice(20)].join('-');
}
