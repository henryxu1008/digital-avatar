import {useMemo} from 'react';
import type {Store,User} from './identity.ts';
import {SESSION_KEY} from './identity.ts';
import {notesFor,type LearningNote} from './learning-notes.ts';
import {reference,type Reference} from './learning-summary.ts';
import {readResource,searchResourceIds} from './resource-reader.ts';
import {StoreConflict} from './history-storage.ts';
import {currentProject} from './local-persistence.ts';
import {useRead} from './artifact-reader.ts';

// A draft retains its original revision, not the version in a later render.
// The provenance disappears with the draft and never enters a backup.
const loaded=new WeakMap<LearningNote,Reference>();
const origin=(note:LearningNote)=>reference(note)??loaded.get(note);
export function sameNoteVersion(a:LearningNote,b:LearningNote){
 if(a===b)return true;
 if(a.id!==b.id||a.updatedAt!==b.updatedAt||a.title!==b.title)return false;
 const x=origin(a),y=origin(b);
 return x&&y?x.space===y.space&&x.owner===y.owner&&x.tag===y.tag:
  !x&&!y&&a.content===b.content&&a.chatSnapshot===b.chatSnapshot&&a.agentSnapshot===b.agentSnapshot;
}
function verify(store:Store,user:User,note:LearningNote){
 const current=notesFor(store,user).find(n=>n.id===note.id);
 if(!current||!sameNoteVersion(current,note))throw new StoreConflict();
 const ref=origin(note);
 if(!ref)return;
 if(ref.owner!==user.id||sessionStorage.getItem(SESSION_KEY)!==user.id)throw new StoreConflict();
 const active=notesFor(currentProject(),user).find(n=>n.id===note.id);
 if(!active||!sameNoteVersion(active,note))throw new StoreConflict();
}
export async function loadNoteBody(store:Store,user:User,summary:LearningNote){
 verify(store,user,summary);
 const ref=reference(summary);
 if(!ref)return summary;
 const value=await readResource(store,summary);
 verify(store,user,summary);
 loaded.set(value,ref);
 return value;
}
export function useNoteBody(store:Store,user:User,summary?:LearningNote){
 const ref=reference(summary);
 const request=useMemo(()=>summary&&ref?()=>loadNoteBody(store,user,summary):undefined,
  [store,user.id,summary?.id,ref?.space,ref?.tag]);
 const {data,...state}=useRead(request);
 return {item:ref?data:summary,...state};
}

// Provide exactly the requested bodies while the synchronous reducer runs.
// Return the original catalog rows for every note the reducer left untouched.
export function runWithNotes(store:Store,user:User,details:LearningNote[],operation:(s:Store)=>Store){
 if(!details.length)return operation(store);
 const before=notesFor(store,user),selected=new Map(details.map(n=>[n.id,n]));
 for(const n of details){
  if(reference(n))throw new StoreConflict();
  verify(store,user,n);
 }
 const personal=store.personal[user.id];
 const learningNotes=before.map(n=>selected.get(n.id)??n);
 const temp={...store,personal:{...store.personal,[user.id]:{...personal,learningNotes}}};
 const next=operation(temp);
 if(next===temp)return store;
 const account=next.personal[user.id];
 if(!account?.learningNotes)return next;
 const old=new Map(before.map(n=>[n.id,n]));
 const rows=account.learningNotes===learningNotes?before:account.learningNotes.map(n=>selected.get(n.id)===n?old.get(n.id)!:n);
 return {...next,personal:{...next.personal,[user.id]:{...account,learningNotes:rows}}};
}

export function useResourceSearch<T extends {id:string}>(store:Store,rows:readonly T[],query:string){
 const term=query.trim();
 const request=useMemo(()=>term&&rows.length?(signal:AbortSignal)=>searchResourceIds(store,rows,term,signal):undefined,
  [store,term,rows]);
 const {data,...state}=useRead(request);
 return {matches:term?data:undefined,...state};
}
