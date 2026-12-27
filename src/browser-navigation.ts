import {useSyncExternalStore} from 'react';
import {Action,createBrowserHistory} from 'history';
import {resolveAddress,type AppRoute} from './app-routes.ts';

const browser=createBrowserHistory();
let route=resolveAddress(window.location);
const subscribers=new Set<()=>void>();
const guards=new Set<()=>boolean>();
const traversals=new Set<(route:AppRoute)=>void>();
const currentURL=()=>location.pathname+location.search+location.hash;
function normalize(next:AppRoute){
 if(next.href!==currentURL()){
  // Older visitor bookmarks stored the view directly on the native history entry.
  const previous=next.visitor&&history.state?.visitorView;
  browser.replace(next.href,browser.location.state??(previous?{visitorView:previous}:undefined));
 }
}
normalize(route);
browser.listen(({action})=>{
 const next=resolveAddress(window.location);
 const changed=route.href!==next.href;
 if(changed&&action===Action.Pop&&[...guards].some(allow=>!allow())){
  browser.push(route.href);
  return;
 }
 route=next;
 // Replace in place so that Back never lands on a redirect entry.
 if(next.href!==currentURL()){
  normalize(next);
  // replace() synchronously notified subscribers.
 }else{
  for(const update of subscribers)update();
 }
 // Two conversations can have the same public URL and distinct history state.
 if(action===Action.Pop&&(changed||next.visitor))for(const sync of traversals)sync(next);
});

function subscribe(update:()=>void){
 subscribers.add(update);
 return ()=>{subscribers.delete(update)};
}
export const currentRoute=()=>route;
export const currentNavigationState=()=>browser.location.state;
export const useAppRoute=()=>useSyncExternalStore(subscribe,currentRoute);
export function navigateTo(href:string,replace=false,state?:unknown){
 if(replace)browser.replace(href,state);
 else if(href!==currentURL()||state!==undefined)browser.push(href,state);
}
export function onTraversal(allow:()=>boolean,sync:(next:AppRoute)=>void){
 guards.add(allow);
 traversals.add(sync);
 return ()=>{guards.delete(allow);traversals.delete(sync)};
}
