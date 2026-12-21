import {useState} from 'react';
import {createCommerceLab,placeLabOrder,confirmLabOrder,finishLabOrder,reconcileLab} from './commerce-lab';

export function CommerceExperiment({onEvidence}:{onEvidence:(s:string)=>void}){
 const [lab,setLab]=useState(createCommerceLab),[amount,setAmount]=useState('10'),[orderId,setOrderId]=useState('');
 const order=lab.orders.find(o=>o.id===orderId),price=Number(amount),valid=/^\d{1,4}(?:\.\d{1,4})?$/.test(amount)&&price>0;
 const format=(n:number)=>(n/10000).toFixed(4);
 function place(){if(!valid)return;const id='order-'+crypto.randomUUID();setLab(s=>placeLabOrder(s,id,Math.round(price*10000)));setOrderId(id)}
 const complete=lab.orders.some(o=>o.status==='已交付')&&lab.orders.some(o=>o.status==='已退款')&&lab.checks.some(c=>c.includes('重复完成'))&&reconcileLab(lab);
 const report=['E20 本地隔离模拟账本（不涉及真实支付或 AI 执行）','余额 '+format(lab.balance)+'，结算收入 '+format(lab.income),'订单：',...lab.orders.map(o=>`${o.id} · ${format(o.amount)} · ${o.status} · ${o.taskId||'无任务'}`),'流水：',...lab.events.map(e=>`${e.id} · ${e.type} ${format(e.amount)}`),...lab.checks,'账本核对：'+(reconcileLab(lab)?'一致':'存在差异')].join('\n');
 return <section className="experiment-detail-block"><h3>E20 · 模拟订单与对账</h3><p className="muted">独立实验账本，初始余额 100.0000 积分。履约结果由实验操作模拟，正式钱包和订单不受影响。关闭实验详情后本次操作记录将清除，请先填入成果。</p>
 <label className="field">模拟服务价格（积分）<input aria-label="模拟服务价格" value={amount} onChange={e=>setAmount(e.target.value)} inputMode="decimal"/></label>
 <div className="actions"><button className="primary" disabled={!valid} onClick={place}>创建模拟订单</button><button disabled={!order||!valid||Math.round(price*10000)!==order.amount} onClick={()=>setLab(s=>placeLabOrder(s,orderId,order!.amount))}>重放下单事件</button><button onClick={()=>{setLab(createCommerceLab());setOrderId('')}}>重置实验</button></div>
 <p>当前余额 {format(lab.balance)} · 已结算 {format(lab.income)} 积分</p>
 {lab.orders.map(o=><div className="field" key={o.id}><b>{o.id===orderId?'当前订单 · ':''}{o.status} · {format(o.amount)} 积分</b><small>{o.id} {o.taskId||''}</small><div className="actions"><button onClick={()=>setOrderId(o.id)}>选择订单</button>{o.status==='待确认'&&<button disabled={lab.balance<o.amount} onClick={()=>setLab(s=>confirmLabOrder(s,o.id))}>确认并执行</button>}{o.status==='执行中'&&<><button onClick={()=>setLab(s=>finishLabOrder(s,o.id,true))}>模拟成功交付</button><button onClick={()=>setLab(s=>finishLabOrder(s,o.id,false))}>模拟失败退款</button></>}{['已交付','已退款'].includes(o.status)&&<button onClick={()=>setLab(s=>finishLabOrder(s,o.id,o.status==='已交付'))}>重放完成事件</button>}</div></div>)}
 <h4>实验流水</h4>{lab.events.length?lab.events.map(e=><p key={e.id}>{e.id} · {e.type} {format(e.amount)}</p>):<p className="muted">暂无流水</p>}
 <p>账本核对 · {reconcileLab(lab)?'一致':'存在差异'}</p>{lab.checks.map((c,i)=><p key={i}>{c}</p>)}
 <button className="primary" disabled={!complete} onClick={()=>onEvidence(report)}>填入实验成果</button><p className="muted">完成成功、失败退款及重复完成事件核验后可提交记录。</p></section>
}
