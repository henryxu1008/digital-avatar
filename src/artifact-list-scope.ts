// Labels are display-only: old records, source refs and receipts keep their original kind.
import {studioKinds} from './studio-tasks.ts';

export function displayArtifactKind(kind:string){return kind==='知识卡片与学习笔记'?'知识卡片':kind}
export function displayArtifactTitle(title:string){return title.replaceAll('知识卡片与学习笔记','知识卡片')}
export function isStudentStudioKind(kind:string){return kind!=='音频播客'&&(studioKinds as readonly string[]).includes(kind)}

/** Only local-demo conversations used numeric reply IDs; school receipts have
 * their own authenticated UUID route and must never borrow this convention. */
export function legacyStudioSourceTurn(sourceId:string){
 const m=/^reply:([1-9]\d*)$/.exec(sourceId);
 if(!m)return;
 const n=Number(m[1]);return Number.isSafeInteger(n)?n:undefined;
}
