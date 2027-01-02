import {parse} from './course-file-reader.ts';

export type PdfTextCoverage={pages:number;checked:number;empty:number[]};
// A local text-layer check, not OCR. It only reports coverage and never sends
// page images, accepts cached OCR text or adds client-derived text to a school index.
export async function checkPdfTextLayer(file:File):Promise<PdfTextCoverage>{
 if(!file.size||file.size>25*1024*1024||!file.name.toLowerCase().endsWith('.pdf'))throw Error('请选择 25 MB 以内的 PDF 文件。');
 const {sections,pageCount}=await parse(file,'pdf');
 return {pages:pageCount??sections.length,checked:sections.length,empty:sections.flatMap((section,i)=>section.text.trim()?[]:[i+1])};
}
