import type {StudioOutput} from './studio-tasks';

export async function studioPresentationFile(title:string,output:StudioOutput,options?:{subject?:string;sourcePrefix?:string}){
 const [{default:PptxGenJS},{deckPages},{buildPresentation,presentationBlob}]=await Promise.all([
  import('pptxgenjs'),import('./studio-deck-layout'),import('./studio-deck-pptx')
 ]);
 const deck=buildPresentation(PptxGenJS,title,deckPages(output,options?.sourcePrefix));
 if(options?.subject)deck.subject=options.subject;
 return presentationBlob(deck);
}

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
