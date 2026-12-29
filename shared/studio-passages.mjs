// Keep the complete proposition, including its conditions and comparisons.
// Render simple inline identifiers and quantities as plain text. An equation
// needing a math renderer is never silently rewritten into a different claim.
export function plain(text){
 return text.replace(/\\\(([A-Za-z0-9 .,{}+\-\\%]+)\\\)/gu,(all,body)=>{
  const literal=body.replaceAll('{,}',',').replaceAll('\\%','%');
  return /^[A-Za-z0-9 .,+%\-]+$/u.test(literal)?literal:all;
 });
}
export function lines(text){
 const result=[];
 while(text.length>80){
  const head=text.slice(0,80);
  const target=text.length/Math.ceil(text.length/80);
  const cost=n=>Math.abs(n-target)+(/\s$/u.test(head[n-1])?24:0);
  const at=Array.from(head.matchAll(/[，。！？；：,;:、]\s*|\s+/gu),m=>m.index+m[0].length)
   .filter(n=>n>=24&&text.length-n>=12)
   .sort((a,b)=>cost(a)-cost(b))[0];
  if(!at)return;
  result.push(text.slice(0,at).trim());
  text=text.slice(at).trim();
 }
 result.push(text);
 if(result.length<=5&&new Set(result).size===result.length)return result;
}
export function options(chapter,sentences,include){
 const seen=new Set(),queues=[];
 for(const source of chapter.sources){
  const rows=[];
  for(const line of source.text.split(/\r?\n/u)){
   const parts=/^\s*图\s*\d/u.test(line)&&line.length<=500?[line]:Array.from(sentences.segment(line),s=>s.segment);
   for(let i=0;i<parts.length;i++){
    let passage=parts[i];
    // ICU can split a quoted question before the rest of its sentence.
    while(parts[i+1]&&/[?？][”」]$/u.test(passage.trim())&&passage.length+parts[i+1].length<=240)
     passage+=parts[++i];
    // Keep adjoining conditions and equivalences with their example.
    while(/^(?:类似于|相当于|等价于|即为|否则|不然|若无此|如果无此)/u.test(parts[i+1]?.trim())&&passage.length+parts[i+1].length<=240)
     passage+=parts[++i];
    const text=passage.trim();
    if(text.length<4||text.length>240||seen.has(text)||!lines(plain(text)))continue;
    seen.add(text);
    const row={source:source.id,evidence:text};
    if(!include||include(row))rows.push(row);
   }
  }
  if(rows.length)queues.push(rows);
 }
 // A short caption or a reference to another lesson must not displace
 // this chapter's longer explanation, especially in mathematical material.
 function independent({evidence:t}){
  return /[。！!.」”]$/u.test(t)&&!/(?:^https?:|^\[code\]|^(?:这|它|其中|上述|前者|后者|因此|所以|然后|反之|但它|反证|然而|只有在.+才成立|否则|不然|若无此|如果无此|下文|该|此时|但是|例如|接下来|如上|如图|这里|我们将|在这里|图\s*\d|在\s*(?:第\s*)?[\d.]+\s*[章节]|作为本章))/iu.test(t);
 }
 const prose=({evidence:t})=>!/[{}\\]/u.test(plain(t));
 const preferred=row=>prose(row)&&independent(row);
 const filter=[preferred,independent,prose].find(f=>queues.some(rows=>rows.some(f)));
 const available=queues.map(rows=>filter?rows.filter(filter):rows);
 // Interleave the selected excerpts so a dense opening cannot monopolise
 // every option. The quote remains a single span from exactly one source.
 const choices=[];
 for(let i=0;choices.length<10&&available.some(rows=>rows[i]);i++){
  for(const rows of available)if(rows[i]&&choices.length<10)choices.push(rows[i]);
 }
 return choices.map((c,i)=>({...c,ref:chapter.id+'.'+(i+1)}));
}
