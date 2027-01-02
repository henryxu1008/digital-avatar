import type {StudioOutput} from './studio-tasks';

const xml=(value:string)=>value.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
function lines(value:string,maxCharacters:number,maxLines:number){
 const output:string[]=[];
 for(const paragraph of value.replace(/\r/g,'').split('\n')){
  let line='';
  for(const character of Array.from(paragraph.trim())){
   if(line.length>=maxCharacters){output.push(line);line='';if(output.length>=maxLines)break}
   line+=character;
  }
  if(line&&output.length<maxLines)output.push(line);
  if(output.length>=maxLines)break;
 }
 if(output.length<maxLines&&value.replace(/\s/g,'').length>output.join('').replace(/\s/g,'').length)output.push('…');
 else if(output.length===maxLines&&output.at(-1)&&Array.from(output.at(-1)!).length===maxCharacters)output[output.length-1]=Array.from(output.at(-1)!).slice(0,-1).join('')+'…';
 return output;
}
export function studioInfographicSvg(title:string,output:StudioOutput){
 const width=1200,columns=3,gap=20,outer=44,cardWidth=(width-outer*2-gap*(columns-1))/columns,cardHeight=192,rowGap=18,rows=Math.ceil(output.cards.length/columns),height=outer+126+rows*(cardHeight+rowGap)+54;
 const colors=[['#5548c8','#eeeaff'],['#287c78','#e8f5f2'],['#b16c36','#fff2e8']];
 const cards=output.cards.map((card,index)=>{
  const row=Math.floor(index/columns),column=index%columns,x=outer+column*(cardWidth+gap),y=outer+126+row*(cardHeight+rowGap),[accent,tint]=colors[index%colors.length];
  const heading=lines(card.heading,22,2),body=lines(card.text,28,4),source=lines(card.source+' · '+card.label,48,1);
  return `<g><rect x="${x}" y="${y}" width="${cardWidth}" height="${cardHeight}" rx="18" fill="#fff" stroke="#e3e0f0"/><rect x="${x}" y="${y}" width="7" height="${cardHeight}" rx="3.5" fill="${accent}"/><circle cx="${x+36}" cy="${y+34}" r="18" fill="${tint}"/><text x="${x+36}" y="${y+40}" text-anchor="middle" font-family="Arial,sans-serif" font-size="15" font-weight="700" fill="${accent}">${String(index+1).padStart(2,'0')}</text>${heading.map((line,i)=>`<text x="${x+68}" y="${y+31+i*23}" font-family="Arial,sans-serif" font-size="17" font-weight="700" fill="#282640">${xml(line)}</text>`).join('')}${body.map((line,i)=>`<text x="${x+24}" y="${y+91+i*22}" font-family="Arial,sans-serif" font-size="13" fill="#53536b">${xml(line)}</text>`).join('')}<line x1="${x+24}" y1="${y+158}" x2="${x+cardWidth-24}" y2="${y+158}" stroke="#eeedf4"/><text x="${x+24}" y="${y+178}" font-family="Arial,sans-serif" font-size="10" fill="#77778c">${xml(source[0]||'课程资料来源')}</text></g>`;
 }).join('');
 const heading=lines(title||'课程知识信息图',32,1)[0]||'课程知识信息图';
 return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#f8f7ff"/><stop offset="1" stop-color="#eef6ff"/></linearGradient><linearGradient id="banner" x1="0" y1="0" x2="1" y2="0"><stop stop-color="#5b4dd0"/><stop offset="1" stop-color="#8578ed"/></linearGradient></defs><rect width="100%" height="100%" rx="26" fill="url(#bg)"/><rect x="${outer}" y="${outer}" width="${width-outer*2}" height="102" rx="20" fill="url(#banner)"/><text x="${outer+28}" y="${outer+43}" font-family="Arial,sans-serif" font-size="13" font-weight="700" letter-spacing="2" fill="#e6e2ff">课程知识信息图</text><text x="${outer+28}" y="${outer+78}" font-family="Arial,sans-serif" font-size="25" font-weight="700" fill="#fff">${xml(heading)}</text><text x="${width-outer-26}" y="${outer+62}" text-anchor="end" font-family="Arial,sans-serif" font-size="12" fill="#f3f1ff">${output.cards.length} 个知识要点</text>${cards}<text x="${outer}" y="${height-22}" font-family="Arial,sans-serif" font-size="11" fill="#74748a">根据所选课程资料整理 · 请结合原文核对</text></svg>`;
}
export function studioInfographicDataUrl(title:string,output:StudioOutput){return 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(studioInfographicSvg(title,output))}
export function downloadStudioInfographic(title:string,output:StudioOutput){
 const blob=new Blob([studioInfographicSvg(title,output)],{type:'image/svg+xml;charset=utf-8'}),url=URL.createObjectURL(blob),anchor=document.createElement('a');
 anchor.href=url;anchor.download=(title||'课程知识信息图').replace(/[\\/:*?"<>|]/g,'_').slice(0,80)+'.svg';document.body.append(anchor);anchor.click();anchor.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export function downloadStudioInfographicPng(title:string,output:StudioOutput,allowed=()=>true){
 const svgUrl=studioInfographicDataUrl(title,output),image=new Image(),rows=Math.ceil(output.cards.length/3),canvas=document.createElement('canvas'),context=canvas.getContext('2d');
 if(!context)return;
 canvas.width=2400;canvas.height=(44+126+rows*(192+18)+54)*2;
 image.onload=()=>{if(!allowed())return;context.drawImage(image,0,0,canvas.width,canvas.height);canvas.toBlob(blob=>{if(!blob||!allowed())return;const url=URL.createObjectURL(blob),anchor=document.createElement('a');anchor.href=url;anchor.download=(title||'课程知识信息图').replace(/[\\/:*?"<>|]/g,'_').slice(0,80)+'.png';document.body.append(anchor);anchor.click();anchor.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000)},'image/png')};
 image.src=svgUrl;
}
