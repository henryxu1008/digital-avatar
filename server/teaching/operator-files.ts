import {open,rename,unlink} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {isAbsolute} from 'node:path';

export {operatorDatabase} from '../deployment-config.mjs';

export async function publishOperatorFile(path:string,body:string){
 if(!isAbsolute(path))throw Error('Absolute output path required');
 const temp=path+'.'+randomUUID()+'.tmp';
 const file=await open(temp,'wx',0o640);
 try{
  try{await file.writeFile(body);await file.sync()}finally{await file.close()}
  await rename(temp,path);
 }catch(error){
  await unlink(temp).catch(()=>{});
  throw error;
 }
}
