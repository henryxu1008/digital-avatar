import type {KeyboardEvent,ReactNode} from 'react';

export const routingTabs=[
 {id:'basic',label:'基础配置'},
 {id:'smart',label:'智能选模'},
 {id:'assignments',label:'课程与商品'},
 {id:'scenes',label:'教学场景'},
 {id:'security',label:'安全限制'},
 {id:'preview',label:'路由验证'}
] as const;
export type RoutingTab=typeof routingTabs[number]['id'];

export function RoutingTabs({active,onChange}:{active:RoutingTab;onChange:(tab:RoutingTab)=>void}){
 function navigate(event:KeyboardEvent<HTMLButtonElement>,index:number){
  let next=index;
  if(event.key==='ArrowRight')next=(index+1)%routingTabs.length;
  else if(event.key==='ArrowLeft')next=(index+routingTabs.length-1)%routingTabs.length;
  else if(event.key==='Home')next=0;
  else if(event.key==='End')next=routingTabs.length-1;
  else return;
  event.preventDefault();onChange(routingTabs[next].id);
  document.getElementById('routing-tab-'+routingTabs[next].id)?.focus();
 }
 return <div className="routing-tab-scroll"><div className="routing-tab-list" role="tablist" aria-label="路由配置分区">
  {routingTabs.map((tab,index)=><button key={tab.id} id={'routing-tab-'+tab.id} role="tab" type="button" aria-selected={active===tab.id}
   aria-controls={'routing-panel-'+tab.id} tabIndex={active===tab.id?0:-1} onKeyDown={e=>navigate(e,index)} onClick={()=>onChange(tab.id)}>{tab.label}</button>)}
 </div></div>;
}

export function RoutingPanel({id,active,children}:{id:RoutingTab;active:RoutingTab;children:ReactNode}){
 return <div className="routing-panel" role="tabpanel" id={'routing-panel-'+id} aria-labelledby={'routing-tab-'+id} hidden={id!==active}>{children}</div>;
}
