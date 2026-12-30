import {z} from 'zod';

export const serviceCategories=['经济学与管理学'] as const;
export type ServiceCategorySetting={name:string;enabled:boolean;parent?:string};
export type CategorySnapshot={revision:number;rows:ServiceCategorySetting[];references?:{name:string;count:number}[]};
const name=z.string().trim().min(1).max(20).refine(v=>!['全部','未分类','群聊'].includes(v)&&!/[\u0000\ud800-\udfff]/u.test(v));
export const categoryChange=z.discriminatedUnion('kind',[
 z.strictObject({kind:z.literal('add'),name,parent:name.optional(),enabled:z.boolean()}),
 z.strictObject({kind:z.literal('rename'),name,value:name}),
 z.strictObject({kind:z.literal('toggle'),name,enabled:z.boolean()}),
 z.strictObject({kind:z.literal('remove'),name}),
 z.strictObject({kind:z.literal('move'),name,direction:z.union([z.literal(1),z.literal(-1)])}),
 z.strictObject({kind:z.literal('parent'),name,parent:name.optional()}),
]);
export type CategoryChange=z.infer<typeof categoryChange>;
export const saveCategories=z.strictObject({action:z.literal('ops-categories'),requestId:z.uuid(),
 expectedRevision:z.int().nonnegative(),change:categoryChange});

export function categoryPath(rows:ServiceCategorySetting[],name:string):string[]{
 const byName=new Map(rows.map(c=>[c.name,c]));
 const path:string[]=[],seen=new Set<string>();let current:string|undefined=name;
 while(current&&!seen.has(current)){
  seen.add(current);path.unshift(current);
  const row=byName.get(current);if(!row)break;
  current=row.parent;
 }
 return path;
}
export function categoryTree(rows:ServiceCategorySetting[]):ServiceCategorySetting[]{
 const children=new Map<string,ServiceCategorySetting[]>();
 for(const row of rows){const key=row.parent||'';children.set(key,[...(children.get(key)||[]),row])}
 const stack=[...(children.get('')||[])].reverse(),result:ServiceCategorySetting[]=[],seen=new Set<string>();
 while(stack.length){const row=stack.pop()!;if(seen.has(row.name))continue;seen.add(row.name);result.push(row);
  stack.push(...[...(children.get(row.name)||[])].reverse());
 }
 return result;
}
export function enabledCategories(rows:ServiceCategorySetting[]){
 const enabled=new Set<string>(),result:string[]=[];
 for(const row of categoryTree(rows))if(row.enabled&&(!row.parent||enabled.has(row.parent))){enabled.add(row.name);result.push(row.name)}
 return result;
}

// The original editor and the market command use the same ordered tree rules.
// Names are versioned product references, including retired product versions.
export function applyCategoryChange(rows:ServiceCategorySetting[],input:CategoryChange,used:(name:string)=>boolean){
 const parsed=categoryChange.safeParse(input);
 if(!parsed.success)return;
 const change=parsed.data,{name}=change;
 const item=rows.find(c=>c.name===name);
 if(change.kind==='add'){
  if(item||change.parent&&!enabledCategories(rows).includes(change.parent))return;
  return [...rows,{name,enabled:change.enabled,...(change.parent?{parent:change.parent}:{})}];
 }
 if(!item)return;
 switch(change.kind){
  case 'remove':
   if(rows.some(c=>c.parent===name)||used(name))return;
   return rows.filter(c=>c.name!==name);
  case 'rename':
   if(rows.some(c=>c.name===change.value)||used(name))return;
   return rows.map(c=>({...c,name:c.name===name?change.value:c.name,...(c.parent===name?{parent:change.value}:{})}));
  case 'toggle':
   if(item.enabled===change.enabled||change.enabled&&item.parent&&!enabledCategories(rows).includes(item.parent))return;
   return rows.map(c=>c.name===name?{...c,enabled:change.enabled}:c);
  case 'parent':{
   const parent=change.parent;
   if((item.parent||'')===(parent||''))return;
   if(parent&&(!enabledCategories(rows).includes(parent)||categoryPath(rows,parent).includes(name)))return;
   return rows.map(c=>c.name===name?{...c,parent:parent||undefined}:c);
  }
  case 'move':{
   const siblings=rows.filter(c=>c.parent===item.parent),index=siblings.findIndex(c=>c.name===name),other=siblings[index+change.direction];
   if(!other)return;
   const next=[...rows],a=next.indexOf(item),b=next.indexOf(other);[next[a],next[b]]=[next[b],next[a]];
   return next;
  }
 }
}
