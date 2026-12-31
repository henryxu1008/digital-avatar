import {fragmentLength,fragmentLimit,type Fragment} from '../../shared/resource-search.ts';

export class ParseLimit extends Error{}

// Preserve source offsets within each original paragraph/page/slide. Do not
// split UTF-16 pairs or let an incomplete index look like a complete document.
export function appendText(out:Fragment[],location:string,text:string){
 if(/[\u0000\ud800-\udfff]/u.test(text))throw Error('Invalid document text');
 for(let start=0;start<text.length;){
  let end=Math.min(start+fragmentLength,text.length);
  if(end<text.length&&/[\ud800-\udbff]/.test(text[end-1]))end--;
  const chunk=text.slice(start,end);
  if(chunk.trim()){
   if(out.length>=fragmentLimit)throw new ParseLimit();
   out.push({location:text.length>fragmentLength?location+' · '+(start+1)+'–'+end:location,text:chunk});
  }
  start=end;
 }
}

export function splitText(text:string):Fragment[]{
 const out:Fragment[]=[];
 for(const [i,line] of text.split(/\r\n?|\n/).entries())appendText(out,'第 '+(i+1)+' 行',line);
 return out;
}
