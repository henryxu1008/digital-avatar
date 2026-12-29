import {dragEnable} from 'd3-drag';
import {select} from 'd3-selection';
import {zoom,zoomIdentity,zoomTransform} from 'd3-zoom';

type ViewportOptions={
 bounds:()=>{left:number;right:number;top:number;bottom:number};
 bottomInset?:number;
 onZoom?:(k:number)=>void;
 maxFit?:number;
 minScale?:number;
 maxScale?:number;
};

// The SVG owns input. Only its content layer moves, so a node drag can keep
// using graph coordinates and controls outside that layer stay fixed.
export function installGraphViewport(svg:SVGSVGElement,layer:SVGGElement,options:ViewportOptions){
 const {bounds,bottomInset=0,onZoom,maxFit=1.28,minScale=0.05,maxScale=3}=options;
 const canvas=select(svg),group=select(layer);
 const transform=layer.getAttribute('transform'),touchAction=svg.style.touchAction;
 const highlight=svg.style.getPropertyValue('-webkit-tap-highlight-color');
 let releasePan:(()=>void)|undefined;
 const behavior=zoom<SVGSVGElement,unknown>().scaleExtent([minScale,maxScale])
  .on('start.viewport',event=>{
   if(event.sourceEvent?.type!=='mousedown')return;
   // D3 captures a mouse pan on the window. If the view closes mid-pan,
   // release only this gesture, never a new one owned by another canvas.
   const view:Window=event.sourceEvent.view,windowEvents=select(view);
   const up=windowEvents.on('mouseup.zoom');
   releasePan=()=>{
    if(!up||windowEvents.on('mouseup.zoom')!==up)return;
    windowEvents.on('mousemove.zoom mouseup.zoom',null);
    dragEnable(view);
   };
  })
  .on('end.viewport',event=>{if(event.sourceEvent?.type==='mouseup')releasePan=undefined})
  .on('zoom.viewport',event=>{
   group.attr('transform',event.transform.toString());
   onZoom?.(event.transform.k);
  });
 canvas.style('touch-action','none').call(behavior).on('dblclick.zoom',null);

 function fit(){
  const {clientWidth:w,clientHeight:h}=svg;
  if(!w||!h)return;
  const {left,right,top,bottom}=bounds();
  if(right<left||bottom<top)return;
  const height=Math.max(1,h-bottomInset);
  // Fitting an unusually large graph can go below the manual zoom range.
  const k=Math.min(maxFit,maxScale,w/(right-left),height/(bottom-top));
  canvas.call(behavior.transform,zoomIdentity.translate(w/2,height/2).scale(k).translate(-(left+right)/2,-(top+bottom)/2));
 }
 function scale(factor:number){canvas.call(behavior.scaleBy,factor)}
 function center(point:{x:number;y:number}){
  const k=Math.min(maxScale,Math.max(1,minScale,zoomTransform(svg).k));
  canvas.call(behavior.transform,zoomIdentity.translate(svg.clientWidth/2,svg.clientHeight/2).scale(k).translate(-point.x,-point.y));
 }
 fit();
 let width=svg.clientWidth,height=svg.clientHeight;
 const resize=new ResizeObserver(()=>{
  if(width===svg.clientWidth&&height===svg.clientHeight)return;
  width=svg.clientWidth;height=svg.clientHeight;fit();
 });
 resize.observe(svg);
 function destroy(){
  resize.disconnect();
  releasePan?.();
  behavior.on('.viewport',null);
  // A wheel gesture lives briefly beyond the last scroll event. A new
  // viewport on this same SVG must not inherit that gesture's listeners.
  const gesture=canvas.property('__zooming');
  if(gesture?.wheel)clearTimeout(gesture.wheel);
  canvas.on('.zoom',null).property('__zooming',null).property('__zoom',null);
  svg.style.touchAction=touchAction;
  svg.style.setProperty('-webkit-tap-highlight-color',highlight);
  group.attr('transform',transform);
 }
 return {fit,scale,center,destroy};
}
