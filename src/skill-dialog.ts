import {useEffect,useRef} from 'react';
/** Skill dialogs preserve focus across detail, edit and delete confirmation transitions. */
export function useSkillDialog(key:string,onClose:()=>void){
 const close=useRef(onClose);close.current=onClose;
 const origin=useRef<HTMLElement|null>(null);
 useEffect(()=>{
 if(!key){
  if(origin.current?.isConnected)origin.current.focus({preventScroll:true});
  else if(origin.current)document.querySelector<HTMLElement>('.skill-library .primary')?.focus({preventScroll:true});
  origin.current=null;return;
 }
 const modal=document.querySelector<HTMLElement>('.skill-workspace .skill-modal[aria-modal="true"]');if(!modal)return;
 if(!origin.current){const active=document.activeElement;if(active instanceof HTMLElement&&active.closest('.skill-workspace')&&!active.closest('[role="dialog"]'))origin.current=active}
 const oldOverflow=document.body.style.overflow;document.body.style.overflow='hidden';
 const controls=()=>Array.from(modal.querySelectorAll<HTMLElement>('button,input,select,textarea,summary,a[href],[tabindex]')).filter(el=>!el.hasAttribute('disabled')&&el.tabIndex>=0&&el.getClientRects().length>0);
 const initial=()=>modal.querySelector<HTMLElement>('[data-skill-focus]')||controls()[0]||modal;
 initial().focus({preventScroll:true});
 const keyboard=(e:KeyboardEvent)=>{
  if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close.current();return}
  if(e.key!=='Tab')return;
  const all=controls(),first=all[0],last=all[all.length-1];if(!first){e.preventDefault();modal.focus();return}
  if(!modal.contains(document.activeElement)||e.shiftKey&&document.activeElement===first||!e.shiftKey&&document.activeElement===last){e.preventDefault();(e.shiftKey?last:first).focus()}
 };
 const keepFocus=(e:FocusEvent)=>{if(e.target instanceof Node&&!modal.contains(e.target))initial().focus({preventScroll:true})};
 document.addEventListener('keydown',keyboard,true);document.addEventListener('focusin',keepFocus);
 return()=>{document.removeEventListener('keydown',keyboard,true);document.removeEventListener('focusin',keepFocus);document.body.style.overflow=oldOverflow};
 },[key]);
}
