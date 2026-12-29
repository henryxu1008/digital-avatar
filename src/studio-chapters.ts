import type {ChapterSection} from './course-file-chapters';

// Legacy Word imports only have paragraph breaks. Require a line of its own
// and a delimiter after the chapter number, so prose like “第一章介绍了…” stays put.
function heading(line:string){
 const markdown=/^#{1,6}[ \t]+(.+)$/.exec(line);
 if(markdown)return markdown[1].replace(/[ \t]+#+$/,'').trim();
 if(/[。！？；.!?;]$|[… .]{2,}\d+$/.test(line))return;
 if(/^(?:第\s*[\d０-９零〇一二三四五六七八九十百千两]+\s*章|chapter\s+(?:\d+|[ivxlcdm]+))(?:$|[\s:：、.．—–-]+\S)/i.test(line))
  return line;
}

function* splitWord(section:ChapterSection){
 const {text}=section;
 let label='',start=0,multiple=false;
 for(const line of text.matchAll(/[^\n\r]+/g)){
  const value=line[0].trim();
  if(!value||value.length>150)continue;
  const next=heading(value);
  if(!next)continue;
  // As with styled Word chapters, keep a preface separate. Wait for a
  // second heading before changing an existing single-section citation.
  if(label){
   if(!multiple&&start)yield {label:section.label,text:text.slice(0,start)};
   multiple=true;
   yield {label,text:text.slice(start,line.index)};
  }
  label=next;
  start=line.index;
 }
 if(multiple)yield {label,text:text.slice(start)};
 else yield section;
}

export function* outlineChapters(sections:ChapterSection[],legacy:boolean){
 let current:{label:string;id?:number;texts:string[]}|undefined;
 for(const section of sections){
  const {chapter,chapterId,label,text}=section;
  if(!legacy&&chapter){
   if(current&&current.id===chapterId&&current.label===chapter){
    current.texts.push(text);
    continue;
   }
   if(current)yield current;
   // Keep exact page boundaries for citations, even when a PDF bookmark
   // groups several pages under the same chapter and page range.
   current={label:chapter,id:chapterId,texts:[text]};
   continue;
  }
  if(current){yield current;current=undefined}
  if(!legacy&&sections.length===1&&label==='文档正文'){
   for(const part of splitWord(section))yield {label:part.label,texts:[part.text]};
  }else yield {label,texts:[text]};
 }
 if(current)yield current;
}
