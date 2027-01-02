import {createHash} from 'node:crypto';
import type {PoolClient} from 'pg';
import type {StudioBatchOutput,TeacherStudioDraft,TeacherStudioDraftFields} from '../../shared/studio-batch.mjs';
import {teacherDraftPayload,validTeacherDraft} from '../../shared/teacher-studio.mjs';
import {fail,type Actor} from './context.ts';
import type {CourseRow} from './db.ts';
import {assertBatchAccess,findBatch,type BatchRow} from './studio-records.ts';
import {requireStudioCardSources} from './studio-card-sources.ts';

// Caller holds school/course activity locks and current authorized course row.
// Canonical output is immutable once completed. A write uses the scoped row lock.
export async function requireTeacherStudioRecord(client:PoolClient,actor:Actor,course:CourseRow,id:string,digest:string,forUpdate=true){
 if(actor.role!=='教师端')fail(403,'需要本课程的教师授权。');
 const key=createHash('sha256').update(JSON.stringify([actor.iss,actor.sub,actor.role,id])).digest('hex');
 const row=await findBatch(client,key,forUpdate);
 if(!row?.data.plan.teacherConversation)fail(404,'未找到原教师创作。');
 assertBatchAccess(row,actor,course,digest);
 await requireStudioCardSources(client,actor,course,row.data.plan,false);
 if(row.state!=='completed'||!row.output)fail(409,'原成果尚未完成。');
 return {key,row:row as BatchRow&{output:StudioBatchOutput}};
}

// Same transaction and locked row as the authorized origin check above.
// A repeated payload (including lost response) returns the exact committed draft.
export async function saveTeacherStudioDraft(client:PoolClient,key:string,row:BatchRow&{output:StudioBatchOutput},expectedRevision:number,fields:TeacherStudioDraftFields):Promise<TeacherStudioDraft>{
 const draftInput={title:fields.title.trim(),cards:fields.cards.map(c=>({heading:c.heading.trim(),text:c.text.trim()}))};
 if(!validTeacherDraft(draftInput,row.output))fail(400,'整理稿与原成果的卡片结构不一致。');
 if(!Number.isSafeInteger(expectedRevision)||expectedRevision<0||expectedRevision>2147483646)fail(400,'整理稿版本无效。');
 const current=row.data.teacherDraft;
 if(current&&current.revision>=expectedRevision&&teacherDraftPayload(current)===teacherDraftPayload(draftInput))return current;
 if((current?.revision??0)!==expectedRevision)fail(409,'整理稿已有更新，请核对最新保存版本。');
 const draft={...draftInput,revision:expectedRevision+1,savedAt:new Date().toISOString()};
 // Separate sidecar only: neither the original receipt nor output is rewritten.
 await client.query("UPDATE teaching.studio_batches SET data=data || $2::jsonb WHERE batch_key=$1",[key,JSON.stringify({teacherSaved:true,teacherDraft:draft})]);
 return draft;
}
