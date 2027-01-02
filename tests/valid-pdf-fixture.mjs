// Use a real text layer and xref table, not a string masquerading as a PDF.
export function pdfFile(words){
 const body='BT /F1 12 Tf 20 200 Td ('+words+') Tj ET';
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [4 0 R] /Count 1 >>',
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>',
  '<< /Length '+body.length+' >>\nstream\n'+body+'\nendstream'];
 let file='%PDF-1.4\n',xref='0000000000 65535 f \n';
 for(const [i,body] of objects.entries()){
  xref+=String(file.length).padStart(10,'0')+' 00000 n \n';
  file+=i+1+' 0 obj\n'+body+'\nendobj\n';
 }
 return Buffer.from(file+'xref\n0 6\n'+xref+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+file.length+'\n%%EOF\n');
}
