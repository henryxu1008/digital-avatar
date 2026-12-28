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
