import {useEffect,useRef} from 'react';

export function VisitorGlobe(){
 const canvas=useRef<HTMLCanvasElement>(null);
 useEffect(()=>{
  const el=canvas.current,ctx=el?.getContext('2d');
  if(!el||!ctx)return;
  const motion=window.matchMedia('(prefers-reduced-motion: reduce)');
  let frame=0,angle=.35,width=0,height=0,last=0;
  const resize=()=>{
   const rect=el.getBoundingClientRect(),dpr=Math.min(window.devicePixelRatio||1,2);
   width=rect.width;height=rect.height;el.width=Math.round(width*dpr);el.height=Math.round(height*dpr);
   ctx.setTransform(dpr,0,0,dpr,0,0);
  };
  const project=(lat:number,lon:number,r:number)=>{
   const a=lon+angle,x=Math.cos(lat)*Math.sin(a),y=Math.sin(lat),z=Math.cos(lat)*Math.cos(a);
   const tilt=.23,yy=y*Math.cos(tilt)-z*Math.sin(tilt),zz=y*Math.sin(tilt)+z*Math.cos(tilt);
   return {x:width/2+x*r,y:height/2+yy*r,z:zz};
  };
  const draw=(time:number)=>{
   if(last&&!motion.matches)angle+=Math.min(time-last,40)*.00013;
   last=time;ctx.clearRect(0,0,width,height);
   const r=Math.min(width*.29,height*.39),cx=width/2,cy=height/2;
   if(r>0){
    const glow=ctx.createRadialGradient(cx,cy,r*.35,cx,cy,r*1.23);
    glow.addColorStop(0,'#c8b4ff55');glow.addColorStop(.65,'#8f72ff35');glow.addColorStop(1,'#8f72ff00');
    ctx.beginPath();ctx.arc(cx,cy,r*1.23,0,Math.PI*2);ctx.fillStyle=glow;ctx.fill();
    const sphere=ctx.createRadialGradient(cx-r*.36,cy-r*.4,r*.04,cx,cy,r);
    sphere.addColorStop(0,'#a997efaa');sphere.addColorStop(.62,'#5940bbaa');sphere.addColorStop(1,'#271867dd');
    ctx.beginPath();ctx.arc(cx,cy,r,0,Math.PI*2);ctx.fillStyle=sphere;ctx.fill();
    ctx.strokeStyle='#d5c8ff99';ctx.lineWidth=1;ctx.stroke();
    const line=(points:{x:number;y:number;z:number}[])=>{
     ctx.beginPath();let drawing=false;
     for(const p of points){if(p.z<0){drawing=false;continue}if(!drawing){ctx.moveTo(p.x,p.y);drawing=true}else ctx.lineTo(p.x,p.y)}
     ctx.strokeStyle='#c5b7ff52';ctx.lineWidth=.75;ctx.stroke();
    };
    for(let i=-5;i<=5;i++)line(Array.from({length:101},(_,j)=>project(i*Math.PI/12,j*Math.PI/50,r)));
    for(let i=0;i<12;i++)line(Array.from({length:81},(_,j)=>project(-Math.PI/2+j*Math.PI/80,i*Math.PI/6,r)));
    for(let i=0;i<130;i++){
     const p=project(Math.asin(1-2*(i+.5)/130),i*2.399963,r*1.005);
     if(p.z<0)continue;
     ctx.beginPath();ctx.arc(p.x,p.y,i%13===0?2.5:1.15,0,Math.PI*2);
     ctx.fillStyle=i%13===0?'#fff0ce':'#e1d7ffb0';ctx.fill();
    }
    const core=ctx.createRadialGradient(cx,cy,0,cx,cy,r*.22);
    core.addColorStop(0,'#fff0daee');core.addColorStop(.18,'#ded0ffdd');core.addColorStop(.48,'#b599ff66');core.addColorStop(1,'#ae90ff00');
    ctx.fillStyle=core;ctx.beginPath();ctx.arc(cx,cy,r*.22,0,Math.PI*2);ctx.fill();
    ctx.beginPath();ctx.moveTo(cx,cy-r*.055);ctx.lineTo(cx+r*.045,cy);ctx.lineTo(cx,cy+r*.055);ctx.lineTo(cx-r*.045,cy);ctx.closePath();
    ctx.fillStyle='#f5eaff';ctx.fill();
    for(const [rotation,scale] of [[-.27,1.44],[.38,1.3]]){
     ctx.beginPath();ctx.ellipse(cx,cy,r*scale,r*.39,rotation,0,Math.PI*2);
     ctx.strokeStyle='#d6c7ff65';ctx.lineWidth=1;ctx.stroke();
     const t=angle*1.4+rotation,ex=r*scale*Math.cos(t),ey=r*.39*Math.sin(t);
     const nx=cx+ex*Math.cos(rotation)-ey*Math.sin(rotation),ny=cy+ex*Math.sin(rotation)+ey*Math.cos(rotation);
     ctx.beginPath();ctx.arc(nx,ny,3,0,Math.PI*2);ctx.fillStyle='#fff0ce';ctx.fill();
    }
   }
   if(!motion.matches)frame=requestAnimationFrame(draw);
  };
  const refresh=()=>{cancelAnimationFrame(frame);last=0;frame=requestAnimationFrame(draw)};
  const observer=new ResizeObserver(()=>{resize();refresh()});observer.observe(el);resize();refresh();
  motion.addEventListener('change',refresh);
  return()=>{cancelAnimationFrame(frame);observer.disconnect();motion.removeEventListener('change',refresh)};
 },[]);
 return <canvas ref={canvas} className="visitor-globe" aria-hidden="true"/>;
}
