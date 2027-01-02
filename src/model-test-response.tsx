import {Fragment,createContext,useContext,type ReactNode} from 'react';
import {formatTeachingResponse} from './teaching-response-format';
import './response-markdown.css';

const CitationContext=createContext<{keys:string[];onCitation?:(key:string)=>void}|null>(null);
function CitationMark({code}:{code:string}){
 const context=useContext(CitationContext);
 if(!context)return <>[{code}]</>;
 const index=context.keys.indexOf(code);
 if(index<0||!context.onCitation)return null;
 return <button type="button" className="response-citation" data-citation-code={code} onClick={()=>context.onCitation?.(code)}>资料 {index+1}</button>;
}

// Render model text as React nodes. Raw HTML is always displayed as text.
function inline(text:string,depth=0):ReactNode[]{
 if(depth>4)return [text];
 const pattern=/(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|\[[^\]\n]+\]\([^\s)]+\)|\[(?:D|Q)\d{1,2}\])/g;
 const result:ReactNode[]=[];let start=0;
 for(const match of text.matchAll(pattern)){
  const index=match.index!,part=match[0];if(index>start)result.push(text.slice(start,index));
  const key=index;
  if(part.startsWith('`'))result.push(<code key={key}>{part.slice(1,-1)}</code>);
  else if(part.startsWith('**')||part.startsWith('__'))result.push(<strong key={key}>{inline(part.slice(2,-2),depth+1)}</strong>);
  else if(part.startsWith('*'))result.push(<em key={key}>{inline(part.slice(1,-1),depth+1)}</em>);
  else if(/^\[(?:D|Q)\d{1,2}\]$/.test(part))result.push(<CitationMark key={key} code={part.slice(1,-1)}/>);
  else {
   const link=part.match(/^\[([^\]]+)\]\(([^)]+)\)$/)!;
   let safe=false;try{const url=new URL(link[2]);safe=['https:','http:'].includes(url.protocol)}catch{}
   result.push(safe?<a key={key} href={link[2]} target="_blank" rel="noopener noreferrer">{inline(link[1],depth+1)}</a>:<Fragment key={key}>{link[1]}</Fragment>);
  }
  start=index+part.length;
 }
 if(start<text.length)result.push(text.slice(start));return result;
}
const heading=/^\s{0,3}(#{1,6})\s+(.+)$/;
const studyHeading=/^\s*([一二三四五六七八九十]+、)\s*([^\s：:]{2,16})(?:[：:]?\s+(.+))?\s*$/;
const list=/^(\s*)([-*+]|\d+\.)\s+(.+)$/;
const fence=/^\s*```/;
const divider=/^\s*([-*_])\1{2,}\s*$/;
const tableRule=/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/;
const cells=(line:string)=>line.trim().replace(/^\||\|$/g,'').split('|').map(x=>x.trim());

function displayText(raw:string){
 let text=raw.trim().replace(/^\x60\x60\x60(?:json)?\s*/i,'').replace(/\s*\x60\x60\x60$/,'');
 try{
  const start=text.indexOf('{'),end=text.lastIndexOf('}');
  if(start>=0&&end>start){
   const value=JSON.parse(text.slice(start,end+1));
   if(value&&typeof value.answer==='string'&&(Array.isArray(value.citations)||Array.isArray(value.sources)||typeof value.insufficient==='boolean'))text=value.answer;
  }
 }catch{
  // Tolerate providers that put literal newlines inside the JSON answer string.
  const match=text.match(/\"answer\"\s*:\s*([\s\S]*?)\s*,\s*\"(?:citations|sources|insufficient)\"\s*:/);
  if(match){
   const field=match[1].trim();
   try{text=JSON.parse(field)}catch{text=field.replace(/^\"|\"$/g,'').replace(/\\\"/g,'\"')}
  }
 }
 return text.replace(/\\r\\n/g,'\n').replace(/\\n/g,'\n').replace(/\\t/g,'\t').replace(/\r\n?/g,'\n');
}

function renderList(lines:string[],start:number):{node:ReactNode;next:number}{
 const first=lines[start].match(list)!;
 const indent=first[1].length,ordered=/\d/.test(first[2]),items:ReactNode[]=[];
 let i=start;
 while(i<lines.length){
  const m=lines[i].match(list);
  if(!m||m[1].length!==indent||/\d/.test(m[2])!==ordered)break;
  const key=i,parts=[m[3]],children:ReactNode[]=[];i++;
  while(i<lines.length){
   let next=i;while(next<lines.length&&!lines[next].trim())next++;
   if(next>=lines.length)break;
   const sub=lines[next].match(list);
   if(sub&&sub[1].length>indent){
    const nested=renderList(lines,next);children.push(<Fragment key={next}>{nested.node}</Fragment>);i=nested.next;continue;
   }
   if(sub||next!==i||!/^\s+/.test(lines[next])||lines[next].search(/\S/)<=indent)break;
   parts.push(lines[next].trim());i=next+1;
  }
  items.push(<li key={key}>{inline(parts.join(' '))}{children}</li>);
  let next=i;while(next<lines.length&&!lines[next].trim())next++;
  const sibling=lines[next]?.match(list);
  if(!sibling||sibling[1].length!==indent||/\d/.test(sibling[2])!==ordered)break;
  i=next;
 }
 return {node:ordered?<ol start={parseInt(first[2],10)}>{items}</ol>:<ul>{items}</ul>,next:i};
}

export function ModelTestResponse({text,study=false,studyHeadings=false,organize=false,citationKeys,onCitation,editable=false,className='',onEdit,editorElement}:{text:string;study?:boolean;studyHeadings?:boolean;organize?:boolean;citationKeys?:string[];onCitation?:(key:string)=>void;editable?:boolean;className?:string;onEdit?:(element:HTMLDivElement)=>void;editorElement?:(element:HTMLDivElement|null)=>void}){
 const normalized=displayText(text),sourceLines=((organize||study||studyHeadings)?formatTeachingResponse(normalized):normalized).split('\n');
 const lines=sourceLines.filter((line,index)=>{
  if(/^\s*[·•。．.]\s*$/.test(line))return false;
  if(!heading.test(line))return true;
  let next=index+1;while(next<sourceLines.length&&!sourceLines[next].trim())next++;
  return next<sourceLines.length&&!heading.test(sourceLines[next]);
 }),blocks:ReactNode[]=[];
 const begins=(i:number)=>heading.test(lines[i]||'')||((study||studyHeadings)&&studyHeading.test(lines[i]||''))||list.test(lines[i]||'')||fence.test(lines[i]||'')||divider.test(lines[i]||'')||/^\s*>/.test(lines[i]||'')||!!(lines[i]?.includes('|')&&tableRule.test(lines[i+1]||''));
 for(let i=0;i<lines.length;){
  const line=lines[i],key=i;if(!line.trim()){i++;continue}
  if(fence.test(line)){
   const code:string[]=[];i++;while(i<lines.length&&!fence.test(lines[i]))code.push(lines[i++]);
   if(i<lines.length)i++;blocks.push(<pre key={key}><code>{code.join('\n')}</code></pre>);continue;
  }
  const h=line.match(heading);
  if(h){
   const title=h[2].replace(/\*\*|__/g,'').trim();
   if(/^资料\s*D\d+$/i.test(title))blocks.push(<p key={key} className="response-source-label">来源 · {inline(title)}</p>);
   else blocks.push(<h4 key={key} className={'response-heading-'+Math.min(h[1].length,4)+(title==='AI 拓展'||title==='AI拓展'?' response-heading-ai':'')}>{inline(h[2])}</h4>);
   i++;continue;
  }
  const sh=(study||studyHeadings)&&line.match(studyHeading);
  if(sh){blocks.push(<Fragment key={key}><h4 className="response-heading-2">{inline(sh[1]+sh[2])}</h4>{sh[3]&&<p>{inline(sh[3])}</p>}</Fragment>);i++;continue}
  if(divider.test(line)){blocks.push(<hr key={key}/>);i++;continue}
  if(line.includes('|')&&tableRule.test(lines[i+1]||'')){
   const headers=cells(line),rows:string[][]=[];i+=2;
   while(i<lines.length&&lines[i].includes('|')&&lines[i].trim())rows.push(cells(lines[i++]));
   blocks.push(<div className="response-table-wrap" key={key}><table><thead><tr>{headers.map((v,j)=><th key={j}>{inline(v)}</th>)}</tr></thead>
    <tbody>{rows.map((row,r)=><tr key={r}>{headers.map((_,c)=><td key={c}>{inline(row[c]||'')}</td>)}</tr>)}</tbody></table></div>);continue;
  }
  const first=line.match(list);
  if(first){
   const parsed=renderList(lines,i);blocks.push(<Fragment key={key}>{parsed.node}</Fragment>);i=parsed.next;continue;
  }
  if(/^\s*>/.test(line)){
   const quote:string[]=[];while(i<lines.length&&/^\s*>/.test(lines[i]))quote.push(lines[i++].replace(/^\s*>\s?/,''));
   blocks.push(<blockquote key={key}>{inline(quote.join(' '))}</blockquote>);continue;
  }
  const paragraph=[line.trim()];i++;
  while(i<lines.length&&lines[i].trim()&&!begins(i))paragraph.push(lines[i++].trim());
  blocks.push(<p key={key}>{inline(paragraph.join(' '))}</p>);
 }
 return <CitationContext.Provider value={study?{keys:citationKeys||[],onCitation}:null}><div ref={editable?editorElement:undefined} className={['model-test-response','response-markdown',className].filter(Boolean).join(' ')} contentEditable={editable||undefined} suppressContentEditableWarning={editable} role={editable?'textbox':undefined} aria-multiline={editable||undefined} tabIndex={editable?0:undefined} onBlur={editable&&onEdit?event=>onEdit(event.currentTarget):undefined}>{blocks}</div></CitationContext.Provider>;
}
