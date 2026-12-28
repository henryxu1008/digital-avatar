import {useEffect,useRef} from 'react';

/** Keyboard handling for the local commerce dialogs. The close callback may guard unsaved input. */
export function useDialogKeyboard(open:boolean|string,onClose:()=>void){
 const dialog=useRef<HTMLDivElement>(null),close=useRef(onClose);
 close.current=onClose;
 useEffect(()=>{
  if(!open||!dialog.current)return;
  const root=dialog.current,previous=document.activeElement instanceof HTMLElement?document.activeElement:null;
  const controls=()=>Array.from(root.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href],summary,[tabindex]:not([tabindex="-1"])')).filter(el=>{
   if(!el.getClientRects().length)return false;
   // Descendants of a collapsed disclosure cannot receive keyboard focus.
   for(let parent=el.parentElement;parent&&parent!==root;parent=parent.parentElement){
    if(parent instanceof HTMLDetailsElement&&!parent.open&&!parent.querySelector(':scope > summary')?.contains(el))return false;
   }
   return true;
  });
  const items=controls(),first=items.find(el=>el.hasAttribute('data-dialog-initial-focus'))||items[0];
  if(first)first.focus();else{root.tabIndex=-1;root.focus()}
  function handle(e:KeyboardEvent){
   if((e.key!=='Escape'&&e.key!=='Tab')||!root.getClientRects().length)return;
   const target=e.target instanceof Element?e.target.closest('[role="dialog"]'):null;
   if(target&&target!==root)return;
   if(e.key==='Escape'){if(e.target instanceof Element&&e.target.closest('[data-escape-scope="open"]'))return;e.preventDefault();e.stopPropagation();close.current();return}
   const items=controls(),first=items[0],last=items[items.length-1];
   if(!first){e.preventDefault();root.focus();return}
   if(e.shiftKey&&(document.activeElement===first||!root.contains(document.activeElement))){e.preventDefault();last.focus()}
   else if(!e.shiftKey&&(document.activeElement===last||!root.contains(document.activeElement))){e.preventDefault();first.focus()}
  }
  document.addEventListener('keydown',handle,true);
  return()=>{document.removeEventListener('keydown',handle,true);if(previous?.isConnected)previous.focus()};
 },[open]);
 return dialog;
}
