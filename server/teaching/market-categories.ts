import type {PoolClient} from 'pg';
import {applyCategoryChange,enabledCategories,serviceCategories,type CategorySnapshot,type CategoryChange} from '../../shared/service-categories.ts';
import {fail} from './context.ts';
import type {Principal} from './market-policy.ts';

async function lock(c:PoolClient,iss:string,write=false){
 const fn=write?'pg_advisory_xact_lock':'pg_advisory_xact_lock_shared';
 await c.query('SELECT '+fn+'(hashtextextended($1,0))',[JSON.stringify(['market-categories',iss])]);
}
export async function marketCategories(c:PoolClient,iss:string,admin=false):Promise<CategorySnapshot>{
 const {rows:[snapshot]}=await c.query<CategorySnapshot>('SELECT revision,rows FROM teaching.market_categories WHERE iss=$1 ORDER BY revision DESC LIMIT 1',[iss]);
 const state=snapshot??{revision:0,rows:serviceCategories.map(name=>({name,enabled:true}))};
 if(admin){
  state.references=(await c.query<{name:string;count:number}>(`
   SELECT spec->>'category' name,count(DISTINCT product_id)::int count
   FROM teaching.market_versions WHERE iss=$1 AND spec->>'category' IS NOT NULL GROUP BY spec->>'category'`,[iss])).rows;
 }
 return state;
}
export async function changeCategories(c:PoolClient,a:Principal,expectedRevision:number,change:CategoryChange){
 await lock(c,a.iss,true);
 const state=await marketCategories(c,a.iss,true);
 if(state.revision!==expectedRevision)fail(409,'分类已更新，请核对当前版本。');
 const rows=applyCategoryChange(state.rows,change,name=>!!state.references?.some(r=>r.name===name&&r.count));
 if(!rows)fail(409,'无法更新分类，请核对上级分类、重名或历史商品关联。');
 const revision=state.revision+1;
 await c.query('INSERT INTO teaching.market_categories(iss,revision,actor,change,rows) VALUES($1,$2,$3,$4,$5)',
  [a.iss,revision,a.sub,JSON.stringify(change),JSON.stringify(rows)]);
 return {id:'market-categories',revision};
}
export async function publicationCategory(c:PoolClient,iss:string,name?:string){
 await lock(c,iss);
 const options=enabledCategories((await marketCategories(c,iss)).rows);
 // Earlier clients did not transmit a category. A fresh submission must
 // still reference one of the enabled paths; retired names never rebind.
 const selected=name??options[0];
 if(!selected||!options.includes(selected))fail(409,'发布分类已停用或发生变更，请重新选择。');
 return selected;
}
