import type {PDFDocumentProxy} from 'pdfjs-dist';
import type {DocumentSection} from './course-file-meta';

export type ChapterSection=DocumentSection&{chapter?:string;chapterId?:number};

// Studio citations have a 150 UTF-16 unit limit. Keep the page range intact.
function citation(title:string,suffix=''){
 const value=title.replace(/\s+/g,' ').trim(),limit=150-suffix.length;
 const end=/[\uD800-\uDBFF]/.test(value[limit-1]??'')?limit-1:limit;
 return value.slice(0,end).trimEnd()+suffix;
}

const child=(e:Element|undefined,name:string)=>e&&Array.from(e.children).find(n=>n.localName===name);
const attr=(e:Element|undefined,name='val')=>e?.getAttributeNS(e.namespaceURI,name)??e?.getAttribute(name)??'';
function explicitLevel(properties?:Element){
 const value=attr(child(properties,'outlineLvl'));
 return /^[0-9]$/.test(value)?Number(value):undefined;
}
function headingLevel(name:string){
 const match=/^(?:heading|标题)\s*([1-9])$/i.exec(name.trim());
 return match?Number(match[1])-1:undefined;
}

function paragraphLevel(styles?:Document){
 // Word can use opaque or localized style IDs. Resolve paragraph styles
 // through basedOn, including explicit body level 9 and cyclic definitions.
 const rules=new Map<string,number|string>();
 for(const style of styles?.getElementsByTagNameNS('*','style')??[]){
  const id=attr(style,'styleId'),type=attr(style,'type');
  if(!id||type&&type!=='paragraph')continue;
  const level=explicitLevel(child(style,'pPr'))??headingLevel(attr(child(style,'name')))??headingLevel(id);
  rules.set(id,level??attr(child(style,'basedOn')));
 }
 return (paragraph:Element)=>{
  const properties=child(paragraph,'pPr'),direct=explicitLevel(properties);
  if(direct!==undefined)return direct;
  let id=attr(child(properties,'pStyle'));
  if(!id)return 9;
  const cached=rules.get(id);
  if(typeof cached==='number')return cached;
  const path=new Set<string>();
  let level=9;
  while(id&&!path.has(id)){
   path.add(id);
   const rule=rules.get(id)??headingLevel(id);
   if(typeof rule==='number'){level=rule;break}
   id=rule??'';
  }
  for(const key of path)rules.set(key,level);
  return level;
 };
}

export function wordChapters(sections:DocumentSection[],paragraphs:Element[],text:(p:Element)=>string,styles?:Document):ChapterSection[]{
 const body=sections[0];
 if(sections.length!==1||body.label!=='文档正文')return sections;
 const levelOf=paragraphLevel(styles);
 const levels=Array.from({length:9},()=>[] as {start:number;title:string}[]);
 let cursor=0;
 for(const paragraph of paragraphs){
  const value=text(paragraph);
  if(!value)continue;
  // Reuse the stored text, including all headings and introductory material.
  // Never substitute new text if an older importer used different boundaries.
  if(cursor){
   if(body.text[cursor]!=='\n')return sections;
   cursor++;
  }
  if(!body.text.startsWith(value,cursor))return sections;
  const level=levelOf(paragraph);
  if(level<9&&value.trim())levels[level].push({start:cursor,title:citation(value)});
  cursor+=value.length;
 }
 const chapters=levels.find(level=>level.length>=2);
 if(cursor!==body.text.length||!chapters)return sections;
 const result:ChapterSection[]=[];
 if(chapters[0].start)result.push({label:body.label,text:body.text.slice(0,chapters[0].start-1)});
 for(const [i,{start,title}] of chapters.entries()){
  const end=chapters[i+1]?.start;
  result.push({label:title,chapter:title,chapterId:i+1,text:body.text.slice(start,end===undefined?undefined:end-1)});
 }
 return result;
}

export async function pdfChapters(sections:DocumentSection[],pdf:PDFDocumentProxy,signal?:AbortSignal):Promise<ChapterSection[]>{
 signal?.throwIfAborted();
 if(sections.length>pdf.numPages||sections.some((section,i)=>section.label!=='第 '+(i+1)+' 页'))return sections;
 let level=await pdf.getOutline();
 signal?.throwIfAborted();
 // A PDF can wrap its entire table of contents in a single book bookmark.
 // Only use a level with multiple unambiguous, local, indexed page starts.
 while(level?.length){
  const starts=new Map<number,string>();
  let ambiguous=false;
  for(const {title,dest} of level){
   signal?.throwIfAborted();
   if(!dest||!title.trim())continue;
   try{
    const [ref]=typeof dest==='string'?await pdf.getDestination(dest)??[]:dest;
    if(ref==null)continue;
    const index=typeof ref==='number'?ref:await pdf.getPageIndex(ref);
    if(!Number.isInteger(index)||index<0||index>=sections.length||index>=pdf.numPages)continue;
    if(starts.has(index)&&starts.get(index)!==title){ambiguous=true;break}
    starts.set(index,title);
   }catch{/* A stale destination does not invalidate other bookmarks. */}
  }
  signal?.throwIfAborted();
  if(!ambiguous&&starts.size>=2){
   const ordered=[...starts.keys()].sort((a,b)=>a-b);
   const result:ChapterSection[]=sections.slice();
   for(const [i,start] of ordered.entries()){
    const end=ordered[i+1]??sections.length;
    const range=start+1===end?String(end):(start+1)+'–'+end;
    const chapter=citation(starts.get(start)!,' · 第 '+range+' 页');
    for(let page=start;page<end;page++)result[page]={...sections[page],chapter,chapterId:i+1};
   }
   return result;
  }
  level=level.flatMap(item=>item.items);
 }
 return sections;
}
