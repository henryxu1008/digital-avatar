import {strFromU8} from 'fflate';

const relNS='http://schemas.openxmlformats.org/package/2006/relationships';
const typeNS='http://schemas.openxmlformats.org/package/2006/content-types';
function root(b:Uint8Array|undefined,name:string,ns:string){
 if(!b?.length||b.length>512*1024)throw Error('metadata size');
 const source=strFromU8(b);
 if(/<!DOCTYPE|<!ENTITY/i.test(source))throw Error('unsupported metadata');
 const xml=new DOMParser().parseFromString(source,'application/xml'),r=xml.documentElement;
 if(!r||r.localName!==name||r.namespaceURI!==ns||xml.getElementsByTagName('parsererror').length)throw Error('invalid metadata');
 return r;
}
function unique(m:Map<string,string>,key:string,val:string){
 if(!key||!val||m.has(key))throw Error('ambiguous content type');m.set(key,val);
}
const xmlType=(s:string)=>s==='application/xml'||s==='text/xml'||/^application\/vnd\.(?:openxmlformats-|ms-)[a-z0-9.+-]+\+xml$/i.test(s);
export function verifyDocxParts(files:Record<string,Uint8Array>,measure:(bytes:Uint8Array,mime:string)=>void){
 const types=root(files['[Content_Types].xml'],'Types',typeNS),ext=new Map<string,string>(),parts=new Map<string,string>();
 for(let i=0;i<types.childNodes.length;i++){const n=types.childNodes[i] as Element;if(n.nodeType!==1)continue;
  const mime=(n.getAttribute('ContentType')||'').trim().toLowerCase();
  if(n.namespaceURI!==typeNS)throw Error('unknown declaration');
  if(n.localName==='Default'){
   const suffix=n.getAttribute('Extension')||'';if(!/^[a-z0-9]+$/i.test(suffix))throw Error('invalid part extension');
   unique(ext,suffix.toLowerCase(),mime);
  }else if(n.localName==='Override'){
   const path=n.getAttribute('PartName')||'';
   if(!path.startsWith('/')||!Object.hasOwn(files,path.slice(1)))throw Error('unknown part override');
   unique(parts,path,mime);
  }
  else throw Error('unknown declaration');
 }
 // docx-preview resolves a part against both Default and Override. Only
 // accept an unambiguous type when both can match. A generic XML default
 // alongside a more specific XML content type is equivalent for this check.
 const images=new Set<string>();
 for(const [path,data] of Object.entries(files)){
  if(path==='[Content_Types].xml'||path.endsWith('/'))continue;
  const suffix=path.split('.').at(-1)??'',specific=parts.get('/'+path),general=ext.get(suffix.toLowerCase()),mime=specific??general??'';
  if(specific&&general&&specific!==general&&!(xmlType(specific)&&xmlType(general)))throw Error('ambiguous part type');
  if(mime==='image/png'||mime==='image/jpeg'){
   if(!/\.(?:png|jpe?g)$/i.test(path))throw Error('image extension');measure(data,mime);images.add(path);
  }else if(!xmlType(mime)||!/(?:\.xml|\.rels)$/i.test(path)||/word\/(embeddings|activeX|fonts)\//i.test(path))throw Error('unsupported part type');
 }
 for(const [path,data] of Object.entries(files))if(path.endsWith('.rels')){
  const r=root(data,'Relationships',relNS),base=path==='_rels/.rels'?'':path.replace(/(^|\/)\_rels\/[^/]+\.rels$/,'$1');
  const ids=new Set<string>();
  for(let i=0;i<r.childNodes.length;i++){const n=r.childNodes[i] as Element;if(n.nodeType!==1)continue;
   const id=n.getAttribute('Id')??'',kind=n.getAttribute('Type')??'',target=n.getAttribute('Target')??'',mode=n.getAttribute('TargetMode');
   if(!id||ids.has(id)||n.namespaceURI!==relNS||n.localName!=='Relationship')throw Error('ambiguous relationship');ids.add(id);
   if(mode==='External'&&kind.endsWith('/hyperlink'))continue; // inert in preview frame
   if(mode&&mode!=='Internal'||!target||/[\\?#:%]/.test(target)||target.startsWith('//'))throw Error('unsupported relationship');
   const ref=new URL(target,'https://package.invalid/'+base).pathname.slice(1);
   if(!Object.hasOwn(files,ref))throw Error('missing related part');
   if(kind.endsWith('/image')&&!images.has(ref)||images.has(ref)&&!(/\/(?:image|thumbnail)$/.test(kind)))throw Error('invalid image relationship');
  }
 }
}
