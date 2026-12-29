import {inferredUses} from './studio-semantic-uses.ts';
import type {CourseIndex,SemanticTerm} from '../shared/studio-course.mjs';
export type {SemanticTerm} from '../shared/studio-course.mjs';
type Mention=SemanticTerm['mentions'][number];
type Group={name:string;aliases:Map<string,string>;definitions:Map<number,Mention>};

const marker=/(?:又称(?:为)?|亦称(?:为)?|也称(?:为)?|又名|又叫(?:作)?|也叫(?:作)?|简称(?:为)?|缩写(?:为)?|别名为)/u;
const han=/\p{Script=Han}/u;
const acronym=/^[A-Z]{2,12}$/u;
const english=/^[A-Za-z]{2,}(?:[ -][A-Za-z]+){0,7}$/u;
const mixed=/^(?:[a-zA-Z]+[ -]?)?[\p{Script=Han}]{2,12}$/u;
const rejected=/^(?:此|例如|比如|如下|参考|详见|参见|见图|注释|注意|其中|本章|这里|我们|它|也就是|如果|用于|不是|并非|不应|没有|无须|不需要|不要)|[的地得了与和或为是在用中]$|^(?:实现|附录|概念|输入|输出|方法|数据|名称|应用|案例|示例|例子|练习|公式|错误|常用|可选|必选|推荐|重要|重点|简称|别名|参数|注意事项|用途|说明|区别|例如|默认|optional|example|examples|default|note|deprecated|true|false|null|none|and|or|etc|TODO)$/iu;
const clean=(s:string)=>s.trim().replace(/^[“‘「《"']|[”’」》"']$/gu,'').trim();
const key=(s:string)=>acronym.test(s)?s:s.normalize('NFC').replace(/\s+/gu,' ').toLowerCase();

// Apply the glossary's identifier and case rules to saved reading suggestions.
// The original sampler and its digest also cover historical paid documents.
export function matchesAcronymUse(uses:string,source:string){
 if(!acronym.test(uses.toUpperCase()))return true;
 const operand=key(uses);
 return (source.match(/[A-Za-z0-9_]+/gu)??[]).some(word=>key(word)===operand);
}

function valid(s:string){
 return s.length>=2&&s.length<=64&&!rejected.test(s)&&
  !/^(?:而|将|这|对于|根据|在|个|第|当|代码|如何|希望|然后|最后|目前|该|其他|运行|可能|可以|多个|使用|比如|许多|一些|最小化|最大化|了|使|用)|(?:参数|列表|部分|一致|情况|之前|之后|时|开始|程序设计语言)$/u.test(s)&&
  (mixed.test(s)||english.test(s));
}
function head(prefix:string){
 // Keep the actual spelling. Strip only short, local prose cues and never
 // cross punctuation to turn an earlier noun into a definition.
 const value=prefix.replace(/[（(，,：:\s]+$/u,'').split(/[。！？.!?；;，,：:、()（）\r\n]/u).at(-1)!.trim();
 if(/(?:不(?:是|应|可|能|得|宜)?|并非|未|不可将|不能将|并不|并没有|不得称|而非)/u.test(value))return '';
 const quoted=/[《“「"]([^》”」"]{2,64})[》”」"]$/u.exec(value);
 if(quoted)return quoted[1];
 const phrase=clean(value.split(/(?:被称为|称为|称作|这就是|这种|所谓|引入|使用|介绍|讨论|支持|这里的|例如|采用|得到|建立|通过|计算|定义|考虑|比较|理解|以及|包括|加入|研究|一个|一种|一些|本节|本章|以便|多个|演示|映射为|生成|将其|即为其|接上|纠正|[的是与和或及于而按])/u).at(-1)!.replace(/^即/u,''));
 // In "数据交换格式 JSON (JavaScript Object Notation)" the acronym,
 // not the entire preceding clause, is the English expansion's partner.
 return /(?:^|\s)([A-Z]{2,12})$/u.exec(phrase)?.[1]??phrase;
}
function expands(short:string,full:string){
 if(!acronym.test(short)||!english.test(full)||!full.includes(' '))return false;
 const initials=full.split(/[ -]+/u).map(w=>w[0]+w.slice(1).replace(/[^A-Z]/gu,'')).join('').toUpperCase();
 return initials===short;
}
function equivalents(left:string,body:string,explicit:boolean){
 if(!valid(left)||/[0-9０-９%‰=\\{}]|(?:不是|并非|不等于|不可称|不能称|并不|而非|不叫)/u.test(body))return [];
 if(!explicit&&!marker.test(body)){
  // Comma-separated arguments, parenthetical asides and code class names
  // are not translations. A second bare component must be a short form.
  if(/[；;、]|^或/u.test(body)||/[，,]/u.test(body)&&!/[，,]\s*[A-Z][A-Za-z]{1,10}$/u.test(body))return [];
  if(han.test(left)&&!english.test(body.split(/[，,]/u)[0].trim()))return [];
 }
 const values=[left];
 for(const chunk of body.split(/[，,；;]/u)){
  const part=clean(chunk);
  const declared=explicit||marker.test(part);
  const names=part.replace(marker,'').replace(/^(?:英文(?:名)?|中文(?:名)?|英文缩写)[：:]?/u,'').split(/或|、/u);
  for(const word of names){
   const alias=clean(word);
   if(!valid(alias)||key(alias)===key(left)||/^(?:目标|代价|例如|等等)$/u.test(alias))continue;
   if(!declared){
    // Bare parentheses are only a bilingual gloss, a conventional acronym
    // or an English expansion. Reject examples, arguments and asides.
    if(acronym.test(left)&&!expands(left,alias)&&!han.test(alias))continue;
    if(english.test(left)&&english.test(alias)&&!expands(left,alias)&&!expands(alias,left))continue;
    if(han.test(left)&&han.test(alias))continue;
    if(han.test(left)&&!acronym.test(alias)&&(!english.test(alias)||alias.length<4||
     values.length===1&&!alias.includes(' ')&&/[A-Z]/u.test(alias)))continue;
   }
   values.push(alias);
  }
 }
 return values;
}
function excerpt(text:string,start:number,end:number){
 let a=start,b=end;
 const stop=/[。！？；\n\r]/u;
 while(a>0&&b-a<160&&start-a<48&&!stop.test(text[a-1]))a--;
 while(b<text.length&&b-a<160&&!stop.test(text[b-1]))b++;
 if(/[\udc00-\udfff]/u.test(text[a]))a++;
 if(/[\ud800-\udbff]/u.test(text[b-1]))b--;
 return text.slice(a,b).trim();
}

export function createSemanticTerms(){
 const groups=new Map<string,Group>(),samples=new Map<number,string[]>();
 let last=0,units=0;
 function define(chapter:number,text:string,start:number,end:number,values:string[]){
  const names=new Map(values.map(v=>[key(v),v]));
  if(names.size<2)return;
  const name=values.find(s=>han.test(s))??values.find(s=>!acronym.test(s))??values[0];
  const id=key(name);
  if(!groups.has(id)&&groups.size>=1000||end-start>160)return;
  const group=groups.get(id)??{name:structuredClone(name),aliases:new Map<string,string>(),definitions:new Map<number,Mention>()};
  for(const [k,v] of names)if(k!==id&&group.aliases.size<8)group.aliases.set(k,structuredClone(v));
  if(group.definitions.size<16&&!group.definitions.has(chapter))
   group.definitions.set(chapter,structuredClone({chapter,term:name,evidence:excerpt(text,start,end)}));
  groups.set(id,group);
 }
 function extract(chapter:number,text:string){
  let remaining=256;
  const pattern=new RegExp('[（(]([^（）()\\n\\r]{2,100})[）)]|'+marker.source,'gu');
  for(const m of text.matchAll(pattern)){
   if(!--remaining)break;
   const prefix=text.slice(Math.max(0,m.index-80),m.index);
   const left=head(prefix);
   if(!left||m[1]&&/[，,：:]\s*$/u.test(prefix))continue;
   const at=m.index+m[0].length;
   const body=m[1]??text.slice(at,at+64).split(/[，,。！？.!?；;()（）\r\n]/u)[0];
   const values=equivalents(left,body,!m[1]);
   if(values.length<2)continue;
   const start=m.index-prefix.length+prefix.lastIndexOf(left);
   define(chapter,text,start,m[1]?at:at+body.length,structuredClone(values));
  }
 }
 function add(id:number,section:string,texts:string[]){
  if(!Number.isSafeInteger(id)||id<=last)throw new RangeError('Invalid chapter order');
  last=id;
  if(id>20_000)return;
  const title=section.slice(0,150).replace(/^(?:第\s*[\d一二三四五六七八九十百千零〇两]+\s*[章节]|(?:chapter\s+)?\d+(?:\.\d+)*\b)[\s.:：、-]*/iu,'');
  extract(id,title);
  // Hold bounded windows for the reverse pass, so an acronym defined late
  // can also match an earlier lesson. Never retain a source's backing store.
  const windows=[section.slice(0,150)];
  let scan=32_768,keep=Math.min(4096,8_000_000-units-(20_000-id)*160);
  for(const raw of texts){
   if(scan<=0)break;
   const text=raw.slice(0,scan);
   scan-=text.length;
   extract(id,text);
   if(keep>0&&text){
    const part=text.slice(0,keep);
    windows.push(part);
    keep-=part.length;
    units+=part.length;
   }
  }
  samples.set(id,structuredClone(windows));
 }
 function finish():SemanticTerm[]{
  // A short form must have one unambiguous owner across the whole course.
  const owners=new Map<string,Group|null>();
  for(const group of groups.values())for(const id of [key(group.name),...group.aliases.keys()])
   owners.set(id,owners.has(id)&&owners.get(id)!==group?null:group);
  const terms=new Map<Group,SemanticTerm>(),dictionary=new Set<string>();
  for(const g of groups.values()){
   const aliases=[...g.aliases.values()].filter(s=>owners.get(key(s))===g);
   if(!aliases.length||!owners.get(key(g.name)))continue;
   terms.set(g,{name:g.name,aliases,mentions:[...g.definitions.values()]});
   for(const word of [g.name,...aliases])dictionary.add(word);
  }
  if(!dictionary.size)return [];
  // The accepted vocabulary contains letters, spaces and hyphens only.
  // Prefer a full phrase to its prefixes and don't match AI inside TRAIN.
  const words=[...dictionary].sort((a,b)=>b.length-a.length).map(s=>
   (/^[a-z]/iu.test(s)?'(?<![A-Za-z0-9_])':'')+s+(/[a-z]$/iu.test(s)?'(?![A-Za-z0-9_])':'')
  );
  // Bound the size of each compiled expression as well as the source windows.
  const patterns:RegExp[]=[];
  for(let i=0;i<words.length;i+=400)patterns.push(new RegExp(words.slice(i,i+400).join('|'),'giu'));
  for(const [chapter,windows] of samples){
   for(const text of windows)for(const pattern of patterns)for(const match of text.matchAll(pattern)){
    const term=match[0],owner=owners.get(key(term));
    const item=owner&&terms.get(owner);
    if(!item||item.mentions.length>=16||item.mentions.some(m=>m.chapter===chapter))continue;
    item.mentions.push({chapter,term,evidence:excerpt(text,match.index,match.index+term.length)});
   }
  }
  const result=[...terms.values()].filter(t=>t.mentions.length);
  for(const t of result)t.mentions.sort((a,b)=>a.chapter-b.chapter);
  return structuredClone(result.sort((a,b)=>b.mentions.length-a.mentions.length).slice(0,500));
 }
 return {add,finish,uses:(index:CourseIndex)=>inferredUses(index,samples)};
}
