import {useRef,useState} from 'react';
import {Download} from 'lucide-react';
import {downloadStudioFile} from './studio-download';
import type {StudioOutput} from './studio-tasks';
import type {MapDirection,MapTopic} from './studio-map-layout';
import {mapBounds} from './studio-map-layout';
import {MapGraphic} from './studio-map-graphic';
import {mapImage,mapMarkdown} from './studio-map-export';

export function StudioMapDownloads({title,output,nodes,direction,allowed,notify,beforeDownload}:{
 title:string;output:StudioOutput;nodes:MapTopic[];direction:MapDirection;
 allowed:()=>boolean;notify:(message:string)=>void
 beforeDownload?:()=>Promise<boolean>
}){
 const snapshot=useRef<SVGSVGElement>(null),[busy,setBusy]=useState(false);
 const box=mapBounds(nodes);
 const width=Math.ceil(box.right-box.left),height=Math.ceil(box.bottom-box.top);
 async function save(format:'svg'|'png'|'md'){
  if(busy||!snapshot.current||!allowed())return;
  const graphic=snapshot.current;
  setBusy(true);
  try{
   const file=format==='md'?new Blob([mapMarkdown(output,title)],{type:'text/markdown;charset=utf-8'}):await mapImage(graphic,format);
   // A PNG can finish after the dialog closes or the course is revoked.
   if(beforeDownload&&!await beforeDownload())return;
   if(snapshot.current!==graphic||!allowed())return;
   downloadStudioFile(file,(title.replace(/[\\/:*?"<>|]/g,'_').slice(0,90)||'思维导图')+'.'+format);
  }catch(error){
   if(snapshot.current===graphic)notify(error instanceof Error?error.message:'导图导出失败，请重试。');
  }finally{setBusy(false)}
 }
 return <>
  <div className="studio-map-files" role="group" aria-label="导出完整导图" aria-busy={busy}>
   <span><Download size={15} aria-hidden="true"/>导出完整导图</span>
   <button type="button" aria-label="导出 SVG" disabled={busy} onClick={()=>void save('svg')}>SVG</button>
   <button type="button" aria-label="导出 PNG" disabled={busy} onClick={()=>void save('png')}>PNG</button>
   <button type="button" aria-label="导出 Markdown" disabled={busy} onClick={()=>void save('md')}>Markdown</button>
  </div>
  <div hidden>
   <svg ref={snapshot} width={width} height={height} viewBox={[box.left,box.top,width,height].join(' ')}>
    <title>{title}</title>
    <rect x={box.left} y={box.top} width={width} height={height} fill="#FFFFFF"/>
    <MapGraphic nodes={nodes} direction={direction}/>
   </svg>
  </div>
 </>;
}
