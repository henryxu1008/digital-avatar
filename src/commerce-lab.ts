export type LabEvent={id:string;orderId:string;type:'扣款'|'结算'|'退款';amount:number};
export type LabOrder={id:string;amount:number;status:'待确认'|'执行中'|'已交付'|'已退款';taskId?:string};
export type CommerceLab={balance:number;income:number;orders:LabOrder[];events:LabEvent[];checks:string[]};

// Integer ten-thousandths keep simulated accounting exact. This ledger never touches platform wallets.
export function createCommerceLab():CommerceLab{return {balance:1000000,income:0,orders:[],events:[],checks:[]}}
export function placeLabOrder(s:CommerceLab,id:string,amount:number):CommerceLab{
 if(!/^[a-zA-Z0-9_-]{1,80}$/.test(id)||!Number.isSafeInteger(amount)||amount<=0)return s;
 const old=s.orders.find(o=>o.id===id);if(old)return old.amount===amount?{...s,checks:[...s.checks,'重复下单已拦截：'+id]}:s;
 return {...s,orders:[...s.orders,{id,amount,status:'待确认'}]};
}
export function confirmLabOrder(s:CommerceLab,id:string):CommerceLab{
 const o=s.orders.find(o=>o.id===id);if(!o||o.status!=='待确认'||s.balance<o.amount)return s;
 return {...s,balance:s.balance-o.amount,orders:s.orders.map(x=>x.id===id?{...x,status:'执行中',taskId:'task-'+id}:x),events:[...s.events,{id:'debit-'+id,orderId:id,type:'扣款',amount:o.amount}]};
}
export function finishLabOrder(s:CommerceLab,id:string,success:boolean):CommerceLab{
 const o=s.orders.find(o=>o.id===id);if(!o)return s;
 if(o.status==='已退款'||o.status==='已交付')return {...s,checks:[...s.checks,'重复完成事件已拦截：'+id]};
 if(o.status!=='执行中')return s;
 return {...s,balance:s.balance+(success?0:o.amount),income:s.income+(success?o.amount:0),orders:s.orders.map(x=>x.id===id?{...x,status:success?'已交付':'已退款'}:x),events:[...s.events,{id:(success?'settle-':'refund-')+id,orderId:id,type:success?'结算':'退款',amount:o.amount}]};
}
export function reconcileLab(s:CommerceLab):boolean{
 const debit=s.events.filter(e=>e.type==='扣款').reduce((n,e)=>n+e.amount,0),refund=s.events.filter(e=>e.type==='退款').reduce((n,e)=>n+e.amount,0),settled=s.events.filter(e=>e.type==='结算').reduce((n,e)=>n+e.amount,0);
 return s.balance===1000000-debit+refund&&s.income===settled&&debit===refund+settled+s.orders.filter(o=>o.status==='执行中').reduce((n,o)=>n+o.amount,0)&&new Set(s.events.map(e=>e.id)).size===s.events.length;
}
