import {serveSkillGateway} from '../server/chat-stream.mjs';
import {createSkillGateway} from '../server/skill-gateway.mjs';
const handle=createSkillGateway();
export default async function handler(req,res){
 return serveSkillGateway(handle,{method:req.method,headers:req.headers,body:req.body},res);
}
