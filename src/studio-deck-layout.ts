import {layoutWithLines,measureLineStats,measureNaturalWidth,prepareWithSegments} from '@chenglou/pretext';
import {directedLayout} from './directed-layout.ts';
import {slideBranch,slideChart} from './studio-deck-data.ts';
import {citationText,slideCitationIndices} from './studio-outline.ts';
import {lessonParagraphs} from './studio-lesson-text.ts';
import type {StudioOutput} from './studio-tasks.ts';

type Layout=NonNullable<StudioOutput['slides']>[number]['type']|'legacy';
type Box={x:number;y:number;w:number;h:number};
type Text=Box&{kind:'text';text:string;size:number;lineHeight:number;color:string;bold?:boolean;align?:'left'|'center'|'right'};
export type DeckItem=(Text|
 (Box&{kind:'rect';color:string})|
 (Box&{kind:'line';color:string;stroke:number})|
 (Box&{kind:'chart';color:string;labels:string[];values:number[];unit:string}))&{branch?:boolean;body?:boolean};
export type DeckPage={
 cardIndex:number;layout:Layout;heading:string;part:number;background:string;items:DeckItem[]
};
export const deckFont='"Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif';
export const layoutNames:Record<Layout,string>={
 objective:'学习目标',concept:'核心概念',example:'案例分析',practice:'课堂练习',summary:'要点回顾',legacy:'课程讲义'
};

export function validateDeck(pages:DeckPage[]){
 if(!pages.length)throw Error('课件缺少可展示的内容');
 for(const [i,page] of pages.entries()){
  const fail=()=>{throw Error('课件排版检查未通过（第 '+(i+1)+' 页）')};
  const content:Box[]=[];
  for(const item of page.items){
   const {x,y,w,h}=item;
   if(![x,y,w,h].every(Number.isFinite)||x<0||y<0||w<0||h<0||x+w>1280.01||y+h>720.01)fail();
   if(item.kind==='line'){
    if(!Number.isFinite(item.stroke)||item.stroke<=0||!w&&!h)fail();
    continue;
   }
   if(!w||!h)fail();
   if(item.kind==='rect')continue;
   if(item.kind==='text'){
    if(!Number.isFinite(item.size)||item.size<=0||!Number.isFinite(item.lineHeight)||item.lineHeight<item.size||
     item.lineHeight*item.text.split('\n').length>h+.01)fail();
   }else if(!item.labels.length||item.labels.length!==item.values.length||
    item.labels.some(s=>!s.trim())||item.values.some(n=>!Number.isFinite(n)||n<0))fail();
   if(content.some(b=>Math.min(x+w,b.x+b.w)-Math.max(x,b.x)>.01&&
     Math.min(y+h,b.y+b.h)-Math.max(y,b.y)>.01))fail();
   content.push(item);
  }
 }
}

// The same explicit lines are used in the SVG and the editable text boxes.
// Reserve a small amount of width for Office font substitution.
function wrap(text:string,size:number,width:number,bold=false){
 const font=(bold?'700 ':'400 ')+size+'px '+deckFont;
 const run=prepareWithSegments(text,font);
 let high=width*.94;
 const {lineCount}=measureLineStats(run,high);
 // At two lines prefer a clause boundary when both halves fit. In
 // particular, keep an expression such as “状态=已确认” on one line.
 if(lineCount===2&&size>=22&&text.length<=240){
  const breaks=Array.from(text.matchAll(/[，。！？；、]/gu),m=>m.index+1)
   .sort((a,b)=>Math.abs(a-text.length/2)-Math.abs(b-text.length/2));
  for(const i of breaks.slice(0,4)){
   const pair=[text.slice(0,i).trim(),text.slice(i).trim()];
   if(!pair[1])continue;
   const widths=pair.map(s=>measureNaturalWidth(prepareWithSegments(s,font)));
   const longer=Math.max(...widths);
   if(longer<=high&&Math.min(...widths)>=longer*.45)return pair;
  }
 }
 // Balance short labels and bullets without adding lines or shrinking
 // the font. A greedy fit often strands one Chinese glyph on the last line.
 if(lineCount>1&&lineCount<=5){
  let low=0;
  while(high-low>1){
   const mid=(low+high)/2;
   if(measureLineStats(run,mid).lineCount>lineCount)low=mid;
   else high=mid;
  }
 }
 const {lines}=layoutWithLines(run,high,Math.ceil(size*1.4));
 if(lines.some(l=>l.width>width))throw Error('课件文字超出可用宽度');
 return lines.map(l=>l.text);
}
function text(value:string,x:number,y:number,w:number,size:number,color:string,bold=false,align:Text['align']='left',lineHeight=Math.ceil(size*1.4)):Text{
 return {kind:'text',text:value,x,y,w,h:lineHeight*value.split('\n').length,size,color,bold,align,lineHeight};
}
const rect=(x:number,y:number,w:number,h:number,color:string):DeckItem=>({kind:'rect',x,y,w,h,color});
const line=(x:number,y:number,w:number,h:number,color:string,stroke=2):DeckItem=>({kind:'line',x,y,w,h,color,stroke});

const themes={
 objective:{paper:'152640',ink:'FFFFFF',accent:'73E3CB',secondary:'BACADC',rule:'3A506A'},
 concept:{paper:'FFFFFF',ink:'172744',accent:'5047B6',secondary:'53647C',rule:'D8DEEB'},
 example:{paper:'FFFAF2',ink:'3E2D22',accent:'AD491D',secondary:'795A44',rule:'E8D8C7'},
 practice:{paper:'F3F7FE',ink:'142B4C',accent:'135AB2',secondary:'526680',rule:'C4D6ED'},
 summary:{paper:'F0F9F6',ink:'113B38',accent:'067866',secondary:'456D69',rule:'C0DBD4'},
 legacy:{paper:'FFFFFF',ink:'1C2E48',accent:'5047B6',secondary:'56667D',rule:'D9E0EC'}
};
type Theme=typeof themes[Layout];

// A compact subset of the original tree. Dagre allocates space using the
// measured node sizes; the lines and labels remain native slide elements.
function branchItems(branch:ReturnType<typeof slideBranch>,area:Box,theme:Theme){
 const items:DeckItem[]=[];
 if(branch.length<2)return items;
 const nodes=branch.map(({heading},i)=>{
  const lines=wrap(heading,22,222,true);
  return {id:String(i),lines,width:246,height:Math.max(70,lines.length*30+24)};
 });
 const edges=branch.slice(1).map((node,i)=>({source:String(node.parent),target:String(i+1)}));
 const graph=directedLayout(nodes,edges,{rankdir:'LR',nodesep:22,ranksep:54},{disableOptimalOrderHeuristic:true});
 if(graph.height>area.h||graph.width>area.w)return items;
 const left=area.x+(area.w-graph.width)/2,top=area.y+(area.h-graph.height)/2;
 const root=graph.points.get('0')!;
 const split=left+root.x+nodes[0].width/2+27;
 const children=nodes.slice(1).map(n=>top+graph.points.get(n.id)!.y);
 const upper=Math.min(...children),lower=Math.max(...children);
 const wire=theme===themes.objective?'8DA9BD':'788AAC';
 items.push(line(split-27,top+root.y,27,0,wire,3));
 if(lower>upper)items.push(line(split,upper,0,lower-upper,wire,3));
 for(const y of children)items.push(line(split,y,27,0,wire,3));
 for(const [i,n] of nodes.entries()){
  const p=graph.points.get(n.id)!;
  const dark=theme===themes.objective,selected=branch[i].active;
  items.push(rect(left+p.x-n.width/2,top+p.y-n.height/2,n.width,n.height,
   selected?theme.accent:dark?'294260':'E9ECFA'));
  items.push(text(n.lines.join('\n'),left+p.x-111,top+p.y-n.lines.length*15,222,22,
   selected?(dark?'122F3D':'FFFFFF'):theme.ink,true,'center',30));
 }
 return items.map(item=>({...item,branch:true}));
}

type Row={number:number;lines:string[];size:number;lineHeight:number;bold:boolean};
const rowHeight=(row:Row)=>row.lines.length*row.lineHeight;
const gap=20;
function paginate(rows:Row[],height:number){
 const pages:Row[][]=[];
 let page:Row[]=[],used=0;
 function advance(){if(page.length)pages.push(page);page=[];used=0}
 for(const row of rows){
  if(used&&used+gap+rowHeight(row)>height)advance();
  const capacity=Math.floor(height/row.lineHeight);
  if(capacity<1)throw Error('标题或出处过长，无法容纳正文');
  for(let start=0;start<row.lines.length;start+=capacity){
   if(start)advance();
   const chunk={...row,lines:row.lines.slice(start,start+capacity)};
   used+=(page.length?gap:0)+rowHeight(chunk);
   page.push(chunk);
  }
 }
 advance();
 return pages;
}

function drawRows(items:DeckItem[],rows:Row[],area:Box,layout:Layout){
 const theme=themes[layout],numbered=layout==='objective'||layout==='practice'||layout==='example';
 const indent=numbered?72:40;
 const height=rows.reduce((n,row)=>n+rowHeight(row),0);
 const space=rows.length>1?Math.min(54,(area.h-height)/(rows.length-1)):0;
 let y=area.y+(area.h-height-space*(rows.length-1))/2;
 for(const [index,row] of rows.entries()){
  const {x,w}=area;
  if(layout==='practice'){
   items.push(rect(x,y+(row.lineHeight-38)/2,44,38,theme.accent));
   items.push(text(String(row.number),x,y+(row.lineHeight-32)/2,44,22,'FFFFFF',true,'center',32));
  }else if(numbered){
   items.push(text(String(row.number).padStart(2,'0'),x,y,56,24,theme.accent,true,'left',row.lineHeight));
  }else if(layout==='concept'&&row.number===1){
   items.push(rect(x,y+4,7,rowHeight(row)-8,theme.accent));
  }else{
   items.push(rect(x,y+row.lineHeight/2-5,layout==='summary'?20:10,layout==='summary'?5:10,theme.accent));
  }
  items.push({...text(row.lines.join('\n'),x+indent,y,w-indent,row.size,theme.ink,row.bold,'left',row.lineHeight),body:true});
  y+=rowHeight(row);
  if(index<rows.length-1&&layout!=='concept')items.push(line(x,y+space/2,w,0,theme.rule,1));
  y+=space;
 }
}

// Give the case a separate title column when its examples fit alongside.
// Dense cases retain the wider page and normal continuation rules.
function caseStudy(heading:string,bullets:string[],bottom:number,size:number){
 const label=wrap(heading,46,396,true);
 const rows=bullets.map((bullet,index)=>({
  number:index+1,lines:wrap(bullet,size,528),size,lineHeight:Math.ceil(size*1.4),bold:false
 }));
 const available=bottom-122;
 if(label.length>5||rows.reduce((sum,row)=>sum+rowHeight(row)+gap,0)>available)return;
 const items:DeckItem[]=[
  rect(0,0,518,bottom,'763A22'),
  rect(68,48,36,5,'FFBC84'),...(heading===layoutNames.example?[]:[text(layoutNames.example,120,35,280,22,'FFDBAF',true)]),
  text(label.join('\n'),68,(bottom-label.length*61)/2,396,46,'FFFFFF',true,'left',61)
 ];
 drawRows(items,rows,{x:600,y:61,w:600,h:available},'example');
 return items;
}

type PageReference={credit:Text;refs:number[]};
function cardPages(output:StudioOutput,cardIndex:number,references:PageReference[],sourcePrefix:string):DeckPage[]{
 const card=output.cards[cardIndex],slide=output.slides?.[cardIndex];
 const layout:Layout=slide&&Object.hasOwn(layoutNames,slide.type)&&slide.heading===card.heading&&
  Array.isArray(slide.bullets)&&slide.bullets.join('\n')===card.text?slide.type:'legacy';
 const theme=themes[layout];
 const title=card.heading.trim(),refs=slideCitationIndices(output,cardIndex);
 const citation=sourcePrefix+citationText(refs.map(i=>output.cards[i]));
 // Public V1 pages flatten all citations into the displayed location. A
 // composite slide can have five 250-character names and 150-character labels.
 const publicList=layout==='legacy'&&card.label.includes('；')&&output.cards.some(other=>
  other!==card&&card.label.endsWith('；'+citationText([other])));
 const multiple=refs.length>1||publicList;
 if(!title||title.length>300||citation.length>(multiple?2100:800)||card.text.length>16000)
  throw Error('课件内容不适合自动排版');
 let size=layout==='objective'?58:50;
 let heading=wrap(title,size,1140,true);
 while(size>32&&heading.length>2){size-=2;heading=wrap(title,size,1140,true)}
 const titleBox=text(heading.join('\n'),68,85,1140,size,theme.ink,true,'left',Math.ceil(size*1.25));
 let source=wrap(citation,16,1020);
 const compact=multiple&&source.length>4;
 if(compact)source=[sourcePrefix+'详见各主题正文页'];
 const footY=694-22*source.length;
 const bodyY=titleBox.y+titleBox.h+29,bodyH=footY-52-bodyY;
 const original=card.text.split(/\r\n|[\r\n\u2028\u2029]/u).map(s=>s.trim()).filter(Boolean);
 const bullets=output.coverage?.course?.version===2&&(layout==='concept'||layout==='example')?
  lessonParagraphs(original,card.evidence):original;
 if(!bullets.length)throw Error('课件缺少可展示的内容');
 const chart=layout==='legacy'?undefined:slideChart(output,cardIndex);
 const diagram=layout==='objective'||layout==='concept'?slideBranch(output,cardIndex):[];
 const area={x:656,y:bodyY,w:556,h:bodyH};
 let visual:DeckItem[]=chart?[{kind:'chart',...area,...chart,color:layout==='objective'?'147E76':theme.accent}]:
  branchItems(diagram,area,theme);
 const indent=layout==='objective'||layout==='practice'||layout==='example'?72:40;
 const bodySize=card.text.length>120?29:card.text.length>64?31:bullets.length>3?32:36;
 const credit=text(source.join('\n'),68,footY,1020,16,theme.secondary,false,'left',22);
 if(compact&&refs.length>1)references.push({credit,refs});
 const footer=[line(68,footY-17,1144,0,theme.rule,1),credit];
 if(layout==='example'&&!chart){
  const example=caseStudy(title,bullets,footY-18,bodySize);
  if(example)return [{layout,cardIndex,part:0,heading:title,background:theme.paper,items:[...example,...footer]}];
 }
 function blocks(width:number){
  return paginate(bullets.map((bullet,i)=>{
   const lead=layout==='concept'&&i===0&&!(original.length>1&&bullets.length===1&&bullet.length>120);
   const size=lead?bodySize+4:bodySize;
   return {number:i+1,size,bold:lead,lineHeight:Math.ceil(size*1.4),lines:wrap(bullet,size,width-indent,lead)};
  }),bodyH);
 }
 let width=visual.length?536:1144;
 let groups=blocks(width);
 // Never fragment the original data across pages beside a complete chart.
 // Prefer a full-width lesson to an unnecessary continuation beside a map.
 if(visual.length&&groups.length>1){
  visual=[];width=1144;groups=blocks(width);
 }
 return groups.map((rows,part)=>{
  const items:DeckItem[]=[
   rect(68,48,36,5,theme.accent),...(title===layoutNames[layout]?[]:[text(layoutNames[layout],120,35,400,22,theme.accent,true)]),
   titleBox,...footer
  ];
  if(part)items.push(text('续页 '+(part+1),888,35,324,21,theme.secondary,false,'right'));
  drawRows(items,rows,{x:68,y:bodyY,w:width,h:bodyH},layout);
  items.push(...visual);
  return {layout,cardIndex,part,heading:title,background:theme.paper,items};
 });
}

export function deckPages(output:StudioOutput,sourcePrefix='来源：'):DeckPage[]{
 const references:PageReference[]=[];
 const pages=output.cards.flatMap((_,index)=>cardPages(output,index,references,sourcePrefix));
 // Page numbers are known only after pagination, including continuations.
 for(const {credit,refs} of references){
  const numbers=refs.map(ref=>pages.findIndex(p=>p.cardIndex===ref)+1);
  if(numbers.every(Boolean))credit.text=sourcePrefix+'详见第 '+numbers.join('、')+' 页';
 }
 for(const [i,page] of pages.entries()){
  page.items.push(text((i+1)+'/'+pages.length,1096,671,116,17,themes[page.layout].secondary,true,'right'));
 }
 validateDeck(pages);
 return pages;
}
