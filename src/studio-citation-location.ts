import type {MaterialAsset,DocumentSection} from './course-file-meta';
import type {LocalDocument} from './course-file-store';
import {courseChapterSections} from './course-files';
import {outlineChapters} from './studio-chapters';
import {chapterLabel} from './studio-outline-sources';

// Match the sampler's derived labels, never parse a page number out of a title.
// Keep the original PDF page indices. Only this Word preview uses chapter pages.
export async function locateStudioCitation(doc:LocalDocument,asset:MaterialAsset,target:string,signal:AbortSignal){
 if(asset.demo||asset.kind!=='pdf'&&asset.kind!=='docx')return;
 const sections=await courseChapterSections(doc,asset.kind,signal);
 signal.throwIfAborted();
 const labels=new Map<string,number>(),word:DocumentSection[]=[];
 let page=1,match=0;
 for(const {label,texts} of outlineChapters(sections,false)){
  const name=texts.some(text=>text.trim())?chapterLabel(label,labels):undefined;
  if(asset.kind==='pdf'){
   if(name===target)return {page};
   page+=texts.length;
  }else{
   word.push({label:name??label,text:texts.join('\n')});
   if(name===target)match=word.length;
  }
 }
 if(match)return {page:match,sections:word};
}
