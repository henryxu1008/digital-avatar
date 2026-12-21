import type {ReactNode} from 'react';
import {ProfilePhoto} from './profile-photo-field';
import type {User} from './identity';
export function HomeIcon({kind}:{kind:'book'|'task'|'advice'|'bell'|'points'|'spark'|'send'}){return <svg className="home-icon" aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{kind==='book'?<><path d="M12 6v14M3 5c4-1 6 0 9 2 3-2 5-3 9-2v14c-4-1-6 0-9 2-3-2-5-3-9-2z"/></>:kind==='task'?<><rect x="5" y="4" width="14" height="17" rx="2"/><rect x="9" y="2" width="6" height="5" rx="1" fill="white"/><path d="m9 12 2 2 4-4M9 17h6"/></>:kind==='advice'?<><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><path d="m12 12 7-7m0 0h-4m4 0v4"/></>:kind==='bell'?<><path d="M5 17h14l-2-3V9a5 5 0 0 0-10 0v5zM10 20h4"/></>:kind==='points'?<><ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v6c0 4 16 4 16 0V5M4 11v6c0 4 16 4 16 0v-6"/></>:kind==='send'?<><path d="m3 11 18-8-8 18-3-7zM10 14 21 3"/></>:<path d="M12 2c1 6 4 9 10 10-6 1-9 4-10 10C11 16 8 13 2 12 8 11 11 8 12 2Z"/>}</svg>}

export function HomePanelHeading({title,icon,count,action}:{title:string;icon:ReactNode;count?:number;action?:ReactNode}){
 return <div className="home-panel-head"><h2>{icon}{title}{count!==undefined&&<span className="home-panel-count">{count}</span>}</h2>{action}</div>;
}

export function HomeWelcome({user,greetingName,points,pointsLabel,onPoints}:{user:User;greetingName?:string;points:number;pointsLabel:string;onPoints:()=>void}){
 return <div className="home-welcome"><div className="home-identity"><ProfilePhoto className="home-avatar" photo={user.profilePhoto} name={user.name}/><div><h1>你好，{greetingName||user.name}</h1></div></div>
 <button className="home-points" onClick={onPoints}><span className="home-points-icon"><HomeIcon kind="points"/></span><span className="home-points-copy"><span>{pointsLabel}</span><strong>{points.toFixed(4)}</strong></span><span className="home-points-arrow" aria-hidden="true">›</span></button></div>;
}
