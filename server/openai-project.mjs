import {pilotIdentity} from './deployment-config.mjs';

// Only server configuration can supply the project on a metered request.
export function openAIProject(env,meter){
 const pilot=pilotIdentity(env);
 if(!pilot)return;
 if(!pilot.projectId||!meter)throw Object.assign(Error('试点 OpenAI 项目或计量服务未就绪。'),{status:503});
 return pilot.projectId;
}

export function openAIReceipt(response,credential){
 const id=response.headers?.get?.('x-request-id');
 if(!id||!/^[a-zA-Z0-9_-]{8,128}$/.test(id)||credential&&id.includes(credential))return {};
 return {requestId:id};
}
