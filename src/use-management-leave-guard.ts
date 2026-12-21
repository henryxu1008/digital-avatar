import {useEffect,useRef} from 'react';
export type ManagementLeaveGuard={current:(()=>boolean)|null};
export function useManagementLeaveGuard(active:boolean,guard:ManagementLeaveGuard|undefined,
 options:{busy:boolean;notify:(m:string)=>void;stop?:()=>void}){
 const latest=useRef(options);latest.current=options;
 useEffect(()=>{
  if(!active)return;
  const leave=()=>{
   const state=latest.current;
   if(state.busy&&!state.stop){state.notify('资料正在处理，请完成后再离开。');return false}
   if(!window.confirm(state.busy?'停止等待并离开？服务商可能已处理请求。':'离开将放弃未保存的修改，继续？'))return false;
   if(state.busy)state.stop?.();
   return true;
  };
  if(guard)guard.current=leave;
  const before=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=''};
  window.addEventListener('beforeunload',before);
  return()=>{window.removeEventListener('beforeunload',before);if(guard?.current===leave)guard.current=null};
 },[active,guard]);
}
