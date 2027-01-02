function escapeHtml(value:string){return value.replace(/[&<>\"]/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;'}[char]||char))}

function inlineMarkdown(value:string){
 return escapeHtml(value)
  .replace(/`([^`\n]+)`/g,'<code>$1</code>')
  .replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>')
  .replace(/__(.+?)__/g,'<strong>$1</strong>')
  .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g,'$1<em>$2</em>');
}

export function markdownToEditableHtml(value:string){
 const lines=value.replace(/\r\n?/g,'\n').split('\n'),out:string[]=[];let listType:''|'ul'|'ol'='';
 const closeList=()=>{if(listType){out.push(`</${listType}>`);listType=''}};
 const cells=(line:string)=>line.trim().replace(/^\||\|$/g,'').split('|').map(cell=>cell.trim()),tableRule=/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/;
 for(let index=0;index<lines.length;index++){
  const raw=lines[index];
  const line=raw.trim();if(!line){closeList();continue}
  if(line.includes('|')&&tableRule.test(lines[index+1]||'')){
   closeList();const headers=cells(line);index+=2;const rows:string[][]=[];
   while(index<lines.length&&lines[index].trim()&&lines[index].includes('|'))rows.push(cells(lines[index++]));index--;
   out.push(`<div class="response-table-wrap"><table><thead><tr>${headers.map(cell=>`<th>${inlineMarkdown(cell)}</th>`).join('')}</tr></thead><tbody>${rows.map(row=>`<tr>${headers.map((_,cellIndex)=>`<td>${inlineMarkdown(row[cellIndex]||'')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);continue;
  }
  if(/^\s*>/.test(raw)){closeList();const quote=[raw.replace(/^\s*>\s?/, '')];while(index+1<lines.length&&/^\s*>/.test(lines[index+1]))quote.push(lines[++index].replace(/^\s*>\s?/,''));out.push(`<blockquote>${quote.map(inlineMarkdown).join('<br>')}</blockquote>`);continue}
  if(/^\s*([-*_])\1{2,}\s*$/.test(raw)){closeList();out.push('<hr>');continue}
  const heading=line.match(/^(#{1,4})\s+(.+)$/),item=line.match(/^([-*+]\s+|\d+\.\s+)(.+)$/);
  if(heading){closeList();const level=Math.min(4,heading[1].length);out.push(`<h${level}>${inlineMarkdown(heading[2])}</h${level}>`);continue}
  if(item){const type=/^\d/.test(item[1])?'ol':'ul';if(listType!==type){closeList();listType=type;out.push(`<${type}>`)}out.push(`<li>${inlineMarkdown(item[2])}</li>`);continue}
  closeList();out.push(`<p>${inlineMarkdown(line)}</p>`);
 }
 closeList();return out.join('')||'<p><br></p>';
}

export function editableHtmlToMarkdown(root:HTMLElement){
 const walk=(node:Node,depth=0):string=>{
  if(node.nodeType===Node.TEXT_NODE)return node.textContent||'';
  if(!(node instanceof HTMLElement))return Array.from(node.childNodes).map(child=>walk(child,depth)).join('');
  if(node.classList.contains('response-citation')&&node.dataset.citationCode)return `[${node.dataset.citationCode}]`;
  const tag=node.tagName.toLowerCase(),text=Array.from(node.childNodes).map(child=>walk(child,depth+(tag==='ul'||tag==='ol'?1:0))).join('');
  if(/^h[1-4]$/.test(tag)){const renderedLevel=node.className.match(/(?:^|\s)response-heading-([1-4])(?:\s|$)/)?.[1];return `${'#'.repeat(Number(renderedLevel||tag[1]))} ${text.trim()}\n\n`}
  if(tag==='strong'||tag==='b')return `**${text}**`;
  if(tag==='em'||tag==='i')return `*${text}*`;
  if(tag==='table'){
   const rows=Array.from(node.querySelectorAll('tr')).map(row=>Array.from(row.querySelectorAll('th,td')).map(cell=>(cell.textContent||'').trim().replace(/\|/g,'\\|')));
   if(!rows.length)return '';
   const header=rows[0],rule=header.map(()=> '---');
   return `| ${header.join(' | ')} |\n| ${rule.join(' | ')} |${rows.slice(1).map(row=>`\n| ${header.map((_,index)=>row[index]||'').join(' | ')} |`).join('')}\n\n`;
  }
  if(tag==='blockquote')return text.split('\n').filter(Boolean).map(line=>`> ${line}`).join('\n')+'\n\n';
  if(tag==='hr')return '---\n\n';
  if(tag==='pre')return `\`\`\`\n${node.textContent||''}\n\`\`\`\n\n`;
  if(tag==='p'||tag==='div')return `${text.trim()}\n\n`;
  if(tag==='li')return `${'  '.repeat(Math.max(0,depth-1))}${node.parentElement?.tagName==='OL'?'1.':'-'} ${text.trim()}\n`;
  if(tag==='ul'||tag==='ol')return `${text}\n`;
  if(tag==='br')return '\n';
  return text;
 };
 return Array.from(root.childNodes).map(child=>walk(child)).join('').replace(/\n{3,}/g,'\n\n').trim();
}
