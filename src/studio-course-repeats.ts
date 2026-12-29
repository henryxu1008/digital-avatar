import {diceCoefficient} from 'dice-coefficient';
import {coursePartSize} from '../shared/studio-course.mjs';

const sentences=typeof Intl.Segmenter==='function'?new Intl.Segmenter('zh',{granularity:'sentence'}):undefined;
const maxChapters=20_000,maxKeys=100_000,maxUnits=8_000_000,maxHits=120_000;
const part=(id:number)=>Math.ceil(id/coursePartSize);

// Keep every operand, condition and identifier, including case and word
// boundaries. Compatibility folding inside a literal or exponent is unsafe.
const literal=/[\x60'"“”‘’{}\[\]\\=<>]|[\p{No}\p{Nl}]/u;
function statement(raw:string){
 const value=raw.trim();
 if(value.length<12||value.length>500||!/[。．.][”」』"']?$/u.test(value)||
    /[?!？！]|\.{2,}$|^https?:|^(?:这[些是就]|它|上述|该|前者|后者|参见|如图|如表)/iu.test(value))return;
 if(literal.test(value))return value.normalize('NFC');
 let text=value.normalize('NFKC');
 if(/\s/u.test(text))text=text.replace(/\s+/gu,' ')
  .replace(/(?<=[\p{Script=Han},、:;]) | (?=[\p{Script=Han},、:;。.])/gu,'');
 if(text.endsWith('。'))text=text.slice(0,-1)+'.';
 if(text.length>=12&&/\p{L}/u.test(text))return text;
}

// A high bigram score alone can miss a changed number, a negation or a
// reversed conclusion. Compare only narrowly equivalent prose variants.
function styleKey(text:string){
 if(text.length<18||text.length>160||!/(?:可以|^(?:换句话说|换言之|也就是说),)/u.test(text)||literal.test(text))return text;
 return text.replace(/^(?:换句话说|换言之|也就是说),/u,'')
  .replace(/可以(?=使用|采用|通过|用于|利用)/gu,'可');
}

function* excerpts(texts:string[]){
 if(!sentences)return;
 // Never segment an entire book in one operation. Ignore unfinished tails.
 let remaining=32_768,limit=256;
 for(const source of texts){
  if(!remaining)return;
  const chunk=source.slice(0,remaining);
  remaining-=chunk.length;
  for(const {segment} of sentences.segment(chunk)){
   const text=statement(segment);
   if(!text)continue;
   yield text;
   if(!--limit)return;
  }
 }
}

export function createCourseRepeats(){
 const first=new Map<string,{id:number;text:string}>(),hits=new Map<number,Map<string,number>>();
 let units=0,count=0,last=0,full=false;
 function add(id:number,texts:string[]){
  if(!Number.isSafeInteger(id)||id<=last||id>maxChapters)throw new RangeError('Invalid chapter order');
  last=id;
  // Reserve room for later matches. Once the first-occurrence index fills,
  // never re-open it: a later copy could be mistaken for the original.
  const later=maxChapters-id;
  for(const text of excerpts(texts)){
   if(full&&count>=maxHits-3*later)break;
   const seen=hits.get(id);
   if(seen?.has(text))continue;
   let key=styleKey(text),prior=first.get(key);
   if(prior&&prior.text!==text&&diceCoefficient(prior.text,text)<0.9){
    key='\0'+text;
    prior=first.get(key);
   }
   if(prior&&part(prior.id)===part(id))continue;
   // Detach stored strings from the possibly much larger input buffer.
   if(!prior){
    if(full)continue;
    const size=text.length+(key===text?0:key.length);
    if(first.size>=maxKeys||units+size>maxUnits){full=true;continue}
    const stored=structuredClone(text);
    first.set(key===text?stored:structuredClone(key),{id,text:stored});
    units+=size;
   }else{
    if(count>=maxHits-3*later)continue;
    let stored=prior.text;
    if(text!==prior.text){
     if(units+text.length>maxUnits)continue;
     stored=structuredClone(text);
     units+=stored.length;
    }
    if(!seen)hits.set(id,new Map());
    hits.get(id)!.set(stored,prior.id);
    count++;
   }
  }
 }
 function finish(){
  const rows:{from:number;to:number}[]=[];
  for(const [to,owners] of hits){
   const origins=new Set<number>();
   for(const from of owners.values()){
    if(origins.has(from))continue;
    origins.add(from);
    rows.push({from,to});
    if(origins.size===3)break;
   }
  }
  return rows;
 }
 function owner(id:number,text:string){
  const key=statement(text);
  return key?hits.get(id)?.get(key):undefined;
 }
 return {add,finish,owner};
}
