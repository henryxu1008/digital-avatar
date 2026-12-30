import type {PoolClient} from 'pg';
import {z} from 'zod';
import type {StudioBatchOutput,StudioStudy} from '../../shared/studio-batch.mjs';
import {responseParts,validStructuredAnswer} from '../../shared/question-types.ts';
import {fail} from './context.ts';
import {digest} from './digest.ts';

const intent={requestId:z.uuid(),expectedRevision:z.int().min(0).max(2147483646)};
export const studyChange=z.union([
 z.strictObject({...intent,answers:z.record(z.string().regex(/^(?:[0-9]|1[0-9])$/),z.string().min(1).max(6000)),partial:z.boolean().optional()}),
 z.strictObject({...intent,mastered:z.array(z.int().min(0).max(19)).max(20)})
]);

async function current(client:PoolClient,key:string):Promise<StudioStudy>{
 const {rows:[row]}=await client.query(`SELECT revision,answers,mastered,created_at FROM teaching.studio_study
  WHERE batch_key=$1 ORDER BY revision DESC LIMIT 1`,[key]);
 return row?{revision:row.revision,answers:row.answers,mastered:row.mastered,updatedAt:row.created_at.toISOString()}:
  {revision:0,answers:{},mastered:[]};
}

// The caller holds the batch admission lock for writes and has rechecked
// current course, owner, sources and artifact digest before reading receipts.
export async function studioStudy(client:PoolClient,key:string,output:StudioBatchOutput,change?:z.infer<typeof studyChange>){
 let progress=await current(client,key);
 if(change){
  const hash=digest(change);
  const {rows:[receipt]}=await client.query('SELECT digest FROM teaching.studio_study WHERE batch_key=$1 AND request_id=$2',[key,change.requestId]);
  if(receipt){
   if(receipt.digest!==hash)fail(409,'学习记录编号已用于其他内容。');
  }else{
   if(change.expectedRevision!==progress.revision)fail(409,'学习进度已在其他设备更新，请核对后再提交。');
   let answers:Record<number,string>={},mastered:number[]=[];
   if('answers' in change){
    const quiz=output.quiz,entries=Object.entries(change.answers);
    if(output.kind!=='自测题'||!quiz?.length||entries.length!==(change.partial?1:quiz.length)||
     change.partial&&!progress.revision)fail(400,'请完成原任务的自测后再复练。');
    for(const [i,answer] of entries){
     const question=quiz[Number(i)];
     if(!question||!validStructuredAnswer({type:question.type??'单选题',options:question.options},answer)||
      question.type==='多选题'&&responseParts(answer).length<2)fail(400,'自测答案与原题选项不符。');
    }
    answers=change.partial?{...progress.answers,...change.answers}:change.answers;
   }else{
    mastered=change.mastered;
    if(output.kind!=='记忆闪卡'||new Set(mastered).size!==mastered.length||
     mastered.some(i=>i>=output.cards.length))fail(400,'闪卡进度与原任务不符。');
   }
   await client.query(`INSERT INTO teaching.studio_study(batch_key,revision,request_id,digest,answers,submitted,mastered)
    VALUES ($1,$2,$3,$4,$5,$6,$7)`,[key,progress.revision+1,change.requestId,hash,answers,'answers' in change?change.answers:null,mastered]);
   progress=await current(client,key);
  }
 }
 if(output.kind==='自测题'&&progress.revision){
  const {rows}=await client.query(`SELECT request_id AS id,submitted AS answers,created_at FROM teaching.studio_study
   WHERE batch_key=$1 AND submitted IS NOT NULL ORDER BY revision`,[key]);
  progress.quizHistory=rows.map(row=>({id:row.id,answers:row.answers,createdAt:row.created_at.toISOString()}));
 }
 return progress;
}
