import {canManageAdminPage} from './admin-roles';
import './resource-operations.css';
import {useState} from 'react';
import type {Store,User} from './identity';
import type {DiscoverAgent} from './agent-directory';
import {isFull} from './identity';
import {PlatformServicePanel} from './platform-service-panel';
import {TrainingGovernance} from './training-market';
import {ServiceCategoryPanel} from './service-category-panel';
export function ResourceProductManagement(props:{store:Store;user:User;agents:DiscoverAgent[];setStore:(s:Store)=>void;notify:(m:string)=>void}){
 const [tab,setTab]=useState('平台商品');
 if(!canManageAdminPage(props.store,props.user,'商品管理'))return <p>当前账号无商品管理权限。</p>;
 return <div className="training-commerce"><div className="heading"><div><h1>商品管理</h1><p>创建平台商品，审核师生公开商品，维护业务分类。</p></div></div>
 <div className="tabs" aria-label="商品管理分栏">{['平台商品','师生商品','分类设置'].map(t=><button key={t} aria-pressed={tab===t} className={tab===t?'selected':''} onClick={()=>setTab(t)}>{t}</button>)}</div>
 <div hidden={tab!=='平台商品'}><PlatformServicePanel {...props}/></div>
 <div hidden={tab!=='师生商品'}><TrainingGovernance {...props} mode="products"/></div>
 <div hidden={tab!=='分类设置'}><ServiceCategoryPanel {...props}/></div>
 </div>;
}
