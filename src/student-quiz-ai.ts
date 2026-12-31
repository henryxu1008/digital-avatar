import {responseParts,validStructuredAnswer} from '../shared/question-types.ts';
import type {StudioQuestion} from '../shared/studio-batch.mjs';
export type {StudentQuizType} from '../shared/studio-batch.mjs';
import type {StudioSource as QuizSource} from '../shared/studio-batch.mjs';

type SourceFile={name:string;assetId:string;sections:{label:string;text:string}[]};
type SampleFile=Pick<SourceFile,'name'|'assetId'>&{samples:Omit<QuizSource,'id'>[]};
function samples(f:SourceFile,focus?:string){
  const chunks=f.sections.flatMap(section=>{
   const text=section.text.trim();if(!text)return [];
   const parts:{material:string;section:string;text:string}[]=[];
   for(let i=0;i<text.length;i+=700)parts.push({material:f.name,section:section.label.slice(0,150),text:text.slice(i,i+700)});
   return parts;
  });
  if(focus?.trim()){
   const term=focus.trim(),score=(c:typeof chunks[number])=>(c.section.includes(term)?4:0)+(c.text.includes(term)?2:0);
   const ranked=[...chunks].sort((a,b)=>score(b)-score(a));
   if(score(ranked[0]||{section:'',text:'',material:''})>0)return ranked.slice(0,12);
  }
  return chunks.length<=12?chunks:Array.from({length:12},(_,i)=>chunks[Math.round(i*(chunks.length-1)/11)]);
}
// Detach small slices from the backing strings of large files before the next
// file is loaded. Retain the original sampling and plan digest on reconnect.
export function sampleQuizFile(file:SourceFile,focus?:string):SampleFile{
 return {name:file.name,assetId:file.assetId,samples:structuredClone(samples(file,focus))};
}
export function quizSources(files:(SourceFile|SampleFile)[],focus?:string):QuizSource[]{
 const rows=files.map(f=>'samples' in f?f.samples:samples(f,focus));
 const selected:Omit<QuizSource,'id'>[]=[];
 for(let i=0;i<12&&selected.length<12;i++)for(const row of rows)if(row[i]&&selected.length<12&&!selected.some(x=>x.material===row[i].material&&x.text===row[i].text))selected.push(row[i]);
 return selected.map((s,i)=>({...s,id:'D'+(i+1)}));
}

type Choice=Pick<StudioQuestion,'type'|'options'|'answer'|'correctAnswers'>;

// Upstream stores the text of selected options as a JSON array. Keep it
// structured (an option may itself contain the Chinese list separator).
export function studioAnswered(q:Choice,value?:string):value is string{
 return !!value&&validStructuredAnswer({type:q.type??'单选题',options:q.options},value)&&
  (q.type!=='多选题'||responseParts(value).length>=2);
}
export function studioCorrect(q:Choice,value?:string){
 if(!studioAnswered(q,value))return false;
 if(q.type!=='多选题')return value===q.answer;
 const selected=responseParts(value),expected=q.correctAnswers;
 return !!expected&&expected.length===selected.length&&selected.every(answer=>expected.includes(answer));
}
export function studioAttempt(q:Choice,value?:string){
 if(!studioAnswered(q,value))return;
 if(q.type!=='多选题'){
  const correct=q.options.indexOf(q.answer);
  return correct<0?undefined:{selected:q.options.indexOf(value),correct};
 }
 const correctAnswers=q.correctAnswers?.map(answer=>q.options.indexOf(answer));
 if(!correctAnswers||correctAnswers.length<2||correctAnswers.some(index=>index<0)||new Set(correctAnswers).size!==correctAnswers.length)return;
 const indexes=responseParts(value).map(answer=>q.options.indexOf(answer));
 return {type:q.type,selected:-1,correct:-1,correctAnswers,submittedAnswer:JSON.stringify(indexes),isCorrect:studioCorrect(q,value)};
}
