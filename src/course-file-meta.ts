export type MaterialKind='pdf'|'docx'|'pptx'|'xlsx';
export type MaterialAsset={school?:import('./remote-teaching/resource-transfers.ts').SchoolOriginal;id:string;kind:MaterialKind;originalName:string;size:number;publishedAt:string;demo?:true};
export type DocumentSection={label:string;text:string;rows?:string[][]};
export type DocumentHit={material:string;assetId:string;label:string;excerpt:string};
export const fileKind=(name:string):MaterialKind|undefined=>{
 const value=name.trim(),dot=value.lastIndexOf('.');
 if(dot<=0||!value.slice(0,dot).trim()||Array.from(value).some(c=>c.charCodeAt(0)<32||'<>:"/\\|?*'.includes(c)))return;
 const ext=value.slice(dot+1).toLowerCase();return ['pdf','docx','pptx','xlsx'].includes(ext)?ext as MaterialKind:undefined;
};
export const demoMaterialAssets=(materials:string[]):Record<string,MaterialAsset>=>{
 const examples:Record<string,string>={'第一章 人工智能概述.pdf':'demo-ai-pdf','第二章 大语言模型.pptx':'demo-ai-pptx','第三章 智能体基础.docx':'demo-ai-docx'};
 return Object.fromEntries(materials.filter(n=>Object.hasOwn(examples,n)).map(n=>[n,{id:examples[n],kind:fileKind(n)!,originalName:n,size:0,publishedAt:'',demo:true as const}]));
};
export function cleanMaterialAssets(materials:string[],assets?:Record<string,MaterialAsset>){
 return Object.fromEntries(materials.flatMap(n=>{const a=assets&&Object.hasOwn(assets,n)?assets[n]:undefined;return a&&fileKind(n)===a.kind&&typeof a.id==='string'&&a.id.length<=100?[[n,a]]:[]}));
}
export function documentMatcher(question:string){
 const q=question.trim().toLowerCase().replace(/[？?。！!，,]/g,'');
 const words=[...new Set(q.match(/[a-z0-9]{3,}|[\u3400-\u9fff]{2,}/g)||[])];
 const chars=words.flatMap(w=>/[\u3400-\u9fff]/.test(w)?Array.from({length:Math.max(0,w.length-1)},(_,i)=>w.slice(i,i+2)): [w]);
 let best:DocumentHit|undefined,score=0;
 return {
  terms:q.length>=2?[q,...chars]:[],
  add(material:string,assetId:string,label:string,text:string){
   if(q.length<2)return;
   for(const block of text.split(/\n+/)){
    if(!block.trim())continue;
    const value=block.toLowerCase(),n=value.includes(q)?100:chars.filter(x=>value.includes(x)).length;
    if(n>score){score=n;best={material,assetId,label,excerpt:block.slice(0,800)}}
   }
  },
  hit:()=>best
 };
}
export function matchDocumentSections(items:{material:string;assetId:string;sections:DocumentSection[]}[],question:string):DocumentHit|undefined{
 const matcher=documentMatcher(question);
 for(const {material,assetId,sections} of items)for(const {label,text} of sections)matcher.add(material,assetId,label,text);
 return matcher.hit();
}
