import {createSkillGateway} from '../server/skill-gateway.mjs';
const handle=createSkillGateway();
export default async function handler(req,res){
 const result=await handle(req);
 for(const [name,value] of Object.entries(result.headers))res.setHeader(name,value);
 res.status(result.status);
 return result.body===null?res.end():res.json(result.body);
}
