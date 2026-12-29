import {strFromU8,strToU8,unzipSync,zipSync} from 'fflate';
import type Presentation from 'pptxgenjs';
import {validateDeck,type DeckPage} from './studio-deck-layout.ts';

const font='Microsoft YaHei';
const inch=(px:number)=>px/96;
const pt=(px:number)=>px*72/96;
const chartDecks=new WeakSet<Presentation>();

export function buildPresentation(PptxGenJS:typeof import('pptxgenjs').default,title:string,pages:DeckPage[]){
 validateDeck(pages);
 const deck=new PptxGenJS();
 deck.layout='LAYOUT_WIDE';
 deck.title=title;
 deck.subject='学习课件';
 deck.theme={headFontFace:font,bodyFontFace:font};
 for(const page of pages){
  const slide=deck.addSlide();
  slide.background={color:page.background};
  for(const item of page.items){
   const box={x:inch(item.x),y:inch(item.y),w:inch(item.w),h:inch(item.h)};
   if(item.kind==='rect'){
    slide.addShape(deck.ShapeType.rect,{...box,fill:{color:item.color},line:{type:'none'}});
   }else if(item.kind==='line'){
    slide.addShape(deck.ShapeType.line,{...box,line:{color:item.color,width:pt(item.stroke)}});
   }else if(item.kind==='text'){
    // Preserve the layout's explicit breaks. PowerPoint auto-fit only
    // provides a fallback if someone edits the text in the exported file.
    slide.addText(item.text,{...box,isTextBox:true,fontFace:font,fontSize:pt(item.size),bold:!!item.bold,
     color:item.color,align:item.align??'left',valign:'middle',lang:'zh-CN',margin:0,wrap:false,
     lineSpacing:pt(item.lineHeight),paraSpaceBefore:0,paraSpaceAfter:0,fit:'shrink'});
   }else if(item.kind==='chart'){
    // Chart categories start at the bottom by default. Reverse the axis,
    // keeping the workbook and the preview in the same source order.
    const options:Presentation.IChartOpts={
     ...box,barDir:'bar',barGrouping:'clustered',barGapWidthPct:80,chartColors:[item.color],
     chartArea:{fill:{color:'FFFFFF'},roundedCorners:false},
     // @ts-expect-error PptxGenJS 3.12 emits both OOXML orientations but types only minMax.
     catAxisOrientation:'maxMin',
     catAxisLineShow:false,catAxisMajorTickMark:'none',catAxisLabelFontFace:font,
     catAxisLabelColor:'334155',catAxisLabelFontSize:13,
     valAxisHidden:true,valAxisLineShow:false,valAxisMinVal:0,valGridLine:{style:'none'},
     showValue:true,showPercent:false,showLegend:false,showTitle:false,
     dataLabelFontFace:font,dataLabelFontSize:13,dataLabelFontBold:true,dataLabelColor:'24324B',
     // A literal "%" displays 42 as 42%. A percentage format would show 4200%.
     dataLabelFormatCode:'General"'+item.unit+'"'
    };
    slide.addChart(deck.ChartType.bar,[{name:item.unit,labels:[...item.labels],values:[...item.values]}],options);
    chartDecks.add(deck);
   }
  }
 }
 return deck;
}

// PptxGenJS 3.12.0 leaves an unreferenced table with an invalid range
// and writes a blank cell for numeric zero. Only touch our single-series
// workbooks, and restore a zero only when the native chart confirms it.
function repairWorkbooks(bytes:Uint8Array){
 const files=unzipSync(bytes);
 for(const name of Object.keys(files)){
  const match=/^ppt\/embeddings\/Microsoft_Excel_Worksheet(\d+)\.xlsx$/u.exec(name);
  if(!match)continue;
  const book=unzipSync(files[name]);
  const table='xl/tables/table1.xml',sheet='xl/worksheets/sheet1.xml';
  const chart=strFromU8(files['ppt/charts/chart'+match[1]+'.xml']);
  const cache=chart.match(/<c:numCache>[\s\S]*?<\/c:numCache>/u)?.[0];
  const strings='xl/sharedStrings.xml';
  // This package version defines fonts/fills but omits the default cell
  // format. Supply it for editors that otherwise discard the style sheet.
  const styles=strFromU8(book['xl/styles.xml']);
  if(!styles.includes('<cellXfs')&&!styles.includes('<cellStyleXfs')){
   const base='<xf numFmtId="0" fontId="0" fillId="0" borderId="0"';
   const normal='<cellStyleXfs count="1">'+base+'/></cellStyleXfs>'+
    '<cellXfs count="1">'+base+' xfId="0"/></cellXfs>'+
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>';
   book['xl/styles.xml']=strToU8(styles.replace('</borders>','</borders>'+normal));
  }
  const rels=strFromU8(book['xl/worksheets/_rels/sheet1.xml.rels']);
  let worksheet=strFromU8(book[sheet]);
  // The archive already contains the relationship. Reference it from the
  // sheet and use the same first header in the table and its cell A1.
  if(!worksheet.includes('<tableParts')&&rels.includes('Id="rId1"')&&rels.includes('Target="../tables/table1.xml"')){
   worksheet=worksheet.replace('</worksheet>','<tableParts count="1"><tablePart r:id="rId1"/></tableParts></worksheet>');
   book[strings]=strToU8(strFromU8(book[strings]).replace('<t xml:space="preserve"></t>','<t>类别</t>'));
  }
  book[table]=strToU8(strFromU8(book[table]).replace(/ref="(A1:B\d+)'"/u,'ref="$1"').replace('name="Column1"','name="类别"'));
  book[sheet]=strToU8(worksheet.replace(/<c r="B(\d+)"><v><\/v><\/c>/gu,(cell,row)=>{
   if(!cache?.includes('<c:pt idx="'+(Number(row)-2)+'"><c:v>0</c:v></c:pt>'))throw Error('图表数据与工作表不符');
   return cell.replace('<v></v>','<v>0</v>');
  }));
  files[name]=zipSync(book);
 }
 return zipSync(files);
}

export async function presentationBlob(deck:Presentation):Promise<Blob>{
 const data=await deck.write({outputType:'uint8array'});
 if(!(data instanceof Uint8Array))throw Error('课件导出失败');
 const bytes=deck.version==='3.12.0'&&chartDecks.has(deck)?repairWorkbooks(data):data;
 return new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.presentationml.presentation'});
}
