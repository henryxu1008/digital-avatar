import {Fragment} from 'react';

// Render a small Markdown subset as React elements. Model output is never HTML.
function inline(text:string){
 return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part,i)=>
  part.startsWith('**')&&part.endsWith('**')?<strong key={i}>{part.slice(2,-2)}</strong>:
  part.startsWith('`')&&part.endsWith('`')?<code key={i}>{part.slice(1,-1)}</code>:<Fragment key={i}>{part}</Fragment>);
}

export function ModelTestResponse({text}:{text:string}){
 const lines=text.replace(/\r\n/g,'\n').split('\n'),blocks:React.ReactNode[]=[];
 for(let i=0;i<lines.length;){
  const line=lines[i],key=i;
  if(!line.trim()){i++;continue}
  if(/^\s*```/.test(line)){
   const code:string[]=[];i++;
   while(i<lines.length&&!/^\s*```/.test(lines[i]))code.push(lines[i++]);
   if(i<lines.length)i++;
   blocks.push(<pre key={key}><code>{code.join('\n')}</code></pre>);continue;
  }
  const heading=line.match(/^\s*(#{1,6})\s+(.+)$/);
  if(heading){blocks.push(<h4 key={key}>{inline(heading[2])}</h4>);i++;continue}
  if(/^\s*([-*+]\s+|\d+\.\s+)/.test(line)){
   const ordered=/^\s*\d+\.\s+/.test(line),items:React.ReactNode[]=[];
   const pattern=ordered?/^\s*\d+\.\s+/:/^\s*[-*+]\s+/;
   while(i<lines.length&&pattern.test(lines[i])){items.push(<li key={i}>{inline(lines[i].replace(pattern,''))}</li>);i++}
   blocks.push(ordered?<ol key={key}>{items}</ol>:<ul key={key}>{items}</ul>);continue;
  }
  if(/^\s*([-*_])\1{2,}\s*$/.test(line)){blocks.push(<hr key={key}/>);i++;continue}
  blocks.push(<p key={key}>{inline(line)}</p>);i++;
 }
 return <div className="model-test-response">{blocks}</div>;
}
