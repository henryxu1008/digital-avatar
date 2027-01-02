import {zipSync,strToU8} from 'fflate';
const red=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAECAYAAACzzX7wAAAAG0lEQVR4AWP8z8DwnwEPYGIgAJgYCAAmBgIAAASgAgY+zGOXAAAAAElFTkSuQmCC','base64');
const rels='http://schemas.openxmlformats.org/package/2006/relationships',ord='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export function wordLesson(){
 const properties={
 'word/fontTable.xml':['fontTable','<w:fonts><w:font w:name="Arial"/></w:fonts>'],
 'word/webSettings.xml':['webSettings','<w:webSettings><w:optimizeForBrowser/></w:webSettings>'],
 'word/settings.xml':['settings','<w:settings><w:defaultTabStop w:val="720"/></w:settings>'],
 'word/styles.xml':['styles','<w:styles><w:style w:type="paragraph" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>'],
 };
 const W='http://schemas.openxmlformats.org/wordprocessingml/2006/main',A='http://schemas.openxmlformats.org/drawingml/2006/main';
 const types='<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'+Object.entries(properties).map(([path,[k]])=>'<Override PartName="/'+path+'" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.'+k+'+xml"/>').join('')+'</Types>';
 const doc='<w:document xmlns:w="'+W+'" xmlns:a="'+A+'" xmlns:r="'+ord+'" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>'+
 '<w:p><w:r><w:rPr><w:b/><w:color w:val="008000"/></w:rPr><w:t>版式样张</w:t></w:r></w:p>'+
 '<w:tbl><w:tblPr><w:tblW w:w="2200" w:type="dxa"/></w:tblPr><w:tblGrid><w:gridCol w:w="2200"/></w:tblGrid><w:tr><w:tc><w:p><w:r><w:t>原表格</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'+
 '<w:p><w:r><w:drawing><wp:inline><wp:extent cx="762000" cy="381000"/><wp:docPr id="1" name="原件红图"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="red.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rImg"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="762000" cy="381000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>'+
 '<w:p><w:r><w:br w:type="page"/></w:r></w:p><w:p><w:r><w:t>第二页正文</w:t></w:r></w:p>'+
 '<w:sectPr><w:pgSz w:w="11907" w:h="16839"/><w:pgMar w:top="720" w:bottom="720" w:left="720" w:right="720"/></w:sectPr></w:body></w:document>';
 return Buffer.from(zipSync({'[Content_Types].xml':strToU8(types),'_rels/.rels':strToU8('<Relationships xmlns="'+rels+'"><Relationship Id="rDoc" Type="'+ord+'/officeDocument" Target="word/document.xml"/></Relationships>'),
 ...Object.fromEntries(Object.entries(properties).map(([path,[,xml]])=>[path,strToU8(xml.replace(/^<([^ >]+)/,(_,tag)=>'<'+tag+' xmlns:w="'+W+'"'))])),
 'word/document.xml':strToU8(doc),'word/_rels/document.xml.rels':strToU8('<Relationships xmlns="'+rels+'"><Relationship Id="rImg" Type="'+ord+'/image" Target="media/red.png"/>'+Object.entries(properties).map(([path,[k]])=>'<Relationship Id="r'+k+'" Type="'+ord+'/'+k+'" Target="'+path.split('/').pop()+'"/>').join('')+'</Relationships>'),'word/media/red.png':red}));
}
export function coloredPdf(){
 const stream='1 0 0 rg 0 0 200 100 re f\n';
 const caption='BT /F1 12 Tf 10 50 Td (Red sample) Tj ET\n';
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Resources << >> /Contents 4 0 R >>','<< /Length '+stream.length+' >>\nstream\n'+stream+'endstream','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>','<< /Length '+caption.length+' >>\nstream\n'+caption+'endstream','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
 let text='%PDF-1.4\n';const offsets=[];for(const [i,o] of objects.entries()){offsets.push(text.length);text+=(i+1)+' 0 obj\n'+o+'\nendobj\n'}
 const start=text.length;text+='xref\n0 8\n0000000000 65535 f \n'+offsets.map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 8 /Root 1 0 R >>\nstartxref\n'+start+'\n%%EOF\n';
 return Buffer.from(text);
}
