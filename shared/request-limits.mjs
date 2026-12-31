import {defaultGatewayBytes,maxSkillGatewayBytes,gatewayRequestBytes} from './gateway-limits.mjs';

// Limits apply to the serialized request, not a file's size before base64 or
// a count of characters in an editor. The gateway also checks the action.
const kib=1024,mib=kib*1024;
export const defaultBodyBytes=defaultGatewayBytes;
export const executionBodyBytes=48000;
export const teachingBase='/api/teaching/v1';
export const teachingLimits=Object.freeze({work:4*mib,batch:12*mib,submission:30*mib});
export const submissionPath='^'+teachingBase+'/courses/[0-9]+/experiments/submissions$';
const submission=new RegExp(submissionPath);
export const routeLimits=Object.freeze({
 [teachingBase+'/assignment-batches']:teachingLimits.batch,
 '/api/skill-gateway':maxSkillGatewayBytes,
 '/api/verification':kib,
 '/api/service-sharing':256*kib,
 '/api/account-credits':256*kib,
 '/api/learning-source-registry':mib,
 '/api/community-learning':mib,
 '/api/community-publications':512*kib,
 '/api/content-safety':2*mib,
 '/api/avatar-voice':4*mib+32*kib,
});

export function requestBytes(path){
 const pathname=path.split('?',1)[0];
 if(Object.hasOwn(routeLimits,pathname))return routeLimits[pathname];
 if(pathname.startsWith(teachingBase+'/school-sandbox/')||pathname===teachingBase+'/school-tools/call')return executionBodyBytes;
 if(pathname.startsWith(teachingBase+'/'))return submission.test(pathname)?teachingLimits.submission:teachingLimits.work;
 if(pathname.startsWith('/api/learning-execution/'))return executionBodyBytes;
 return defaultBodyBytes;
}

export function requestBody(path,value,tooLarge=()=>Object.assign(Error('请求过大，请缩减内容后再提交。'),{status:413})){
 const body=JSON.stringify(value);
 const limit=path.split('?',1)[0]==='/api/skill-gateway'?gatewayRequestBytes(value):requestBytes(path);
 if(new TextEncoder().encode(body).length>limit)throw tooLarge();
 return body;
}

export const gatewayBody=(value,tooLarge)=>requestBody('/api/skill-gateway',value,tooLarge);
