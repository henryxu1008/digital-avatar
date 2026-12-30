import {alignChapters} from './chapter-alignment.ts';
import {plain,lines} from './studio-passages.mjs';
import {groundedPairs} from './studio-semantic.mjs';
import {chapterSources} from './studio-outline.mjs';

// The queue and the preview independently derive the same immutable slots
// from a completed, owner-scoped document. Do not guess at a new hierarchy
// when a split, merge, or volume boundary has changed the set of lessons.
export function buildPatch(record,before,after,plan,revision){
 const old=record?.plan,output=record?.artifact?.output;
 const window=plan.document?.coverage.course,previous=old?.document?.coverage.course;
 if(record?.state!=='completed'||!output?.outline||old.kind!==plan.kind||old.courseId!==plan.courseId||
    previous?.version!==2||window?.version!==2||previous.part!==window.part||old.goal!==plan.goal||
    old.document.mode!==plan.document.mode||old.document.difficulty!==plan.document.difficulty||
    before.length!==old.sources.length||before.length!==plan.sources.length||before.length!==window.ids.length||
    before.length!==previous.ids.length||after.length!==window.total||revision<2)return;
 const selected=window.ids.map(id=>after[id-1]);
 const matches=(s,row)=>row&&s.material===row.material&&s.section===row.section&&s.text===row.focus;
 if(old.sources.some((s,i)=>!matches(s,before[i]))||plan.sources.some((s,i)=>!matches(s,selected[i])))return;
 const {kept,changed,renamed}=alignChapters(before,selected);
 if(kept.size+changed.size!==selected.length)return;
 // A cross-volume namesake is not a unique rename in the complete edition.
 if(renamed.size&&(previous.total!==before.length||window.total!==selected.length))return;
 const [root,...topics]=output.outline;
 if(!root||root.parent!==null)return;
 const groups=topics.filter(t=>t.parent===root.id);
 const ordinal=new Map(groups.map((t,i)=>[t.id,i+1]));
 const leaves=topics.filter(t=>ordinal.has(t.parent));
 if(groups.length<1||groups.length>3||leaves.length!==before.length||topics.length!==groups.length+leaves.length)return;
 const slots=Array(selected.length),deck=plan.kind==='课件PPT';
 const slides=output.slides;
 const pinned=plan.document.outline;
 if(deck&&(!slides||slides.length!==output.outline.length+2)||!deck&&pinned)return;
 const pinnedLeaves=pinned?.filter(t=>!pinned.some(c=>c.parent===t.id));
 if(pinnedLeaves&&pinnedLeaves.length!==before.length)return;
 for(const [from,to] of [...kept,...changed]){
  const source=old.sources[from-1],leaf=leaves.find(t=>t.source===source.id);
  if(!leaf||leaf.text!==plain(leaf.evidence)||!source.text.includes(leaf.evidence))return;
  const slot={from,theme:ordinal.get(leaf.parent)};
  slots[to-1]=slot;
  if(!kept.has(from))continue;
  const recap=window.revisit?.includes(window.ids[to-1])??false;
  if(recap!==(previous.revisit?.includes(previous.ids[from-1])??false))continue;
  const current=pinnedLeaves?.find(t=>t.source===plan.sources[to-1].id);
  if(pinnedLeaves&&(!current||current.heading!==leaf.heading||current.evidence!==leaf.evidence||current.text!==leaf.text))continue;
  const saved={heading:leaf.heading,evidence:leaf.evidence};
  if(deck){
   const page=slides.slice(1,-1).find(s=>s.topic===leaf.id);
   if(!page||page.heading!==leaf.heading||!lines(leaf.text))return;
   const answer=slides.at(-1),q=answer.bulletTopics?.indexOf(leaf.id)??-1;
   const focus=q>=0&&answer.heading==='填空答案与核对'?answer.bullets[q]:'';
   saved.page={type:page.type,bullets:page.bullets,focus};
  }
  slot.keep=saved;
 }
 if(!slots.some(s=>s.keep)||!slots.some(s=>!s.keep))return;
 // A revised deck pinned to a new map already receives that map's pairs.
 // Otherwise preserve only suggestions grounded in TWO unchanged lessons.
 // Source ordinals can move. A new name or an obsolete quote has to pass
 // the current labels, evidence and cycle checks again.
 const candidates=[];
 if(!pinned&&output.semantic?.length){
  const ids=new Map(slots.flatMap(({from,keep},i)=>keep?[[previous.ids[from-1],window.ids[i]]]:[]));
  const remapped=output.semantic.map(p=>({...p,from:ids.get(p.from),to:ids.get(p.to)}));
  candidates.push(...groundedPairs(window,chapterSources(plan.sources),remapped));
 }
 return {revision,previous:record.id,digest:record.digest,root:root.heading,themes:groups.map(t=>t.heading),slots,
  ...(candidates.length?{candidates}:{})};
}
