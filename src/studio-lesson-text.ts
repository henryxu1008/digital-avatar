import {replace} from 'unicodeit';
import {plain} from '../shared/studio-passages.mjs';

// Keep selectable/editable text. Unsupported syntax stays verbatim: a
// partially converted fraction or exponent could change the assertion.
export function displayFormula(text:string){
 return text.replace(/\\\(([^()\n]{1,120})\\\)/gu,(source,math:string)=>{
  if(!/^(?:\\(?:\||ell|mathbf\{[A-Za-z]\}|mathcal\{[A-Z]\}|alpha|beta|gamma|delta|sigma|lambda|mu|theta|pi|leq|geq|times|cdot)(?![a-z])|[_^](?:\d|\{\d{1,4}\})|[a-zA-Z0-9 +.,=%-])+$/u.test(math))return source;
  const value=replace(math);
  return /[\\{}_^]/u.test(value)||!value.trim()?source:value;
 });
}

// V2 transports sentences as <=80-character strings. Reconstruct the exact
// original spacing only when the fragments cover one cited sentence.
export function lessonParagraphs(bullets:string[],evidence?:string){
 if(evidence){
  const text=plain(evidence);
  if(text.replace(/\s+/gu,'')===bullets.join('').replace(/\s+/gu,''))return [displayFormula(text)];
 }
 return bullets.map(displayFormula);
}
