// Runs in an opaque sandbox. The parent sends one verified buffer on a new,
// private MessagePort. The frame has no cookies, storage, network or popups.
window.addEventListener('message',async function receive(e){
 if(e.source!==parent||e.data!=='open-docx'||e.ports.length!==1)return;
 window.removeEventListener('message',receive);
 const port=e.ports[0],paper=document.getElementById('paper');
 let rendered=false,started=false,factor=1;
 function fit(){
  const p=paper.querySelector('section.docx');
  if(p){const base=p.offsetWidth+16;paper.style.zoom=String(Math.min(1,document.documentElement.clientWidth/base)*factor)}
 }
 document.addEventListener('click',e=>{if(e.target.closest?.('a,form'))e.preventDefault()},true);
 document.addEventListener('submit',e=>e.preventDefault(),true);
 window.addEventListener('resize',fit);
 document.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();port.postMessage({close:true})}});
 port.onmessage=async({data})=>{
  if(data?.zoom>=0.5&&data.zoom<=2){factor=data.zoom;fit()}
  if(started||!(data?.bytes instanceof ArrayBuffer))return;
  started=true;
  try{
   await window.docx.renderAsync(data.bytes,paper,paper,{ignoreFonts:true,renderAltChunks:false,renderComments:false,renderChanges:false,
    useBase64URL:true,breakPages:true,ignoreLastRenderedPageBreak:false,experimental:false,debug:false});
   if(!paper.querySelector('section.docx'))throw Error('layout unavailable');
   for(const a of paper.querySelectorAll('a')){a.removeAttribute('href');a.removeAttribute('target')}
   for(const img of paper.querySelectorAll('img')){if(!img.src.startsWith('data:'))throw Error('missing image');await img.decode()}
   fit();rendered=true;port.postMessage({ok:true});
  }catch{if(!rendered){paper.replaceChildren();port.postMessage({ok:false})}}
 };
 port.start();port.postMessage({ready:true});
});
