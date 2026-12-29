import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import recordings from './fixtures/studio-documents.json' with {type:'json'};
import {documentCase} from './studio-document-cases.mjs';
import {documentOutput,studioStep} from '../shared/studio-batch.mjs';
import {readOutlineResult} from '../shared/studio-outline.mjs';
import {studioDocumentResponse} from '../server/studio-response.mjs';

export const hash=text=>createHash('sha256').update(text).digest('hex');
export const documentsEnabled={STUDIO_DOCUMENT_SCHEMA_MODEL_IDS:'9'};

// Historical wire schemas are not production decoders. Replay those successes
// from their stored V2 receipts and keep failed provider responses as controls.
export function replayRun(run){
 const outlines=new Map();
 return run.cases.map(row=>{
  const [course,kind]=row.id.split('-');
  const plan=documentCase(course,kind==='map'?'思维导图':'课件PPT',row.reused?outlines.get(course):undefined);
  const input=studioStep(plan,[]);
  if(!row.inputHash)return {row,input};
  assert.equal(hash(JSON.stringify(input)),row.inputHash,row.id+' course, goal or outline changed');
  const structured=row.schema&&!row.receipt?studioDocumentResponse(documentsEnabled,9,input):undefined;
  const raw=JSON.stringify(row.receipt??row.response);
  const text=structured?structured.normalize(raw):raw;
  const output=documentOutput(plan,text);
  const {issue}=readOutlineResult(input,text);
  assert.equal(!!output,row.state==='completed',row.id+': '+issue);
  if(output?.nodes)outlines.set(course,output.outline);
  return {row,plan,input,structured,output,issue};
 });
}

export function replayDocuments(){
 return recordings.runs.flatMap(run=>replayRun(run).filter(item=>item.output)
  .map(({row,output})=>({id:run.id+'-'+row.id,output})));
}
