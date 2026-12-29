import {serveSkillGateway} from '../server/chat-stream.mjs';
import {body as readBody} from '../server/http-body.mjs';
import {createSkillGateway,parseSkillGatewayBody} from '../server/skill-gateway.mjs';
const handle=createSkillGateway();
export default async function handler(req,res){
 let body=req.body;
 if(req.method==='POST'){
  try{
   if(body===undefined&&req.readable&&!req.readableDidRead&&typeof req.iterator==='function')
    body=await readBody(req,'/api/skill-gateway');
   // Frameworks can supply pre-parsed objects. Retain the larger wire size
   // when JSON parsing discarded whitespace or escaped characters.
   const raw=Buffer.isBuffer(body)?body:Buffer.from(typeof body==='string'?body:JSON.stringify(body)??'');
   body=parseSkillGatewayBody(raw,Number(req.headers['content-length'])||0);
  }catch(error){
   const status=error.status===413?413:400;
   res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
   return res.end(JSON.stringify({error:status===413?'请求过大':'JSON 无效'}));
  }
 }
 return serveSkillGateway(handle,{method:req.method,headers:req.headers,body},res);
}
