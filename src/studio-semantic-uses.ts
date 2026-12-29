import type {CourseIndex,SemanticPair} from '../shared/studio-course.mjs';

const name=(value:string)=>value.replace(/^(?:第\s*[\d一二三四五六七八九十百千零〇两]+\s*[章节]|(?:chapter\s+)?\d+(?:\.\d+)*\b)[\s.:：、-]*/iu,'').trim();
const cue=/(?:使用|借助|利用|基于|沿用|继承|依赖于?|改进了|扩展了|用到|由|根据|采用)\s*|(?:\b(?:based on|depends? on|builds? on|computed (?:from|using)|uses?|using|derived from|extensions? of|(?:limitations?|problems?|drawbacks?|improvements?) (?:of|over)|(?:weighted |harmonic |geometric |arithmetic )*(?:mean|average|sum|product|ratio) of)\s+)(?:the\s+)?/giu;
const negative=/(?:不|无须|无需|并非|禁止|不可|不能|未|\b(?:no|not|never|without|cannot))[^。！？；.\n]{0,14}$/iu;

// A title or an explicit bilingual definition can supply an earlier reading
// for a named operand. The match is a private recommendation, never a
// prerequisite used to reorder model output.
export function inferredUses(index:CourseIndex,windows:Map<number,string[]>){
 const definitions=new Map<string,{id:number;quote:string}|null>();
 function record(text:string,id:number,quote:string){
  const key=text.trim().toLowerCase();
  if(key.length>64||!/(?:[\p{Script=Han}]{3}|[a-z]{5}|^[a-z]{2,5}$)/u.test(key)||
     /^(?:model|models|training|definition|table|section|sample|examples?|data|方法|概念|基本概念|注意事项)$/iu.test(key))return;
  const present=definitions.get(key);
  if(present===null)return;
  if(present&&present.id!==id){definitions.set(key,null);return}
  definitions.set(key,{id,quote});
 }
 for(const ch of index.chapters)record(name(ch.section),ch.id,ch.focus||ch.section);
 for(const group of index.terms??[]){
  const all=[group.name,...group.aliases];
  for(const mention of group.mentions){
   const text=mention.evidence.toLowerCase();
   if(all.filter(s=>text.includes(s.toLowerCase())).length<2)continue;
   for(const key of all)if(text.includes(key.toLowerCase()))record(key,mention.chapter,mention.evidence);
  }
 }
 const result:SemanticPair[]=[];
 const blocked=new Set(index.links.filter(t=>t.kind==='requires').map(t=>[t.from,t.to].sort().join('/')));
 for(const [to,parts] of windows){
  const chapter=index.chapters[to-1];
  if(!chapter||to===1)continue;
  const seen=new Set<number>();
  let limit=48;
  for(const text of parts.slice(1))for(const m of text.matchAll(cue)){
   if(seen.size>=2||--limit<0)break;
   const at=m.index!+m[0].length;
   const before=text.slice(Math.max(0,m.index!-90),m.index);
   if(negative.test(before))continue;
   const fragment=text.slice(at,at+64);
   for(let n=fragment.length;n>=2;n--){
    const uses=fragment.slice(0,n);
    if(!/\p{L}$/u.test(uses)||/[a-z]$/iu.test(uses)&&/^[\w]/u.test(text[at+n]??''))continue;
    const key=uses.toLowerCase();
    if(!definitions.has(key))continue;
    const source=definitions.get(key);
    if(!source||source.id>=to||seen.has(source.id)||blocked.has([source.id,to].sort().join('/')))break;
    const from=source.id,term=name(index.chapters[from-1].section),other=name(chapter.section);
    const first=before.split(/[。！？\n]/u).at(-1)!;
    const last=text.slice(at+n,at+n+80).split(/(?<=[。！？\n])/u)[0];
    const right=(first+m[0]+uses+last).trim().replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/gu,'');
    if(!text.includes(right)||/[?？]$/u.test(right))break;
    seen.add(from);
    result.push({from,to,kind:'infer',left:source.quote,right,term,other,uses,
     reason:'原文使用了“'+uses+'”，可先核对前文中的定义或方法。'});
    if(result.length>=500)return result;
    break;
   }
  }
 }
 return result;
}
