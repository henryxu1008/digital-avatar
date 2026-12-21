import {canManageAdminPage} from './admin-roles';
import './resource-operations.css';
import {useState} from 'react';
import type {Store,User} from './identity';
import type {DiscoverAgent} from './agent-directory';
import {Boxes,GraduationCap,Tags} from 'lucide-react';
import {PlatformServicePanel} from './platform-service-panel';
import {TrainingGovernance} from './training-market';
import {ServiceCategoryPanel} from './service-category-panel';
import {serviceLabel} from './service-terminology';
export function ResourceProductManagement(props:{store:Store;user:User;agents:DiscoverAgent[];setStore:(s:Store)=>void;notify:(m:string)=>void}){
 const [tab,setTab]=useState('平台商品');
 if(!canManageAdminPage(props.store,props.user,'商品管理'))return <p>当前账号无服务管理权限。</p>;
 const tabs=[{name:'平台商品',icon:Boxes},{name:'师生商品',icon:GraduationCap},{name:'分类设置',icon:Tags}];
 return <div className="training-commerce service-admin"><div className="heading service-admin-heading"><div><h1>服务管理</h1><p>管理平台服务、师生公开服务与资源广场分类。</p></div></div>
 <div className="tabs service-admin-tabs" aria-label="服务管理分栏">{tabs.map(({name:t,icon:Icon})=><button type="button" key={t} aria-pressed={tab===t} className={tab===t?'selected':''} onClick={()=>setTab(t)}><Icon size={17} strokeWidth={1.8}/>{serviceLabel(t)}</button>)}</div>
 <div hidden={tab!=='平台商品'}><PlatformServicePanel {...props}/></div>
 <div hidden={tab!=='师生商品'}><TrainingGovernance {...props} mode="products"/></div>
 <div hidden={tab!=='分类设置'}><ServiceCategoryPanel {...props}/></div>
 </div>;
}
