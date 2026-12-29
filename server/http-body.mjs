import {requestBytes} from '../shared/request-limits.mjs';

export async function body(req,path){
 const limit=requestBytes(path);
 function reject(){
  req.resume();
  throw Object.assign(Error('请求过大'),{status:413});
 }
 if(Number(req.headers['content-length'])>limit)reject();
 let size=0;const chunks=[];
 for await(const chunk of req.iterator({destroyOnReturn:false})){
  size+=chunk.length;
  if(size>limit)reject();
  chunks.push(chunk);
 }
 return Buffer.concat(chunks);
}
export async function jsonBody(req,path,empty){
 const raw=await body(req,path);
 if(!raw.length&&empty!==undefined)return empty;
 try{return JSON.parse(raw.toString('utf8'))}
 catch{throw Object.assign(Error('JSON 无效。'),{status:400})}
}
