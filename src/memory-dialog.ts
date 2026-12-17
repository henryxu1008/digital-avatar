import {useEffect,useRef} from 'react';
/** Keep keyboard focus inside memory dialogs and restore it on dismissal. */
export function useMemoryDialog(key:string,onClose:()=>void){
 const close=useRef(onClose);close.current=onClose;
 useEffect(()=>{
 if(!key)return;
 const modal=document.querySelector<HTMLElement>('.memory-workspace .memory-modal[aria-modal="true"]');if(!modal)return;
 const previous=document.activeElement instanceof HTMLElement?document.activeElement:null;
 const oldOverflow=document.body.style.overflow;document.body.style.overflow='hidden';
 const controls=()=>Array.from(modal.querySelectorAll<HTMLElement>('button,input,select,textarea,summary,a[href],[tabindex]')).filter(el=>!el.hasAttribute('disabled')&&el.tabIndex>=0&&el.getClientRects().length>0);
 const initial=()=>modal.querySelector<HTMLElement>('[data-memory-focus]')||controls()[0]||modal;
 initial().focus({preventScroll:true});
 const keyboard=(e:KeyboardEvent)=>{
 if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close.current();return}
 if(e.key!=='Tab')return;const all=controls(),first=all[0],last=all[all.length-1];if(!first){e.preventDefault();modal.focus();return}
 if(!modal.contains(document.activeElement)||e.shiftKey&&document.activeElement===first||!e.shiftKey&&document.activeElement===last){e.preventDefault();(e.shiftKey?last:first).focus()}
 };
 const keepFocus=(e:FocusEvent)=>{if(e.target instanceof Node&&!modal.contains(e.target))initial().focus({preventScroll:true})};
 document.addEventListener('keydown',keyboard,true);document.addEventListener('focusin',keepFocus);
 return()=>{document.removeEventListener('keydown',keyboard,true);document.removeEventListener('focusin',keepFocus);document.body.style.overflow=oldOverflow;if(previous?.isConnected)previous.focus({preventScroll:true});else document.querySelector<HTMLElement>('.memory-workspace input:not(:disabled),.memory-workspace select:not(:disabled)')?.focus({preventScroll:true})};
 },[key]);
}
