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
 for(const raw of lines){
  const line=raw.trim();if(!line){closeList();continue}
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
  const tag=node.tagName.toLowerCase(),text=Array.from(node.childNodes).map(child=>walk(child,depth+(tag==='ul'||tag==='ol'?1:0))).join('');
  if(/^h[1-4]$/.test(tag))return `${'#'.repeat(Number(tag[1]))} ${text.trim()}\n\n`;
  if(tag==='strong'||tag==='b')return `**${text}**`;
  if(tag==='em'||tag==='i')return `*${text}*`;
  if(tag==='p'||tag==='div')return `${text.trim()}\n\n`;
  if(tag==='li')return `${'  '.repeat(Math.max(0,depth-1))}${node.parentElement?.tagName==='OL'?'1.':'-'} ${text.trim()}\n`;
  if(tag==='ul'||tag==='ol')return `${text}\n`;
  if(tag==='br')return '\n';
  return text;
 };
 return Array.from(root.childNodes).map(child=>walk(child)).join('').replace(/\n{3,}/g,'\n\n').trim();
}
