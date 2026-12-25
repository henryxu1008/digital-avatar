import {Star,MessageSquare, X} from 'lucide-react';
import {useDialogKeyboard} from './use-dialog-keyboard';
import type {Store} from './identity';
import './service-reviews.css';

export function ServiceReviewsDialog({store,ownerId,productId,name,onClose}:{store:Store;ownerId:string;productId:string;name:string;onClose:()=>void}){
 const dialog=useDialogKeyboard(true,onClose);
 const reviews=(store.productFeedback||[]).filter(r=>r.ownerId===ownerId&&r.productId===productId).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
 const average=reviews.length?reviews.reduce((n,r)=>n+r.rating,0)/reviews.length:0;
 const stars=(rating:number)=><span className="sr-rating-stars" aria-label={rating+' 分，共 5 分'}>{[1,2,3,4,5].map(n=><Star key={n} size={16} fill={n<=Math.round(rating)?'currentColor':'none'} aria-hidden="true"/>)}</span>;
 return <div className="overlay" onClick={onClose}><div ref={dialog} className="service-reviews-dialog" role="dialog" aria-modal="true" aria-label="服务评价" onClick={e=>e.stopPropagation()}>
  <div className="sr-dialog-heading"><div><span>资源广场 · 服务评价</span><h2>{name}</h2></div><button type="button" onClick={onClose} aria-label="关闭评价"><X size={18}/></button></div>
  <div className="service-reviews-body">
   <div className="sr-score-summary"><div className="sr-score-number">{reviews.length?average.toFixed(1):'—'}<small> / 5</small></div><div>{stars(average)}<span className="sr-score-count">基于 {reviews.length} 条评价</span></div></div>
   <div className="sr-list-title"><h3>用户评价</h3><span>{reviews.length} 条</span></div>
   {reviews.length?<div className="sr-review-list">{reviews.map(r=><div className="sr-review-item" key={r.id}><div className="sr-review-heading">{stars(r.rating)}<time dateTime={r.updatedAt}>{new Date(r.updatedAt).toLocaleDateString('zh-CN')}</time></div><p>{r.comment}</p>{r.resolution&&<div className="sr-review-resolution">处理结果 · {r.resolution}</div>}</div>)}</div>:<div className="sr-review-empty"><MessageSquare size={24}/><strong>暂无评价</strong><span>用户使用服务并提交评价后，将显示在这里。</span></div>}
  </div>
 </div></div>;
}
