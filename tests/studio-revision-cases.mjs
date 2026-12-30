import assert from 'node:assert/strict';
import {reviewedMaterials} from './studio-reviewed-materials.mjs';
import {replayPublication,replayChange} from './studio-published-materials.mjs';
import {replayPublished,requestFor} from './studio-published-replay.mjs';
import recording from './fixtures/studio-published-course.json' with {type:'json'};
import {courseGraphSchema} from '../shared/knowledge-api.ts';
import {publicationPlan} from '../src/remote-teaching/published-record.ts';
import {checkStudioRecord,studioHash} from '../src/studio-record.ts';
import {documentOutput,studioDigestInput,studioPlanInput,studioRequest} from '../shared/studio-batch.mjs';

export const me={school:'A',userId:'S001',role:'学生端'};
export const config={modelId:9,revision:1,model:recording.cases[0].model,enabled:true,inputRate:'0.1',outputRate:'0.2'};

// Rehydrate the student-visible version. Keep the book excerpts off disk
// and rebuild the per-student restore envelopes around the actual responses.
export async function fixtures(){
 const {record}=recording,{results}=replayPublished(recording);
 const {book,sample,source}=replayPublication(reviewedMaterials().book,record);
 courseGraphSchema.parse(source);
 const records=[];
 for(const [i,row] of recording.cases.entries()){
  const prior=records.at(-1),expected=results[i].output;
  const {decode}=requestFor(book,prior?.artifact.output,recording.promptVersion??1);
  const plan=publicationPlan(me,source,sample,expected.kind,config,prior,prior?'':book.goal);
  const text=decode.normalize(JSON.stringify(row.response)),output=documentOutput(plan,text);
  assert.deepEqual({...output,coverage:expected.coverage},expected);
  const {id}=plan,step={text,model:row.model,digest:await studioHash(studioDigestInput(studioRequest(plan,[]))),
   inputRate:config.inputRate,outputRate:config.outputRate,points:row.units/10000,
   inputTokens:row.usage.prompt_tokens,outputTokens:row.usage.completion_tokens};
  records.push(await checkStudioRecord({id,plan,digest:await studioHash(studioPlanInput(plan)),steps:[step],events:[],
   state:'completed',attempt:1,artifact:{id,output}},id,source.courseId));
 }
 const changed=replayChange(book,record,recording.change);
 courseGraphSchema.parse(changed.source);
 return {source,sample,records,changed};
}
