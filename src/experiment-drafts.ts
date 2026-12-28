import type {DraftStorage} from './assignment-drafts.ts';
import type {ExperimentRun} from './experiments.ts';
import {experimentReviewRef,sameExperimentSubmission} from './experiment-review.ts';

type Draft={result:string;artifactIds:string[];retainedIds:string[]};
const owner=(uid:string,r:ExperimentRun)=>uid===r.studentId&&['进行中','需补充'].includes(r.status);
const key=(uid:string,r:ExperimentRun)=>'experiment-draft:v1:'+JSON.stringify([uid,r.assignmentId,r.id]);
const validIds=(xs:unknown):xs is string[]=>Array.isArray(xs)&&xs.length<=5&&xs.every(id=>typeof id==='string'&&!!id);
const valid=(draft:Draft)=>typeof draft.result==='string'&&draft.result.length<=10000&&
 validIds(draft.artifactIds)&&validIds(draft.retainedIds);

// Only the owner's browser keeps an unsubmitted draft. Do not copy text,
// selected artifacts or File objects to the indexed class or teacher view.
export function readExperimentDraft(storage:DraftStorage,uid:string,r:ExperimentRun):Draft|undefined{
 if(!owner(uid,r))return;
 try{
  const draft=JSON.parse(storage.getItem(key(uid,r))??'null');
  if(draft&&sameExperimentSubmission(draft.reference,experimentReviewRef(r))&&valid(draft))return draft;
 }catch{/* Keep the submission editor available when browser storage is unavailable. */}
}
export function writeExperimentDraft(storage:DraftStorage,uid:string,r:ExperimentRun,draft:Draft){
 if(!owner(uid,r)||!valid(draft))return false;
 const {result,artifactIds,retainedIds}=draft;
 try{
  storage.setItem(key(uid,r),JSON.stringify({reference:experimentReviewRef(r),result,artifactIds,retainedIds}));
  return true;
 }catch{return false}
}
export function removeExperimentDraft(storage:DraftStorage,uid:string,r:ExperimentRun){
 if(!readExperimentDraft(storage,uid,r))return;
 try{storage.removeItem(key(uid,r))}catch{/* A later submission cannot restore the stale revision. */}
}
