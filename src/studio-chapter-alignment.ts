import {Graph,alg} from '@dagrejs/graphlib';
import {diceCoefficient} from 'dice-coefficient';
import {trigram} from 'n-gram';
import type {Catalogue} from '../shared/graph-review.ts';
import {alignChapters,chapterBody} from '../shared/chapter-alignment.ts';

export type ChapterHint={kind:'similar'|'split'|'merge'|'ambiguous';before:number[];after:number[]};

type Passage={id:number;material:string;text:string};
const passage=(rows:Catalogue,id:number):Passage=>({
 id,material:rows[id-1].material,text:rows[id-1].focus.normalize('NFC').replace(/\s+/gu,'')
});
const sample=(text:string)=>text.length<=96?text:text.slice(0,48)+text.slice(-48);
const similar=(a:string,b:string)=>a===b||diceCoefficient(sample(a),sample(b))>=0.76;

// Hints never authorize a rebind. Index only a bounded sample of each
// excerpt and exclude boilerplate. Probe both ways to catch a short passage
// embedded in the middle of a longer one after a split or a merge.
function candidates(left:Passage[],right:Passage[],link:(a:number,b:number)=>void){
 const books=new Map<string,Map<string,Passage[]>>();
 for(const row of right){
  let index=books.get(row.material);
  if(!index)books.set(row.material,index=new Map());
  for(const word of new Set(trigram(sample(row.text)))){
   const hits=index.get(word)??[];
   if(hits.length<=8)hits.push(row);
   index.set(word,hits);
  }
 }
 for(const row of left){
  const index=books.get(row.material);
  if(!index||row.text.length<6)continue;
  const votes=new Map<Passage,number>();
  for(const word of new Set(trigram(row.text))){
   const hits=index.get(word);
   if(!hits||hits.length>8)continue;
   for(const other of hits)votes.set(other,(votes.get(other)??0)+1);
  }
  for(const [other,count] of [...votes].sort((a,b)=>b[1]-a[1]).slice(0,4)){
   if(count<2||other.text.length<6)continue;
   const {text:a}=row,{text:b}=other;
   if(a.includes(b)||b.includes(a)||similar(a,b))link(row.id,other.id);
  }
 }
}

function joined(whole:string,parts:number[],rows:Catalogue){
 if(parts.length>4||parts.some((id,i)=>id!==parts[0]+i))return false;
 const pieces=parts.map(id=>passage(rows,id).text);
 if(new Set(pieces).size!==pieces.length||pieces.some(text=>text.length>=whole.length))return false;
 // Dice overlap alone cannot distinguish A+B from B+A. Require distinct,
 // ordered, non-overlapping excerpts before suggesting a split or a merge.
 let offset=0,covered=0;
 for(const piece of pieces){
  const start=whole.indexOf(piece,offset);
  if(start<0||whole.lastIndexOf(piece)!==start)return false;
  offset=start+piece.length;
  covered+=piece.length;
 }
 return covered>=whole.length*0.8;
}

function groups(rows:Catalogue){
 const ids=new Map<string,number[]>();
 rows.forEach((row,i)=>{
  const key=chapterBody(row),group=ids.get(key)??[];
  group.push(i+1);
  ids.set(key,group);
 });
 return ids;
}

export function chapterHints(before:Catalogue,after:Catalogue,alignment=alignChapters(before,after)){
 const hints:ChapterHint[]=[];
 const left=new Set([...alignment.removed,...alignment.changed.keys()]);
 const right=new Set([...alignment.added,...alignment.changed.values()]);
 if(!left.size||!right.size)return hints;
 const next=groups(after);
 for(const [key,from] of groups(before)){
  const to=next.get(key);
  if(!to||from.length===1&&to.length===1)continue;
  if(!from.some(i=>left.has(i))||!to.some(i=>right.has(i)))continue;
  // Include unchanged copies for context, not as candidates to reassign.
  hints.push({kind:'ambiguous',before:from,after:to});
  for(const id of from)left.delete(id);
  for(const id of to)right.delete(id);
 }
 const prior=[...left].map(id=>passage(before,id)),current=[...right].map(id=>passage(after,id));
 const graph=new Graph({directed:false});
 const link=(a:number,b:number)=>graph.setEdge('a'+a,'b'+b);
 candidates(prior,current,link);
 candidates(current,prior,(b,a)=>link(a,b));
 // The visible first passage can be identical even after an edit deeper
 // in the text or a change of page boundaries.
 for(const [a,b] of alignment.changed){
  if(left.has(a)&&right.has(b)&&before[a-1].focus===after[b-1].focus)link(a,b);
 }
 for(const group of alg.components(graph)){
  const ids=(side:string)=>group.filter(v=>v.startsWith(side)).map(v=>Number(v.slice(1))).sort((a,b)=>a-b);
  const a=ids('a'),b=ids('b');
  let kind:ChapterHint['kind']='ambiguous';
  if(a.length===1&&b.length===1)kind='similar';
  else if(a.length===1&&joined(passage(before,a[0]).text,b,after))kind='split';
  else if(b.length===1&&joined(passage(after,b[0]).text,a,before))kind='merge';
  hints.push({kind,before:a,after:b});
 }
 return hints;
}
