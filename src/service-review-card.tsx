import {ClipboardCheck,FilePenLine,UserRound,Coins,MessageSquareText} from 'lucide-react';
import './service-review-card.css';

export function ServiceReviewCard({name,description,author,status,pricing,category,date,change=false,onOpen,onTest}:{
 name:string;description?:string;author:string;status:string;pricing?:string;category?:string;date?:string;change?:boolean;onOpen:()=>void;onTest?:()=>void;
}){
 const Icon=change?FilePenLine:ClipboardCheck;
 const action=change?'审核变更':status==='待审核'?'审核':'详情';
 return <article className="service-review-card">
  <div className="service-review-card-head"><span className="service-review-card-icon"><Icon size={21} strokeWidth={1.7}/></span>
   <div className="service-review-card-title"><h3>{name}</h3>{category&&<small>{category}</small>}</div>
   <span className={'service-review-badge '+(status==='已发布'?'published':status==='待审核'?'pending':status==='审核未通过'?'rejected':'inactive')}>{status}</span>
  </div>
  {description&&<p className="service-review-card-description">{description}</p>}
  <div className="service-review-card-meta"><span><UserRound size={14}/>{author}</span>{pricing&&<span><Coins size={14}/>{pricing}</span>}</div>
  <div className="service-review-card-footer"><small>{date||''}</small><div className="service-review-card-actions">{onTest&&<button type="button" onClick={onTest}><MessageSquareText size={15}/> 测试对话</button>}<button type="button" className={status==='待审核'?'primary':''} onClick={onOpen}>{action}</button></div></div>
 </article>;
}
