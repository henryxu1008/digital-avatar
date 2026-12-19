import type {MarketEntry} from './market-conversations';
import {useDialogKeyboard} from './use-dialog-keyboard';
export function AvatarProductPicker({entries,onPick,onClose}:{entries:MarketEntry[];onPick:(key:string)=>void;onClose:()=>void}){
 const ref=useDialogKeyboard(true,onClose);
 return <div className="overlay" onClick={onClose}><div ref={ref} className="modal" role="dialog" aria-modal="true" aria-label="选择分身商品" onClick={e=>e.stopPropagation()}>
 <div className="modal-head"><h2>选择已发布商品</h2><button aria-label="关闭" onClick={onClose}>×</button></div><p className="muted">使用本人商品同样按 Token 扣除积分。</p>
 {entries.map(e=><div className="business-record" key={e.key}><div><b>{e.name}</b><small className="training-sub">{e.key.startsWith('course-service:')?'课程专属':'公开商品'} · 输入 {e.products[0].policy?.inputRate} / 输出 {e.products[0].policy?.outputRate} 积分 / 1000 Token</small></div><button onClick={()=>onPick(e.key)}>开始对话</button></div>)}
 </div></div>
}
