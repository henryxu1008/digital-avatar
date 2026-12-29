export function downloadStudioFile(file:Blob,filename:string){
 const anchor=document.createElement('a'),url=URL.createObjectURL(file);
 try{
  anchor.href=url;
  anchor.download=filename;
  document.body.appendChild(anchor);
  anchor.click();
 }finally{
  anchor.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
}
