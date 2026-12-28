import {ProductPages} from './product-pages';
import {pointRateLabel} from './model-point-pricing';
import type {MarketEntry} from './market-conversations';
import {useDialogKeyboard} from './use-dialog-keyboard';
export function AvatarProductPicker({entries,onPick,onClose,page=1,onPage,total}:{page?:number;onPage?:(v:number)=>void;total?:number;entries:MarketEntry[];onPick:(key:string)=>void;onClose:()=>void}){
 const ref=useDialogKeyboard(true,onClose);
 return <div className="overlay" onClick={onClose}><div ref={ref} className="modal" role="dialog" aria-modal="true" aria-label="选择分身服务" onClick={e=>e.stopPropagation()}>
 <div className="modal-head"><h2>选择已发布服务</h2><button aria-label="关闭" onClick={onClose}>×</button></div><p className="muted">使用本人服务同样按 Token 扣除积分。</p>
 {entries.map(e=><div className="business-record" key={e.key}><div><b>{e.name}</b><small className="training-sub">{e.key.startsWith('course-service:')?'课程专属':'公开服务'} · {e.products[0].policy?pointRateLabel(e.products[0].policy):'计费未配置'}</small></div><button onClick={()=>onPick(e.key)}>开始对话</button></div>)}
 {onPage&&total!==undefined&&<ProductPages page={page} onPage={onPage} total={total}/>}
 </div></div>
}
