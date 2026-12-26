import {useEffect,useState} from 'react';
import {localDay} from './course-lifecycle';

// Activity windows end on the local calendar day. Background tabs can miss
// the midnight timer, so also check the clock when the page becomes active.
export function useStudyDay(){
 const [day,setDay]=useState(()=>localDay());
 useEffect(()=>{
  let timer:number;
  const refresh=()=>{
   window.clearTimeout(timer);
   const now=new Date(),next=new Date(now);
   setDay(localDay(now));
   next.setHours(24,0,0,0);
   timer=window.setTimeout(refresh,next.getTime()-now.getTime());
  };
  refresh();
  window.addEventListener('focus',refresh);
  document.addEventListener('visibilitychange',refresh);
  return ()=>{
   window.clearTimeout(timer);
   window.removeEventListener('focus',refresh);
   document.removeEventListener('visibilitychange',refresh);
  };
 },[]);
 return day;
}
