import {marketEnabled} from './service-market-route';
import {canManageAdminPage} from './admin-roles';
import './resource-operations.css';
import {useEffect,useRef,useState} from 'react';
import type {Store,User} from './identity';
import type {DiscoverAgent} from './agent-directory';
import {Boxes,GraduationCap,Tags} from 'lucide-react';
import {OfficialAvatarPanel} from './official-avatar-panel';
import {TrainingGovernance} from './training-market';
import {syncReviewedServices} from './reviewed-service-sharing';
import {ServiceCategoryPanel} from './service-category-panel';
import type {ManagementLeaveGuard} from './use-management-leave-guard';
export function ResourceProductManagement(props:{store:Store;user:User;agents:DiscoverAgent[];setStore:(s:Store)=>void;notify:(m:string)=>void;leaveGuard?:ManagementLeaveGuard}){
 const [tab,setTab]=useState(marketEnabled?'师生商品审核':'官方智能分身');
 const [syncError,setSyncError]=useState(''),[retry,setRetry]=useState(0),synced=useRef(new Map<string,string>());
 useEffect(()=>{
  if(marketEnabled||!canManageAdminPage(props.store,props.user,'商品管理'))return;
  let active=true;
  void syncReviewedServices(props.store,props.agents,props.user.id,synced.current,()=>active)
   .then(()=>{if(active)setSyncError('')}).catch(e=>{if(active)setSyncError(e instanceof Error?e.message:'公开服务目录同步失败。')});
  return()=>{active=false};
 },[props.store,props.agents,props.user.id,retry]);
 if(!canManageAdminPage(props.store,props.user,'商品管理'))return <p>当前账号无资源广场管理权限。</p>;
 const tabs=[{name:'官方智能分身',icon:Boxes},{name:'师生商品审核',icon:GraduationCap},{name:'广场分类',icon:Tags}];
 return <div className="training-commerce service-admin"><div className="heading service-admin-heading"><div><h1>资源广场管理</h1><p>{marketEnabled?'审核师生商品，管理正式发布状态。':'创建官方智能分身，审核师生商品，维护广场分类。'}</p></div></div>
 <div className="tabs service-admin-tabs" aria-label="资源广场管理分栏">{tabs.filter(t=>!marketEnabled||t.name==='师生商品审核').map(({name:t,icon:Icon})=><button type="button" key={t} aria-pressed={tab===t} className={tab===t?'selected':''} onClick={()=>setTab(t)}><Icon size={17} strokeWidth={1.8}/>{t}</button>)}</div>
 {syncError&&<p role="alert">公开分享目录同步失败 · {syncError} <button onClick={()=>setRetry(n=>n+1)}>重新同步</button></p>}
 <div className="service-admin-panel" hidden={tab!=='官方智能分身'}>{!marketEnabled&&<OfficialAvatarPanel {...props}/>} </div>
 <div className="service-admin-panel" hidden={tab!=='师生商品审核'}><TrainingGovernance {...props} mode="products"/></div>
 <div className="service-admin-panel" hidden={tab!=='广场分类'}>{!marketEnabled&&<ServiceCategoryPanel {...props}/>} </div>
 </div>;
}
