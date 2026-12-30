import assert from 'node:assert/strict';
import {studioDocumentResponse} from '../server/studio-response.mjs';
import {recordedProtocol} from './studio-lesson-history.mjs';
import {currentLessonVersion} from '../server/studio-lesson.mjs';
import {studioStep} from '../shared/studio-batch.mjs';
import {publicationPlan} from '../src/remote-teaching/published-record.ts';
import {documentsEnabled,hash} from './studio-document-replay.mjs';
import {reviewedMaterials} from './studio-reviewed-materials.mjs';
import {replayPublication} from './studio-published-materials.mjs';
import {me,config} from './studio-revision-cases.mjs';
import recording from './fixtures/studio-published-course.json' with {type:'json'};

export function lessonCase(promptVersion=currentLessonVersion){
 const {source,book,sample}=replayPublication(reviewedMaterials().book,recording.record);
 const plan=publicationPlan(me,source,sample,'教学讲解',config,undefined,book.goal);
 const input=studioStep(plan,[]);
 const decode=studioDocumentResponse(documentsEnabled,config.modelId,input,
  promptVersion===currentLessonVersion?undefined:recordedProtocol(promptVersion));
 assert.equal(decode.responseFormat.json_schema.name,'studio_lesson_deck');
 const request={system:decode.system,input:JSON.parse(decode.input),responseFormat:decode.responseFormat};
 return {source,sample,plan,input,decode,request,promptVersion,requestHash:hash(JSON.stringify(request))};
}
