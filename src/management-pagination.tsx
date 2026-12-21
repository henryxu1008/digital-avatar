export const MANAGEMENT_PAGE_SIZE=24;
export function ManagementPagination({page,total,onChange}:{page:number;total:number;onChange:(n:number)=>void}){
 const pages=Math.max(1,Math.ceil(total/MANAGEMENT_PAGE_SIZE)),current=Math.min(page,pages-1);
 if(pages===1)return null;
 return <nav className="official-pagination" aria-label="列表分页"><span>共 {total} 项 · 第 {current+1} / {pages} 页</span><button disabled={current===0} onClick={()=>onChange(current-1)}>上一页</button><button disabled={current===pages-1} onClick={()=>onChange(current+1)}>下一页</button></nav>;
}
export function managementPageSlice<T>(items:T[],page:number){
 const current=Math.min(page,Math.max(0,Math.ceil(items.length/MANAGEMENT_PAGE_SIZE)-1));
 return items.slice(current*MANAGEMENT_PAGE_SIZE,(current+1)*MANAGEMENT_PAGE_SIZE);
}
