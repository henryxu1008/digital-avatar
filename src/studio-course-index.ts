import {Graph,alg} from '@dagrejs/graphlib';
import {coursePartSize,type CourseIndex} from '../shared/studio-course.mjs';
export type {CourseIndex} from '../shared/studio-course.mjs';

type Chapter=CourseIndex['chapters'][number];
type Link=CourseIndex['links'][number];
type Candidate={key:string;score:number;evidence:string};
type Input={material:string;section:string;texts:string[]};
const normalized=(s:string)=>s.normalize('NFKC').toLowerCase().trim();
const titleKey=(s:string)=>'title:'+normalized(s).replace(/\s+/gu,'');

// Numbered chapter labels, not file order, define references. In particular
// an excerpted textbook might start at 2.1 and only contain part of chapter 2.
function ordinal(value:string){
 const n=normalized(value).replaceAll('两','二').replaceAll('〇','零');
 if(/^[\d.]+$/u.test(n))return n.split('.').map(v=>Number(v)).join('.');
 if(/^[ivxlcdm]+$/u.test(n))return n;
 if(!/^[一二三四五六七八九零十百千]+$/u.test(n))return;
 let sum=0,digit=0;
 for(const c of n){
  const unit='十百千'.indexOf(c)+1;
  if(unit){sum+=(digit||1)*10**unit;digit=0}
  else digit=digit*10+'零一二三四五六七八九'.indexOf(c);
 }
 return String(sum+digit);
}
function numberKey(value:string,section:boolean){
 const n=ordinal(value);
 if(n)return (section||n.includes('.')?'section:':'chapter:')+n;
}
function labels(section:string){
 const label=normalized(section).replace(/\s*·\s*第\s*\d+(?:[–-]\d+)?\s*页$/u,'').replace(/\(\d+\)$/u,'').trim();
 const keys=new Set([titleKey(label)]);
 const m=/^(?:第\s*([\d.一二三四五六七八九十百千零〇两]+)\s*([章节])|(chapter|section)\s+([\divxlcdm]+(?:\.\d+)*)(?!\w)|(\d+(?:\.\d+)*)(?=[\s.、:)]|$))[\s.、:)-]*/u.exec(label);
 if(m){
  const key=numberKey(m[1]??m[4]??m[5],m[2]==='节'||m[3]==='section');
  if(key)keys.add(key);
  const title=label.slice(m[0].length);
  if(title)keys.add(titleKey(title));
 }
 return keys;
}

// Match explicit citations only. Decimal values, page numbers, figures,
// ordinary terms in the prose and the next chapter in the file are not links.
const numbered=/第\s*([0-9０-９.．一二三四五六七八九十百千零〇两]+)\s*([章节])(?:\s*第\s*([0-9０-９一二三四五六七八九十百千零〇两]+)\s*节)?|(?<![\w.．])([0-9０-９]+(?:[.．][0-9０-９]+)+)\s*节(?!点|省|能|约|拍|课|日)|\b(chapter|section)\s+(\d+(?:\.\d+)*|[ivxlcdm]+)\b/giu;
// Only the final space before an unquoted title is significant. Consuming
// the whole indentation at every candidate offset rescans it quadratically.
const named=/[《“「]([^》”」\r\n]{1,100})[》”」]|(?:参阅|参见|详见|先修(?:知识|章节)?[：:])(?:附录)?[ \t]*([^\s，。；、：:《“「（）()]{2,60})(?=\s|[，。；、）)]|$)|[ \t]([^\s，。；、：:《“「（）()]{2,60})[ \t]+一章/gu;
const boundary=/[。！？!?；;\r\n]/u;
function citation(text:string,start:number,end:number){
 let l=start,r=end;
 while(l>0&&start-l<80&&!boundary.test(text[l-1]))l--;
 while(r<text.length&&r-end<110&&!boundary.test(text[r]))r++;
 if(r<text.length&&boundary.test(text[r])&&!/[\r\n]/u.test(text[r]))r++;
 if(r-l>160)r=l+160;
 if(r<end){r=end;l=end-160}
 if(/[\uDC00-\uDFFF]/u.test(text[l]))l++;
 if(/[\uD800-\uDBFF]/u.test(text[r-1]))r--;
 return {evidence:text.slice(l,r).trim(),before:text.slice(l,start).trimEnd(),after:text.slice(end,r).trimStart()};
}
function rank(before:string,after:string){
 const left=before.split(/[，,]/u).at(-1)!.replace(/[《“「]$/u,'').trimEnd();
 if(/(?:无须|无需|不(?:能|可|应|再|必|需|依赖|要求|以|用|基于|使用)|并非|未依赖|下文|后文|后续|将(?:会)?在|[章节]将)[^：:]*$/u.test(left)||
    /^(?:并非|不是|不作为|不属于|(?:中[，,]?)?\s*(?:我们)?(?:将|还会|会在))/u.test(after))return 1;
 if(/^(?:先修|前置)(?:知识|要求|章节)?[：:]\s*(?:第[一二三四五六七八九十\d]+章[、及和与]\s*)+$/u.test(left))return 5;
 if(/(?:先修(?:课程|章节|知识|要求)?[：:]?|前置(?:知识|课程|要求)[：:]?|依赖(?:于)?|需(?:要)?先|先(?:学习|学会|掌握|理解|了解|阅读|熟悉)|(?:必须|需(?:要)?)(?:具备|掌握|理解))$/u.test(left)||
    /^(?:(?:是|为)本[章节]的?(?:先修|前置|基础)|(?:中?的)?(?:基础|前提)上|(?:中?的[^，,。]{1,16})?为(?:基础|前提))/u.test(after))return 5;
 if(/(?:基于|沿用|复用|使用|应用|运用|利用|继承|遵循|调用|引入|封装|参照|替换为|回到|取自|依据|根据)\s*$/u.test(left)||
    /(?:掌握了|遵循|使用|改用|沿用|复用|又有了)[^（(]{1,24}[（(]$/u.test(left)||
    /由$/u.test(left)&&/^(?:可知|可得|所得|推导|中证明)/u.test(after))return 4;
 if(/(?:参阅|参考|回顾|回想|见)$/u.test(left))return 3;
 return 2;
}

// Limit retained candidates per chapter. A forward reference may only be
// resolved after later materials arrive. Never keep a slice of a large input.
function candidates(texts:string[]){
 const saved=new Map<string,Candidate>();
 for(const text of texts){
  function offer(key:string|undefined,m:RegExpMatchArray,quoted=false,skip=0){
   if(!key||m.index===undefined||m[0].length>140)return;
   const {evidence,before,after}=citation(text,m.index+skip,m.index+m[0].length);
   const score=rank(before,after);
   if(quoted&&score<3&&!/(?:在|见|读|以|学习|阅读)$/u.test(before)&&!/^(?:一[章节]|中|[章节])/u.test(after))return;
   if((saved.get(key)?.score??0)>=score)return;
   if(!saved.has(key)&&saved.size>=12){
    let weakest:Candidate|undefined;
    for(const item of saved.values())if(!weakest||item.score<weakest.score)weakest=item;
    if(!weakest||weakest.score>=score)return;
    saved.delete(weakest.key);
   }
   saved.set(key,{key,score,evidence});
  }
  for(const m of text.matchAll(numbered)){
   if(m[0].length>140)continue;
   const value=m[3]?ordinal(m[1])+'.'+ordinal(m[3]):m[1]??m[4]??m[6];
   offer(numberKey(value,m[2]==='节'||m[5]?.toLowerCase()==='section'),m);
  }
  for(const m of text.matchAll(named)){
   const title=m[1]??m[2]??m[3];
   offer(titleKey(title),m,!!m[1],m[2]?m[0].length-title.length:0);
  }
 }
 return structuredClone([...saved.values()].sort((a,b)=>b.score-a.score));
}

// graphlib's recursive SCC traversal can overflow on a 20k-chapter chain.
// Peel off the acyclic prefix iteratively, then isolate conflicting groups.
function resolveCycles(links:Link[]){
 if(!links.some(l=>l.kind==='requires'&&l.from>l.to))return;
 const graph=new Graph({directed:true});
 for(const link of links)if(link.kind==='requires')graph.setEdge(String(link.from),String(link.to));
 const ready=graph.sources();
 for(const id of ready){
  const next=graph.successors(id)!;
  graph.removeNode(id);
  for(const n of next)if(!graph.inEdges(n)?.length)ready.push(n);
 }
 if(!graph.nodeCount())return;
 // For an exceptionally large unresolved cycle retain course order rather
 // than risking recursive traversal. References still carry their evidence.
 const groups=graph.nodeCount()<=512?alg.findCycles(graph):[graph.nodes()];
 const cycle=new Map<number,number>();
 groups.forEach((nodes,i)=>nodes.forEach(id=>cycle.set(Number(id),i)));
 for(const edge of links)
  if(edge.from>edge.to&&cycle.has(edge.from)&&cycle.get(edge.from)===cycle.get(edge.to))edge.kind='reference';
}

export function createCourseIndex(){
 const chapters:Chapter[]=[],pending:Candidate[][]=[];
 const local=new Map<string,Map<string,number>>(),global=new Map<string,number>();
 function add({material,section,texts}:Input){
  if(!texts.some(text=>text.trim()))return;
  const id=chapters.length+1,part=Math.ceil(id/coursePartSize);
  // Derive lookup keys from the detached label as Word titles may otherwise
  // retain the backing store of the entire document until finish().
  const chapter=structuredClone({id,part,material,section});
  chapters.push(chapter);
  pending.push(candidates(texts));
  const book=local.get(chapter.material)??new Map<string,number>();
  local.set(chapter.material,book);
  for(const key of labels(chapter.section))for(const lookup of [book,global])
   lookup.set(key,lookup.has(key)?0:id);
 }
 function resolve(book:Map<string,number>,key:string):number|undefined{
  // Unqualified chapter numbers belong to the current book first. A
  // quoted title shared by several books needs more than the title alone.
  const exact=key.startsWith('title:')?global.get(key):book.get(key)??global.get(key);
  if(exact!==undefined)return exact||undefined;
  // A reference to 3.1.2.2 belongs to 3.1 only if its more specific
  // section was not indexed. Never collapse 3.1 to the whole chapter 3.
  if(key.startsWith('section:')&&key.indexOf('.')!==key.lastIndexOf('.'))
   return resolve(book,key.slice(0,key.lastIndexOf('.')));
 }
 function finish():Omit<CourseIndex,'repeats'>{
  const links:Link[]=[];
  for(const {id:to,material} of chapters){
   const book=local.get(material)!,seen=new Set<number>();
   for(const {key,score,evidence} of pending[to-1]){
    const from=resolve(book,key);
    if(!from||from===to||seen.has(from))continue;
    seen.add(from);
    links.push({from,to,kind:score>=4?'requires':'reference',evidence});
    if(seen.size===3)break;
   }
  }
  resolveCycles(links);
  return {chapters:structuredClone(chapters),links};
 }
 return {add,finish};
}
