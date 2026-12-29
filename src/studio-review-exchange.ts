import {z} from 'zod';
import type {CourseIndex,SemanticPair} from '../shared/studio-course.mjs';
import {textId} from './learning-summary.ts';

const id=z.int().positive();
const schema=z.strictObject({
 version:z.literal(1),catalogue:z.string().length(64),
 candidates:z.array(z.tuple([id,id,z.enum(['same','infer','related'])])).min(1).max(1000)
});
const fingerprint=(index:CourseIndex)=>textId(JSON.stringify(index.chapters.map(c=>[c.material,c.section,c.focus??''])));
const invalid=()=>Error('候选文件无效或教材范围已变更，请重新选择相同版本和顺序的教材。');

// Transport proposals, never decisions, identifiers of private tasks, or
// snippets. Both endpoints are reconstructed from the teacher's own files.
export function writeReviewCandidates(index:CourseIndex,pairs:SemanticPair[]){
 const raw=JSON.stringify({version:1,catalogue:fingerprint(index),
  candidates:pairs.map(({from,to,kind})=>[from,to,kind])});
 readReviewCandidates(raw,index);
 return raw;
}
export function readReviewCandidates(raw:string,index:CourseIndex):SemanticPair[]{
 if(new TextEncoder().encode(raw).length>65536)throw invalid();
 let data:unknown;
 try{data=JSON.parse(raw)}catch{throw invalid()}
 const result=schema.safeParse(data);
 if(!result.success||result.data.catalogue!==fingerprint(index))throw invalid();
 const seen=new Set<string>();
 return result.data.candidates.map(([from,to,kind])=>{
  const a=index.chapters[from-1],b=index.chapters[to-1];
  const key=[from,to,kind].join('/');
  if(!a||!b||a.id!==from||b.id!==to||a===b||seen.has(key))throw invalid();
  seen.add(key);
  return {from,to,kind,term:a.section,other:b.section,left:a.focus||a.section,right:b.focus||b.section,
   reason:'从候选文件导入，请用当前教材核实关系与方向。'};
 });
}
