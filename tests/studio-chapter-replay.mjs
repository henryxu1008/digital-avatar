// Offline. The version-pinned public prose stays outside the repository.
import assert from 'node:assert/strict';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import recording from './fixtures/studio-chapters.json' with {type:'json'};
import {documentCase} from './studio-document-cases.mjs';
import {documentsEnabled,hash} from './studio-document-replay.mjs';
import {documentOutput,studioStep} from '../shared/studio-batch.mjs';
import {readOutlineResult,chapterSources} from '../shared/studio-outline.mjs';
import {studioDocumentResponse} from '../server/studio-response.mjs';
import {screenStudioDocument} from '../shared/studio-quality.mjs';

export function replayChapters(directory,{runs=recording.runs,bookFor,inspect}={}){
 const books={},accepted=[];
 for(const [course,expected] of Object.entries(recording.materials)){
  const book=JSON.parse(readFileSync(join(directory,course+'.json'),'utf8'));
  assert.deepEqual(book.sources.map(({text,...row})=>({...row,sha256:hash(text)})),expected.sections,course+' material changed');
  books[course]=book;
 }
 for(const run of runs){
  const outlines=new Map();
  for(const row of run.cases){
   if(!row.response)continue; // Earlier experiments used incompatible excerpt identifiers.
   const [course,kind]=row.id.split('-'),id=run.id+'-'+row.id;
   const book=bookFor?bookFor(run,course):{...books[course],sampling:{part:run.part}};
   const plan=documentCase(course,kind==='map'?'思维导图':'课件PPT',row.reused?outlines.get(course):undefined,book);
   const input=studioStep(plan,[]);
   assert.equal(hash(JSON.stringify(input)),row.inputHash,id+' input changed');
   const decoder=studioDocumentResponse(documentsEnabled,9,input);
   assert.equal(decoder?.responseFormat.json_schema.name,row.schema);
   assert.equal(hash(decoder.system),row.systemHash,id+' prompt changed');
   if(row.projection)assert.equal(hash(decoder.input),row.projection,id+' candidate list changed');
   const text=decoder.normalize(JSON.stringify(row.response));
   const output=documentOutput(plan,text);
   assert.equal(!!output,row.state==='completed',id+' '+readOutlineResult(input,text).issue);
   if(!output)continue;
   if(output.nodes)outlines.set(course,output.outline);
   if(row.reused)assert.deepEqual(output.outline,outlines.get(course));
   // Do not count root or module citations as covered lessons.
   const lessons=output.outline.filter(t=>t.parent&&t.parent!=='K1');
   const chapters=chapterSources(plan.sources);
   assert.equal(lessons.length,chapters.length);
   for(const c of chapters){
    const hits=lessons.filter(t=>c.sources.some(s=>s.id===t.source&&s.text.includes(t.evidence)));
    assert.equal(hits.length,1,id+' '+c.section);
    const t=hits[0];
    if(output.slides)assert.equal(output.slides.slice(1,-1).filter(s=>s.topic===t.id).length,1);
   }
   assert.equal(hash(JSON.stringify(output)),row.outputHash,id+' archived content changed');
   inspect?.({book,course,id,run,row,plan,output});
   accepted.push({id,output});
  }
 }
 return accepted;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [source,destination]=process.argv.slice(2);
 if(!source)throw Error('Expected <material directory> [new output directory]');
 const accepted=replayChapters(source);
 assert.ok(accepted.length);
 for(const {id,output} of accepted)console.log(id,(output.nodes??output.slides).length,screenStudioDocument(output));
 if(destination){
  const dir=resolve(destination);
  mkdirSync(dir);
  writeFileSync(join(dir,'accepted.json'),JSON.stringify(accepted,null,2)+'\n',{flag:'wx'});
 }
}
