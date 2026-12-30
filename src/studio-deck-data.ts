import type {StudioOutput} from './studio-tasks.ts';
import {slideLessonTopics} from './studio-outline.ts';

// Old/public decks have only cards. Never infer measurements or a hierarchy
// from their rendered text, or mix an edited card with a stale v2 projection.
function page(output:StudioOutput,index:number){
 const {cards,slides}=output;
 if(output.kind!=='课件PPT'||!Array.isArray(slides)||!Array.isArray(cards)||
    slides.length!==cards.length||!Number.isInteger(index))return;
 const slide=slides[index],card=cards[index];
 if(!slide||!card||!/^K(?:[1-9]|1[0-6])$/.test(slide.topic)||slide.heading!==card.heading||
    !Array.isArray(slide.bullets)||!slide.bullets.length||slide.bullets.length>5||
    slide.bullets.some(b=>typeof b!=='string'||!b.trim()||b.length>80||/[\r\n]/u.test(b))||
    slide.bullets.join('\n')!==card.text||typeof card.evidence!=='string'||!card.evidence.trim()||card.evidence.length>500)return;
 return {slide,evidence:card.evidence};
}

function fits(text:string,limit:number){
 let width=0;
 for(const c of text)width+=/^[ -~]$/u.test(c)?1:2;
 return width<=limit;
}

// Evidence verification elsewhere allows conversions. A chart is stricter:
// each bar must have a direct, unambiguous record with the very same unit.
const counts=new Set('人 名 位 个 次 件 份 票 例 户 项 台 本 所'.split(' '));
const units=new Set('% ‰ 万人 元 万元 亿元 美元 分 学分 课时 学时 小时 分钟 秒 天 千克 公斤 克 毫克 米 厘米 毫米 千米 公里 kg g mg m cm mm km'.split(' '));
const uncertain=/[约估拟猜或近<>≥≤~≈±]|预测|预期|预计|可能|假设|推测|大致|左右|上下|以上|以下|以内|至少|至多|最[多少高低]|上限|下限|超过|不足|不到|[高低大小多少]于|(?:零|〇|[一二三四五六七八九]){4}年|\b(?:approx|about|over|under|estimated|expected|forecast|minimum|maximum)\b/iu;
const entry=/^([\p{L}][\p{L}\p{M} ]*?)\s*(:|为|是|占|=|\s)\s*((?:0|[1-9]\d*)(?:\.\d+)?)\s*([^\s\d]+)$/u;
function datum(line:string,quote=false){
 const match=entry.exec(line.trim().replace(/ +/gu,' ').replace(/[。;]$/u,''));
 if(!match||(!quote&&match[2]!==':'))return;
 const [,label,,raw,unit]=match;
 if(!fits(label,16)||raw.length>8||!units.has(unit)&&!counts.has(unit))return;
 const value=Number(raw);
 if(counts.has(unit)&&!Number.isInteger(value))return;
 return {label,value,unit};
}

export function slideChart(output:StudioOutput,index:number):{labels:string[];values:number[];unit:string}|undefined{
 const selected=page(output,index);
 if(!selected)return;
 const {slide,evidence}=selected;
 if(slide.bullets.length<2)return;
 if(output.outline){
  if(!Array.isArray(output.outline))return;
  const matches=output.outline.filter(t=>t?.id===slide.topic);
  if(matches.length!==1||matches[0].evidence!==evidence)return;
 }
 // NFKC is useful for full-width punctuation and digits, but must never
 // turn a superscript or circled footnote into another decimal digit.
 if([evidence,...slide.bullets].some(text=>/[\p{Nl}\p{No}]/u.test(text)))return;
 const quote=evidence.normalize('NFKC'),bullets=slide.bullets.map(b=>b.normalize('NFKC'));
 if(uncertain.test([slide.heading,quote,...bullets].join('\n')))return;
 const facts=new Map<string,{value:number;unit:string}>();
 for(const part of quote.split(/[,、;。\r\n]/u)){
  if(!/\d/.test(part))continue;
  // A caption may precede the first record, e.g. “调查结果：甲组：42%”.
  const row=datum(part.replace(/^[^:\d]+:(?=[^:]+:)/u,''),true);
  if(!row||facts.has(row.label))return;
  facts.set(row.label,row);
 }
 const labels:string[]=[],values:number[]=[];
 let unit='';
 for(const bullet of bullets){
  const row=datum(bullet);
  if(!row||labels.includes(row.label)||(unit&&unit!==row.unit))return;
  const fact=facts.get(row.label);
  if(!fact||fact.unit!==row.unit||fact.value!==row.value)return;
  unit=row.unit;
  labels.push(row.label);
  values.push(row.value);
 }
 return {labels,values,unit};
}

export function slideBranch(output:StudioOutput,index:number):{heading:string;parent:number|null;active:boolean}[]{
 const {outline,slides}=output,current=page(output,index);
 if(!current||!Array.isArray(outline)||!slides||outline.length<3||outline.length>16)return [];
 const byId=new Map<string,typeof outline[number]>(),headings=new Set<string>();
 for(const [i,topic] of outline.entries()){
  if(!topic||topic.id!=='K'+(i+1)||(i===0?topic.parent!==null:!topic.parent||!byId.has(topic.parent))||
     typeof topic.heading!=='string'||!topic.heading.trim()||/[\r\n]/u.test(topic.heading))return [];
  const key=topic.heading.normalize('NFKC').replace(/\s+/gu,'');
  if(headings.has(key))return [];
  headings.add(key);
  byId.set(topic.id,topic);
 }
 const covered=new Set<string>();
 for(let i=0;i<slides.length;i++){
  const row=page(output,i);
  if(!row||byId.get(row.slide.topic)?.evidence!==row.evidence)return [];
  covered.add(row.slide.topic);
 }
 if(covered.size!==outline.length)return [];
 const topics=slideLessonTopics(output,index);
 if(topics.length>1){
  // A section question names its two children. A cross-section opener can
  // show their actual modules under the course root. Never connect a leaf
  // to a grandparent or crop away one of the referenced topics.
  const selected=new Set(topics);
  let rows=outline.filter(t=>selected.has(t.id));
  if(rows.length!==selected.size)return [];
  while(rows.some(t=>t.parent!==rows[0].parent)){
   if(rows.some(t=>!t.parent))return [];
   const parents=new Set(rows.map(t=>t.parent));
   rows=outline.filter(t=>parents.has(t.id));
  }
  const root=rows[0].parent&&byId.get(rows[0].parent);
  if(!root||rows.length>3||!fits(root.heading,32)||rows.some(t=>!fits(t.heading,32)))return [];
  return [root,...rows].map((t,i)=>({heading:t.heading,parent:i?0:null,active:i!==0}));
 }
 if(Array.isArray(current.slide.bulletTopics)&&new Set(current.slide.bulletTopics).size>1)return [];
 const active=byId.get(topics[0]??current.slide.topic)!;
 if(!fits(active.heading,32))return [];
 const children=(id:string)=>outline.filter(t=>t.parent===id&&fits(t.heading,32));
 const direct=children(active.id);
 // A leaf shares its actual parent's branch. Keep the active topic in view
 // even when it is the fourth or later child, preserving outline order.
 const root=direct.length?active:active.parent&&byId.get(active.parent);
 if(!root||!fits(root.heading,32))return [];
 const peers=direct.length?direct:children(root.id);
 const start=Math.max(0,Math.min(peers.length-3,peers.indexOf(active)-1));
 return [root,...peers.slice(start,start+3)].map((t,i)=>({
  heading:t.heading,parent:i?0:null,active:t===active
 }));
}
